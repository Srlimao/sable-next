use std::{collections::HashMap, ffi::c_void, mem::size_of, path::Path};

use napi_derive::napi;
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HWND, LPARAM, TRUE},
        Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
        System::Registry::{
            HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW,
        },
        UI::WindowsAndMessaging::{
            EnumWindows, GW_OWNER, GWL_EXSTYLE, GetForegroundWindow, GetWindow, GetWindowLongW,
            GetWindowTextLengthW, GetWindowTextW, IsWindowVisible, WS_EX_TOOLWINDOW,
        },
    },
    core::{BOOL, PCWSTR},
};

use crate::window_info::{process_exe_path, resolve_window_pid};

struct WindowEntry {
    exe: String,
    exe_path: String,
    title: String,
    pid: u32,
    foreground: bool,
}

fn exe_basename(path: &str) -> Option<String> {
    let name = Path::new(path).file_name()?.to_str()?.trim();
    if name.is_empty() {
        return None;
    }
    Some(name.to_ascii_lowercase())
}

const fn is_excluded_system_exe(exe: &str) -> bool {
    matches!(
        exe.as_bytes(),
        b"explorer.exe"
            | b"textinputhost.exe"
            | b"applicationframehost.exe"
            | b"searchhost.exe"
            | b"shellexperiencehost.exe"
            | b"startmenuexperiencehost.exe"
            | b"lockapp.exe"
            | b"systemsettings.exe"
            | b"nvidia overlay.exe"
    )
}

fn wide_nul(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn trim_utf16_nul(units: &[u16]) -> String {
    let end = units.iter().position(|&unit| unit == 0).unwrap_or(units.len());
    String::from_utf16_lossy(units.get(..end).unwrap_or(&[])).trim().to_owned()
}

#[expect(unsafe_code, reason = "Win32 Registry APIs require FFI")]
fn open_hkcu_key(subkey: &str) -> Option<HKEY> {
    let subkey_w = wide_nul(subkey);
    let mut key = HKEY::default();
    // SAFETY: `subkey_w` is a nul-terminated UTF-16 string and `key` points to stack storage.
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_w.as_ptr()),
            Some(0),
            KEY_READ,
            &raw mut key,
        )
    };
    status.is_ok().then_some(key)
}

#[expect(unsafe_code, reason = "Win32 RegQueryValueExW requires FFI")]
fn read_reg_dword(key: HKEY, name: &str) -> Option<u32> {
    let name_w = wide_nul(name);
    let mut value_type = REG_VALUE_TYPE::default();
    let mut data = 0_u32;
    let mut size = u32::try_from(size_of::<u32>()).ok()?;
    // SAFETY: `name_w` is nul-terminated and `data` holds `size` bytes on the stack.
    let status = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(name_w.as_ptr()),
            None,
            Some(&raw mut value_type),
            Some((&raw mut data).cast::<u8>()),
            Some(&raw mut size),
        )
    };
    if status.is_err() || value_type != REG_DWORD || usize::try_from(size).ok()? != size_of::<u32>()
    {
        return None;
    }
    Some(data)
}

#[expect(unsafe_code, reason = "Win32 RegQueryValueExW requires FFI")]
fn read_reg_string(key: HKEY, name: &str) -> Option<String> {
    let name_w = wide_nul(name);
    let mut value_type = REG_VALUE_TYPE::default();
    let mut byte_len = 0_u32;
    // SAFETY: First call queries required byte size with `lpData = None`.
    let probe = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(name_w.as_ptr()),
            None,
            Some(&raw mut value_type),
            None,
            Some(&raw mut byte_len),
        )
    };
    if probe.is_err() || byte_len == 0 || (value_type != REG_SZ && value_type != REG_EXPAND_SZ) {
        return None;
    }
    let bytes_usize = usize::try_from(byte_len).ok()?;
    let unit_len = bytes_usize.div_ceil(size_of::<u16>());
    let mut buf = vec![0_u16; unit_len];
    let mut read_bytes = u32::try_from(buf.len().saturating_mul(size_of::<u16>())).ok()?;
    // SAFETY: `buf` is a freshly allocated writable buffer of `read_bytes` bytes.
    let status = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(name_w.as_ptr()),
            None,
            Some(&raw mut value_type),
            Some(buf.as_mut_ptr().cast::<u8>()),
            Some(&raw mut read_bytes),
        )
    };
    if status.is_err() {
        return None;
    }
    let read_units = usize::try_from(read_bytes).ok()? / size_of::<u16>();
    let text = trim_utf16_nul(buf.get(..read_units)?);
    (!text.is_empty()).then_some(text)
}

#[expect(unsafe_code, reason = "Win32 RegCloseKey requires FFI")]
fn close_reg_key(key: HKEY) {
    // SAFETY: `key` was returned by `RegOpenKeyExW` and is closed once.
    let _ = unsafe { RegCloseKey(key) };
}

fn read_steam_snapshot() -> Value {
    let Some(steam_key) = open_hkcu_key(r"Software\Valve\Steam") else {
        return Value::Null;
    };
    let running_app_id = read_reg_dword(steam_key, "RunningAppID").unwrap_or(0);
    let steam_path = read_reg_string(steam_key, "SteamPath");
    close_reg_key(steam_key);

    let running_app_name = if running_app_id > 0 {
        let subkey = format!(r"Software\Valve\Steam\Apps\{running_app_id}");
        open_hkcu_key(&subkey).and_then(|app_key| {
            let name = read_reg_string(app_key, "Name");
            close_reg_key(app_key);
            name
        })
    } else {
        None
    };

    json!({
        "runningAppId": running_app_id,
        "runningAppName": running_app_name,
        "steamPath": steam_path,
    })
}

#[expect(unsafe_code, reason = "Win32 GetWindowText APIs are FFI calls")]
fn window_title(hwnd: HWND) -> String {
    // SAFETY: `GetWindowTextLengthW` accepts any HWND.
    let len = unsafe { GetWindowTextLengthW(hwnd) };
    if len <= 0 {
        return String::new();
    }
    let Ok(buf_len) = usize::try_from(len).map(|n| n.saturating_add(1)) else {
        return String::new();
    };
    let mut buf = vec![0_u16; buf_len];
    // SAFETY: `buf` is a freshly allocated writable UTF-16 slice of length `buf_len`.
    let read = unsafe { GetWindowTextW(hwnd, &mut buf) };
    if read <= 0 {
        return String::new();
    }
    let Ok(end) = usize::try_from(read) else {
        return String::new();
    };
    String::from_utf16_lossy(buf.get(..end).unwrap_or(&[])).trim().to_owned()
}

#[expect(unsafe_code, reason = "Win32 DwmGetWindowAttribute requires FFI")]
fn is_window_cloaked(hwnd: HWND) -> bool {
    let mut cloaked = 0_u32;
    let Ok(cb) = u32::try_from(size_of::<u32>()) else {
        return false;
    };
    // SAFETY: `cloaked` is a valid `u32` stack buffer of size `cb`.
    let ok = unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&raw mut cloaked).cast(), cb) }
        .is_ok();
    ok && cloaked != 0
}

struct EnumState {
    self_pid: u32,
    foreground_hwnd: isize,
    indices: HashMap<(String, String), usize>,
    windows: Vec<WindowEntry>,
}

#[expect(
    unsafe_code,
    reason = "EnumWindows callback requires extern system signature and User32 FFI"
)]
unsafe extern "system" fn enum_window_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: `lparam` points to `EnumState` kept alive on the stack during `EnumWindows`.
    let state = unsafe { &mut *(lparam.0 as *mut EnumState) };
    // SAFETY: `hwnd` is supplied by `EnumWindows`.
    if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return TRUE;
    }
    // SAFETY: `hwnd` is supplied by `EnumWindows`.
    if unsafe { GetWindow(hwnd, GW_OWNER) }.is_ok_and(|owner| !owner.0.is_null()) {
        return TRUE;
    }
    // SAFETY: `hwnd` is supplied by `EnumWindows`.
    let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) };
    #[expect(
        clippy::cast_possible_wrap,
        reason = "Win32 style flags are bitmasks in i32"
    )]
    let tool_window = WS_EX_TOOLWINDOW.0 as i32;
    if (ex_style & tool_window) != 0 || is_window_cloaked(hwnd) {
        return TRUE;
    }
    let title = window_title(hwnd);
    if title.is_empty() {
        return TRUE;
    }
    let Some(pid) = resolve_window_pid(hwnd) else {
        return TRUE;
    };
    if pid == 0 || pid == state.self_pid {
        return TRUE;
    }
    let Some(exe_path) = process_exe_path(pid) else {
        return TRUE;
    };
    let Some(exe) = exe_basename(&exe_path) else {
        return TRUE;
    };
    if is_excluded_system_exe(&exe) {
        return TRUE;
    }
    let foreground = (hwnd.0 as isize) == state.foreground_hwnd;
    let key = (exe.clone(), title.to_lowercase());
    if let Some(&idx) = state.indices.get(&key) {
        if foreground && let Some(entry) = state.windows.get_mut(idx) {
            entry.foreground = true;
        }
        return TRUE;
    }
    let idx = state.windows.len();
    state.indices.insert(key, idx);
    state.windows.push(WindowEntry {
        exe,
        exe_path,
        title,
        pid,
        foreground,
    });
    TRUE
}

#[napi]
pub(crate) fn get_rich_status_snapshot() -> String {
    let steam = read_steam_snapshot();
    // SAFETY: `GetForegroundWindow` takes no arguments.
    #[expect(unsafe_code, reason = "Win32 GetForegroundWindow requires FFI")]
    let foreground_hwnd = unsafe { GetForegroundWindow() }.0 as isize;
    let mut state = EnumState {
        self_pid: std::process::id(),
        foreground_hwnd,
        indices: HashMap::new(),
        windows: Vec::new(),
    };
    let ptr = (&raw mut state).cast::<c_void>() as isize;
    // SAFETY: `enum_window_proc` only accesses `state` synchronously during `EnumWindows`.
    #[expect(unsafe_code, reason = "Win32 EnumWindows requires FFI")]
    let _ = unsafe { EnumWindows(Some(enum_window_proc), LPARAM(ptr)) };
    state.windows.sort_by(|a, b| {
        b.foreground
            .cmp(&a.foreground)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    let windows: Vec<Value> = state
        .windows
        .into_iter()
        .map(|win| {
            json!({
                "exe": win.exe,
                "exePath": win.exe_path,
                "title": win.title,
                "pid": win.pid,
                "foreground": win.foreground,
            })
        })
        .collect();
    json!({
        "steam": steam,
        "windows": windows,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::{exe_basename, is_excluded_system_exe, trim_utf16_nul};

    #[test]
    fn trims_utf16_nul_and_whitespace() {
        let raw = [b'T' as u16, b'e' as u16, b's' as u16, b't' as u16, 0, b'x' as u16];
        assert_eq!(trim_utf16_nul(&raw), "Test");
        assert_eq!(trim_utf16_nul(&[0, 0]), "");
    }

    #[test]
    fn extracts_lowercase_exe_basename() {
        assert_eq!(
            exe_basename(r"C:\Games\PathOfExile2\PathOfExileSteam.exe").as_deref(),
            Some("pathofexilesteam.exe")
        );
        assert_eq!(exe_basename(""), None);
    }

    #[test]
    fn excludes_shell_processes() {
        assert!(is_excluded_system_exe("explorer.exe"));
        assert!(is_excluded_system_exe("applicationframehost.exe"));
        assert!(!is_excluded_system_exe("cs2.exe"));
    }
}
