#[cfg(windows)]
mod windows_vigem;

use std::{
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use napi::{Status, bindgen_prelude::Buffer, threadsafe_function::ThreadsafeFunctionCallMode};
use napi_derive::napi;
use serde_json::json;

use super::Callback;

pub(crate) const MAX_SLOTS: u8 = 4;
const WATCHDOG_INTERVAL: Duration = Duration::from_millis(200);
const WATCHDOG_TIMEOUT: Duration = Duration::from_millis(1000);
const NATIVE_REPORT_BYTES: usize = 14;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct GamepadState {
    pub buttons: u16,
    pub left_trigger: u8,
    pub right_trigger: u8,
    pub thumb_lx: i16,
    pub thumb_ly: i16,
    pub thumb_rx: i16,
    pub thumb_ry: i16,
}

impl GamepadState {
    const fn is_neutral(self) -> bool {
        self.buttons == 0
            && self.left_trigger == 0
            && self.right_trigger == 0
            && self.thumb_lx == 0
            && self.thumb_ly == 0
            && self.thumb_rx == 0
            && self.thumb_ry == 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct RumbleEvent {
    pub slot: u8,
    pub large_motor: u8,
    pub small_motor: u8,
    pub led_number: u8,
}

pub(crate) type RumbleCallback = Arc<dyn Fn(RumbleEvent) + Send + Sync>;

pub(crate) trait VirtualGamepadBackend: Send {
    fn plug_slot(&mut self, slot: u8, on_rumble: RumbleCallback) -> Result<(), String>;
    fn unplug_slot(&mut self, slot: u8);
    fn update_slot(&mut self, slot: u8, state: GamepadState) -> Result<(), String>;
    fn unplug_all(&mut self);
}

#[cfg(not(windows))]
struct UnsupportedBackend;

#[cfg(not(windows))]
impl VirtualGamepadBackend for UnsupportedBackend {
    fn plug_slot(&mut self, _slot: u8, _on_rumble: RumbleCallback) -> Result<(), String> {
        Err(String::from("Play Together hosting is only supported on Windows"))
    }

    fn unplug_slot(&mut self, _slot: u8) {}

    fn update_slot(&mut self, _slot: u8, _state: GamepadState) -> Result<(), String> {
        Err(String::from("Play Together hosting is only supported on Windows"))
    }

    fn unplug_all(&mut self) {}
}

fn create_backend() -> Box<dyn VirtualGamepadBackend> {
    #[cfg(windows)]
    {
        Box::new(windows_vigem::WindowsVigemBackend::new())
    }
    #[cfg(not(windows))]
    {
        Box::new(UnsupportedBackend)
    }
}

/// Decodes a 14-byte little-endian gamepad report (`buttons..reserved`).
///
/// Y-axis values are expected in `XInput` orientation (`+32767` = up, `-32768` = down);
/// the browser poller inverts W3C Gamepad API Y axes before encoding.
#[expect(clippy::similar_names, reason = "standard XInput thumbstick axis names")]
pub(crate) fn decode_report(bytes: &[u8]) -> Option<GamepadState> {
    if bytes.len() != NATIVE_REPORT_BYTES {
        return None;
    }
    let buttons = u16::from_le_bytes([*bytes.first()?, *bytes.get(1)?]);
    let left_trigger = *bytes.get(2)?;
    let right_trigger = *bytes.get(3)?;
    let thumb_lx = i16::from_le_bytes([*bytes.get(4)?, *bytes.get(5)?]);
    let thumb_ly = i16::from_le_bytes([*bytes.get(6)?, *bytes.get(7)?]);
    let thumb_rx = i16::from_le_bytes([*bytes.get(8)?, *bytes.get(9)?]);
    let thumb_ry = i16::from_le_bytes([*bytes.get(10)?, *bytes.get(11)?]);
    Some(GamepadState {
        buttons,
        left_trigger,
        right_trigger,
        thumb_lx,
        thumb_ly,
        thumb_rx,
        thumb_ry,
    })
}

#[derive(Clone, Copy)]
struct SlotActivity {
    plugged: bool,
    last_update: Instant,
    non_neutral: bool,
}

impl SlotActivity {
    fn empty() -> Self {
        Self {
            plugged: false,
            last_update: Instant::now(),
            non_neutral: false,
        }
    }
}

struct HostState {
    backend: Box<dyn VirtualGamepadBackend>,
    activity: [SlotActivity; MAX_SLOTS as usize],
}

impl HostState {
    fn new(backend: Box<dyn VirtualGamepadBackend>) -> Self {
        Self {
            backend,
            activity: [SlotActivity::empty(); MAX_SLOTS as usize],
        }
    }

    fn plug_slot(&mut self, slot: u8, on_rumble: RumbleCallback) -> Result<(), String> {
        let index = usize::from(slot);
        if index >= MAX_SLOTS as usize {
            return Err(format!("slot {slot} out of range"));
        }
        self.backend.plug_slot(slot, on_rumble)?;
        if let Some(entry) = self.activity.get_mut(index) {
            *entry = SlotActivity {
                plugged: true,
                last_update: Instant::now(),
                non_neutral: false,
            };
        }
        Ok(())
    }

    fn unplug_slot(&mut self, slot: u8) {
        self.backend.unplug_slot(slot);
        if let Some(entry) = self.activity.get_mut(usize::from(slot)) {
            entry.plugged = false;
            entry.non_neutral = false;
        }
    }

    fn update_slot(&mut self, slot: u8, state: GamepadState) -> Result<(), String> {
        self.backend.update_slot(slot, state)?;
        if let Some(entry) = self.activity.get_mut(usize::from(slot)) {
            entry.last_update = Instant::now();
            entry.non_neutral = !state.is_neutral();
        }
        Ok(())
    }

    fn unplug_all(&mut self) {
        self.backend.unplug_all();
        for entry in &mut self.activity {
            entry.plugged = false;
            entry.non_neutral = false;
        }
    }

    fn reset_stale_slots(&mut self, now: Instant, timeout: Duration) {
        for slot in 0..MAX_SLOTS {
            let index = usize::from(slot);
            let Some(entry) = self.activity.get(index).copied() else {
                continue;
            };
            if entry.plugged
                && entry.non_neutral
                && now.saturating_duration_since(entry.last_update) >= timeout
                && self.backend.update_slot(slot, GamepadState::default()).is_ok()
                && let Some(slot_ref) = self.activity.get_mut(index)
            {
                slot_ref.non_neutral = false;
            }
        }
    }
}

#[napi]
#[must_use]
pub fn is_play_together_driver_available() -> bool {
    #[cfg(windows)]
    {
        windows_vigem::is_driver_available()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[napi]
pub struct PlayTogetherHost {
    state: Arc<Mutex<HostState>>,
    on_rumble: RumbleCallback,
    stop_watchdog: Arc<AtomicBool>,
    watchdog: Mutex<Option<JoinHandle<()>>>,
}

#[napi]
impl PlayTogetherHost {
    #[napi(constructor)]
    #[must_use]
    pub fn new(on_rumble: Callback) -> Self {
        let state = Arc::new(Mutex::new(HostState::new(create_backend())));
        let stop_watchdog = Arc::new(AtomicBool::new(false));
        let state_ref = Arc::clone(&state);
        let stop_ref = Arc::clone(&stop_watchdog);
        let handle = thread::spawn(move || {
            while !stop_ref.load(Ordering::Acquire) {
                thread::sleep(WATCHDOG_INTERVAL);
                if stop_ref.load(Ordering::Acquire) {
                    break;
                }
                let mut guard = state_ref.lock().unwrap_or_else(PoisonError::into_inner);
                guard.reset_stale_slots(Instant::now(), WATCHDOG_TIMEOUT);
            }
        });
        let rumble_cb: RumbleCallback = Arc::new(move |event| {
            let payload = json!({
                "slot": event.slot,
                "largeMotor": event.large_motor,
                "smallMotor": event.small_motor,
                "ledNumber": event.led_number,
            });
            on_rumble.call(payload.to_string(), ThreadsafeFunctionCallMode::NonBlocking);
        });
        Self {
            state,
            on_rumble: rumble_cb,
            stop_watchdog,
            watchdog: Mutex::new(Some(handle)),
        }
    }

    #[napi]
    pub fn plug_slot(&self, slot: u8) -> napi::Result<()> {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard
            .plug_slot(slot, Arc::clone(&self.on_rumble))
            .map_err(|error| napi::Error::new(Status::GenericFailure, error))
    }

    #[napi]
    pub fn unplug_slot(&self, slot: u8) {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.unplug_slot(slot);
    }

    #[napi]
    pub fn update_slot(&self, slot: u8, report: Buffer) -> napi::Result<()> {
        let decoded = decode_report(&report);
        drop(report);
        let Some(decoded) = decoded else {
            return Err(napi::Error::new(
                Status::InvalidArg,
                "invalid gamepad report length",
            ));
        };
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard
            .update_slot(slot, decoded)
            .map_err(|error| napi::Error::new(Status::GenericFailure, error))
    }

    #[napi]
    pub fn unplug_all(&self) {
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.unplug_all();
    }

    #[napi]
    pub fn close(&self) {
        self.stop_watchdog.store(true, Ordering::Release);
        let handle = self
            .watchdog
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        if let Some(handle) = handle {
            let _ = handle.join();
        }
        let mut guard = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        guard.unplug_all();
    }
}

impl Drop for PlayTogetherHost {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MockBackend {
        plugged: [bool; MAX_SLOTS as usize],
        last_state: [Option<GamepadState>; MAX_SLOTS as usize],
    }

    impl MockBackend {
        const fn new() -> Self {
            Self {
                plugged: [false; MAX_SLOTS as usize],
                last_state: [None; MAX_SLOTS as usize],
            }
        }
    }

    impl VirtualGamepadBackend for MockBackend {
        fn plug_slot(&mut self, slot: u8, _on_rumble: RumbleCallback) -> Result<(), String> {
            let Some(flag) = self.plugged.get_mut(usize::from(slot)) else {
                return Err(String::from("bad slot"));
            };
            *flag = true;
            Ok(())
        }

        fn unplug_slot(&mut self, slot: u8) {
            if let Some(flag) = self.plugged.get_mut(usize::from(slot)) {
                *flag = false;
            }
        }

        fn update_slot(&mut self, slot: u8, state: GamepadState) -> Result<(), String> {
            let index = usize::from(slot);
            if !self.plugged.get(index).copied().unwrap_or(false) {
                return Err(String::from("not plugged"));
            }
            if let Some(slot_ref) = self.last_state.get_mut(index) {
                *slot_ref = Some(state);
            }
            Ok(())
        }

        fn unplug_all(&mut self) {
            self.plugged = [false; MAX_SLOTS as usize];
        }
    }

    #[test]
    fn decode_report_roundtrip() {
        let mut bytes = [0_u8; NATIVE_REPORT_BYTES];
        bytes[0..2].copy_from_slice(&0x1301_u16.to_le_bytes());
        bytes[2] = 128;
        bytes[3] = 255;
        bytes[4..6].copy_from_slice(&(-12345_i16).to_le_bytes());
        bytes[6..8].copy_from_slice(&32767_i16.to_le_bytes());
        bytes[8..10].copy_from_slice(&4096_i16.to_le_bytes());
        bytes[10..12].copy_from_slice(&(-32768_i16).to_le_bytes());

        let decoded = decode_report(&bytes);
        assert_eq!(
            decoded,
            Some(GamepadState {
                buttons: 0x1301,
                left_trigger: 128,
                right_trigger: 255,
                thumb_lx: -12345,
                thumb_ly: 32767,
                thumb_rx: 4096,
                thumb_ry: -32768,
            }),
            "14-byte report should decode accurately"
        );
        assert!(decode_report(&[0_u8; 13]).is_none(), "short report rejected");
        assert!(decode_report(&[0_u8; 15]).is_none(), "long report rejected");
    }

    #[test]
    fn watchdog_resets_stale_non_neutral_slot() {
        let mut host = HostState::new(Box::new(MockBackend::new()));
        let cb: RumbleCallback = Arc::new(|_| {});
        assert!(host.plug_slot(1, cb).is_ok(), "slot 1 should plug");
        assert!(host.plug_slot(4, Arc::new(|_| {})).is_err(), "slot 4 rejected");

        let active = GamepadState {
            buttons: 0x1000,
            thumb_lx: 20_000,
            ..GamepadState::default()
        };
        assert!(host.update_slot(1, active).is_ok(), "update slot 1 succeeds");

        let future = Instant::now() + WATCHDOG_TIMEOUT + Duration::from_millis(50);
        host.reset_stale_slots(future, WATCHDOG_TIMEOUT);

        let entry = host.activity.get(1);
        assert!(
            entry.is_some_and(|e| e.plugged && !e.non_neutral),
            "watchdog should mark slot 1 neutral after timeout"
        );
    }
}
