use std::{ffi::c_void, path::Path};

use napi_derive::napi;
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, TRUE},
        System::Threading::{
            OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
            QueryFullProcessImageNameW,
        },
        UI::WindowsAndMessaging::{
            EnumChildWindows, GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindow,
        },
    },
    core::{BOOL, PWSTR},
};

pub(crate) fn parse_hwnd(hwnd_str: &str) -> Option<HWND> {
    let raw = hwnd_str.trim().parse::<u64>().ok()?;
    if raw == 0 {
        return None;
    }
    let addr = usize::try_from(raw).ok()?;
    Some(HWND(addr as *mut c_void))
}

fn exe_stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .map_or("", str::trim)
        .to_owned()
}

fn exe_basename_lower(path: &str) -> Option<String> {
    let name = Path::new(path).file_name()?.to_str()?.trim();
    if name.is_empty() {
        return None;
    }
    Some(name.to_ascii_lowercase())
}

#[expect(
    unsafe_code,
    reason = "Win32 IsWindow and GetWindowThreadProcessId are FFI calls"
)]
fn raw_window_pid(hwnd: HWND) -> Option<u32> {
    // SAFETY: `IsWindow` validates the handle before reading its owner process.
    if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        return None;
    }
    let mut pid = 0_u32;
    // SAFETY: `hwnd` is a valid HWND and `pid` points to stack memory.
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&raw mut pid));
    }
    (pid != 0).then_some(pid)
}

#[expect(
    unsafe_code,
    reason = "Win32 OpenProcess and QueryFullProcessImageNameW require FFI"
)]
pub(crate) fn process_exe_path(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    // SAFETY: `OpenProcess` with `PROCESS_QUERY_LIMITED_INFORMATION` only opens a query handle.
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = vec![0_u16; 1024];
    let mut size = u32::try_from(buf.len()).unwrap_or(1024);
    // SAFETY: `handle` is valid and `buf` holds `size` UTF-16 code units.
    let ok = unsafe {
        QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &raw mut size,
        )
    }
    .is_ok();
    // SAFETY: `handle` was returned by `OpenProcess` above and is closed once here.
    let _ = unsafe { CloseHandle(handle) };
    if !ok {
        return None;
    }
    let len = usize::try_from(size).ok()?;
    Some(String::from_utf16_lossy(buf.get(..len)?))
}

struct ChildSearch {
    host_pid: u32,
    found_pid: Option<u32>,
}

#[expect(
    unsafe_code,
    reason = "EnumChildWindows callback requires extern system signature"
)]
unsafe extern "system" fn find_child_pid_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: `lparam` points to `ChildSearch` kept alive on the stack during `EnumChildWindows`.
    let search = unsafe { &mut *(lparam.0 as *mut ChildSearch) };
    let mut pid = 0_u32;
    // SAFETY: `hwnd` is provided by `EnumChildWindows` and `pid` is stack memory.
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&raw mut pid));
    }
    if pid != 0 && pid != search.host_pid {
        search.found_pid = Some(pid);
        return BOOL(0);
    }
    TRUE
}

#[expect(unsafe_code, reason = "Win32 EnumChildWindows requires FFI")]
fn uwp_child_pid(hwnd: HWND, host_pid: u32) -> Option<u32> {
    let mut search = ChildSearch {
        host_pid,
        found_pid: None,
    };
    let ptr = (&raw mut search).cast::<c_void>() as isize;
    // SAFETY: `find_child_pid_proc` only reads `search` synchronously during `EnumChildWindows`.
    let _ = unsafe { EnumChildWindows(Some(hwnd), Some(find_child_pid_proc), LPARAM(ptr)) };
    search.found_pid
}

pub(crate) fn resolve_window_pid(hwnd: HWND) -> Option<u32> {
    let pid = raw_window_pid(hwnd)?;
    let is_frame_host = process_exe_path(pid)
        .and_then(|path| exe_basename_lower(&path))
        .is_some_and(|name| name == "applicationframehost.exe");
    if is_frame_host && let Some(child_pid) = uwp_child_pid(hwnd, pid) {
        return Some(child_pid);
    }
    Some(pid)
}

#[expect(unsafe_code, reason = "Win32 IsIconic requires FFI")]
fn is_window_minimized(hwnd: HWND) -> bool {
    // SAFETY: `hwnd` was validated by `IsWindow` inside `resolve_window_pid`.
    unsafe { IsIconic(hwnd) }.as_bool()
}

#[expect(unsafe_code, reason = "Win32 IsHungAppWindow requires FFI")]
fn is_window_hung(hwnd: HWND) -> bool {
    // SAFETY: `hwnd` was validated by `IsWindow` inside `resolve_window_pid`.
    unsafe { IsHungAppWindow(hwnd) }.as_bool()
}

#[napi]
pub(crate) fn describe_windows(hwnds: Vec<String>, root_pid: u32) -> String {
    let self_pid = std::process::id();
    let entries: Vec<Value> = hwnds
        .into_iter()
        .filter_map(|hwnd_str| {
            let hwnd = parse_hwnd(&hwnd_str)?;
            let pid = resolve_window_pid(hwnd)?;
            let exe_path = process_exe_path(pid).unwrap_or_default();
            let exe_name = exe_stem(&exe_path);
            let is_minimized = is_window_minimized(hwnd);
            let is_hung = is_window_hung(hwnd);
            let is_self = pid == self_pid || (root_pid != 0 && pid == root_pid);
            Some(json!({
                "hwnd": hwnd_str,
                "pid": pid,
                "exePath": exe_path,
                "exeName": exe_name,
                "isMinimized": is_minimized,
                "isHung": is_hung,
                "isSelf": is_self,
            }))
        })
        .collect();
    Value::Array(entries).to_string()
}

#[cfg(test)]
mod tests {
    use super::{exe_stem, parse_hwnd};

    #[test]
    fn parses_valid_hwnd_strings_and_rejects_invalid_ones() {
        assert!(parse_hwnd("123456").is_some());
        assert!(parse_hwnd(" 42 ").is_some());
        assert!(parse_hwnd("0").is_none());
        assert!(parse_hwnd("-1").is_none());
        assert!(parse_hwnd("abc").is_none());
        assert!(parse_hwnd("").is_none());
    }

    #[test]
    fn extracts_exe_stem() {
        assert_eq!(exe_stem(r"C:\Games\EldenRing\eldenring.exe"), "eldenring");
        assert_eq!(exe_stem(""), "");
    }
}
