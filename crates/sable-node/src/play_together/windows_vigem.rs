use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::thread::{self, JoinHandle};

use vigem_rust::{Client, Ready, TargetHandle, X360Button, X360Report, Xbox360};

use super::{GamepadState, MAX_SLOTS, RumbleCallback, RumbleEvent, VirtualGamepadBackend};

struct VigemSlot {
    handle: TargetHandle<Xbox360, Ready>,
    stop: Arc<AtomicBool>,
    listener: Option<JoinHandle<()>>,
}

pub(crate) struct WindowsVigemBackend {
    client: Option<Client>,
    slots: [Option<VigemSlot>; MAX_SLOTS as usize],
}

impl WindowsVigemBackend {
    pub(crate) const fn new() -> Self {
        Self {
            client: None,
            slots: [None, None, None, None],
        }
    }

    fn ensure_client(&mut self) -> Result<&Client, String> {
        if self.client.is_none() {
            let client = Client::connect().map_err(|error| error.to_string())?;
            self.client = Some(client);
        }
        self.client
            .as_ref()
            .ok_or_else(|| String::from("ViGEmBus client unavailable"))
    }
}

pub(crate) fn is_driver_available() -> bool {
    Client::connect().is_ok()
}

const fn to_x360_report(state: GamepadState) -> X360Report {
    X360Report {
        buttons: X360Button::from_bits_truncate(state.buttons),
        left_trigger: state.left_trigger,
        right_trigger: state.right_trigger,
        thumb_lx: state.thumb_lx,
        thumb_ly: state.thumb_ly,
        thumb_rx: state.thumb_rx,
        thumb_ry: state.thumb_ry,
    }
}

impl VirtualGamepadBackend for WindowsVigemBackend {
    fn plug_slot(&mut self, slot: u8, on_rumble: RumbleCallback) -> Result<(), String> {
        let index = usize::from(slot);
        let Some(entry) = self.slots.get_mut(index) else {
            return Err(format!("invalid slot {slot}"));
        };
        if entry.is_some() {
            return Ok(());
        }

        let handle = {
            let client = self.ensure_client()?;
            let pending = client
                .new_x360_target()
                .plug()
                .map_err(|error| error.to_string())?;
            pending
                .wait_for_ready()
                .map_err(|error| error.to_string())?
        };

        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);
        let listener = match handle.register_notification() {
            Ok(rx) => Some(thread::spawn(move || {
                let mut last: Option<(u8, u8, u8)> = None;
                while !stop_flag.load(Ordering::Acquire) {
                    let Ok(note) = rx.recv() else {
                        break;
                    };
                    if stop_flag.load(Ordering::Acquire) {
                        break;
                    }
                    let next = (note.large_motor, note.small_motor, note.led_number);
                    if last == Some(next) {
                        continue;
                    }
                    last = Some(next);
                    on_rumble(RumbleEvent {
                        slot,
                        large_motor: note.large_motor,
                        small_motor: note.small_motor,
                        led_number: note.led_number,
                    });
                }
            })),
            Err(error) => {
                tracing::warn!(%error, slot, "could not subscribe to X360 rumble notifications");
                None
            }
        };

        if let Some(slot_ref) = self.slots.get_mut(index) {
            *slot_ref = Some(VigemSlot {
                handle,
                stop,
                listener,
            });
        }
        Ok(())
    }

    fn unplug_slot(&mut self, slot: u8) {
        let index = usize::from(slot);
        let Some(entry) = self.slots.get_mut(index).and_then(Option::take) else {
            return;
        };
        entry.stop.store(true, Ordering::Release);
        let _ = entry.handle.update(&to_x360_report(GamepadState::default()));
        let _ = entry.handle.unplug();
        if let Some(listener) = entry.listener {
            let _ = listener.join();
        }
    }

    fn update_slot(&mut self, slot: u8, state: GamepadState) -> Result<(), String> {
        let index = usize::from(slot);
        let Some(Some(entry)) = self.slots.get(index) else {
            return Err(format!("slot {slot} is not plugged"));
        };
        entry
            .handle
            .update(&to_x360_report(state))
            .map_err(|error| error.to_string())
    }

    fn unplug_all(&mut self) {
        for slot in 0..MAX_SLOTS {
            self.unplug_slot(slot);
        }
        self.client = None;
    }
}

impl Drop for WindowsVigemBackend {
    fn drop(&mut self) {
        self.unplug_all();
    }
}
