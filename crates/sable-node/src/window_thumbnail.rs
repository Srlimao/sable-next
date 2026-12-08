use std::{ffi::c_void, mem::size_of};

use napi::Env;
use napi::bindgen_prelude::{Buffer, PromiseRaw};
use napi_derive::napi;
use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleBitmap, CreateCompatibleDC,
        CreateDIBSection, DIB_RGB_COLORS, GdiFlush, GetDC, HALFTONE, HBITMAP, HDC, HGDIOBJ,
        SRCCOPY, SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt,
    },
    Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow},
    UI::WindowsAndMessaging::{GetWindowRect, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible},
};

use crate::gdi_guards::{CompatDc, OwnedBitmap, ScreenDc, SelectedObject};
use crate::window_info::parse_hwnd;

const PW_RENDERFULLCONTENT: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);

#[napi(object)]
pub(crate) struct WindowThumbnail {
    pub width: u32,
    pub height: u32,
    pub data: Buffer,
}

fn fit_dimensions(src_w: i32, src_h: i32, max_w: u32, max_h: u32) -> (i32, i32) {
    let max_w = i32::try_from(max_w.max(1)).unwrap_or(320);
    let max_h = i32::try_from(max_h.max(1)).unwrap_or(180);
    let sw = f64::from(src_w);
    let sh = f64::from(src_h);
    let scale = (f64::from(max_w) / sw).min(f64::from(max_h) / sh).min(1.0);
    #[expect(
        clippy::cast_possible_truncation,
        reason = "Scaled positive thumbnail dimensions are bounded by max_w/max_h"
    )]
    let dst_w = ((sw * scale).round() as i32).clamp(1, max_w);
    #[expect(
        clippy::cast_possible_truncation,
        reason = "Scaled positive thumbnail dimensions are bounded by max_w/max_h"
    )]
    let dst_h = ((sh * scale).round() as i32).clamp(1, max_h);
    (dst_w, dst_h)
}

#[expect(unsafe_code, reason = "Win32 window state queries are FFI calls")]
fn is_capturable_window(hwnd: HWND) -> bool {
    // SAFETY: Win32 window state queries safely accept any HWND.
    let valid = unsafe { IsWindow(Some(hwnd)) }.as_bool();
    // SAFETY: `hwnd` was validated above.
    let visible = valid && unsafe { IsWindowVisible(hwnd) }.as_bool();
    // SAFETY: `hwnd` was validated above.
    let minimized = !visible || unsafe { IsIconic(hwnd) }.as_bool();
    // SAFETY: `hwnd` was validated above.
    let hung = minimized || unsafe { IsHungAppWindow(hwnd) }.as_bool();
    !hung
}

#[expect(unsafe_code, reason = "Win32 GetWindowRect is an FFI call")]
fn window_size(hwnd: HWND) -> Option<(i32, i32)> {
    let mut rect = RECT::default();
    // SAFETY: `rect` is valid stack memory.
    unsafe { GetWindowRect(hwnd, &raw mut rect) }.ok()?;
    let src_w = rect.right.saturating_sub(rect.left);
    let src_h = rect.bottom.saturating_sub(rect.top);
    (src_w > 0 && src_h > 0).then_some((src_w, src_h))
}

#[expect(unsafe_code, reason = "Win32 PrintWindow capture requires FFI calls")]
fn print_window_to_dc(hwnd: HWND, screen_dc: HDC, src_w: i32, src_h: i32) -> Option<(CompatDc, OwnedBitmap)> {
    // SAFETY: `CreateCompatibleDC` creates a memory DC compatible with the screen.
    let src_dc = CompatDc(unsafe { CreateCompatibleDC(Some(screen_dc)) });
    if src_dc.0.is_invalid() {
        return None;
    }
    // SAFETY: `screen_dc` is a real screen DC so the bitmap is 32bpp color, not 1bpp monochrome.
    let src_bmp = OwnedBitmap(unsafe { CreateCompatibleBitmap(screen_dc, src_w, src_h) });
    if src_bmp.0.is_invalid() {
        return None;
    }
    let src_sel = SelectedObject {
        dc: src_dc.0,
        // SAFETY: `src_bmp` lives longer than `src_sel`.
        prev: unsafe { SelectObject(src_dc.0, HGDIOBJ(src_bmp.0.0)) },
    };
    // SAFETY: `src_dc.0` holds a `src_w x src_h` bitmap.
    if !unsafe { PrintWindow(hwnd, src_dc.0, PW_RENDERFULLCONTENT) }.as_bool() {
        return None;
    }
    drop(src_sel);
    Some((src_dc, src_bmp))
}

#[expect(unsafe_code, reason = "Win32 DIB section and StretchBlt require FFI calls")]
fn scale_dc_to_bgra(
    screen_dc: HDC,
    src_dc: HDC,
    src_bmp: HBITMAP,
    src_w: i32,
    src_h: i32,
    dst_w: i32,
    dst_h: i32,
) -> Option<Vec<u8>> {
    // SAFETY: Creates destination memory DC compatible with screen.
    let dst_dc = CompatDc(unsafe { CreateCompatibleDC(Some(screen_dc)) });
    if dst_dc.0.is_invalid() {
        return None;
    }
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).unwrap_or(40),
            biWidth: dst_w,
            biHeight: -dst_h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits_ptr: *mut c_void = std::ptr::null_mut();
    // SAFETY: `info` describes a valid top-down 32bpp BGRA DIB; `bits_ptr` receives pixel memory.
    let dst_bmp = OwnedBitmap(
        unsafe {
            CreateDIBSection(
                Some(dst_dc.0),
                &raw const info,
                DIB_RGB_COLORS,
                &raw mut bits_ptr,
                None,
                0,
            )
        }
        .ok()?,
    );
    if dst_bmp.0.is_invalid() || bits_ptr.is_null() {
        return None;
    }
    let _src_sel = SelectedObject {
        dc: src_dc,
        // SAFETY: `src_bmp` outlives `_src_sel`.
        prev: unsafe { SelectObject(src_dc, HGDIOBJ(src_bmp.0)) },
    };
    let _dst_sel = SelectedObject {
        dc: dst_dc.0,
        // SAFETY: `dst_bmp` outlives `_dst_sel`.
        prev: unsafe { SelectObject(dst_dc.0, HGDIOBJ(dst_bmp.0.0)) },
    };
    // SAFETY: Sets halftone scaling mode on `dst_dc`.
    unsafe { SetStretchBltMode(dst_dc.0, HALFTONE) };
    // SAFETY: Resets brush origin after HALFTONE mode change.
    let _ = unsafe { SetBrushOrgEx(dst_dc.0, 0, 0, None) };
    // SAFETY: Both DCs hold valid bitmaps of matching dimensions.
    if !unsafe {
        StretchBlt(
            dst_dc.0,
            0,
            0,
            dst_w,
            dst_h,
            Some(src_dc),
            0,
            0,
            src_w,
            src_h,
            SRCCOPY,
        )
    }
    .as_bool()
    {
        return None;
    }
    // SAFETY: Flushes GDI operations before reading DIB memory.
    let _ = unsafe { GdiFlush() };

    let byte_len = usize::try_from(dst_w)
        .ok()?
        .checked_mul(usize::try_from(dst_h).ok()?)?
        .checked_mul(4)?;
    // SAFETY: `bits_ptr` points to a DIB section buffer of `byte_len` bytes owned by `dst_bmp`.
    let raw = unsafe { std::slice::from_raw_parts(bits_ptr.cast::<u8>(), byte_len) };
    Some(raw.to_vec())
}

#[expect(unsafe_code, reason = "Win32 GetDC is an FFI call")]
fn capture_window_bgra(hwnd: HWND, max_w: u32, max_h: u32) -> Option<(u32, u32, Vec<u8>)> {
    if !is_capturable_window(hwnd) {
        return None;
    }
    let (src_w, src_h) = window_size(hwnd)?;
    // SAFETY: `GetDC(None)` acquires the screen DC released by `ScreenDc::drop`.
    let screen_dc = ScreenDc(unsafe { GetDC(None) });
    if screen_dc.0.is_invalid() {
        return None;
    }
    let (src_dc, src_bmp) = print_window_to_dc(hwnd, screen_dc.0, src_w, src_h)?;
    let (dst_w, dst_h) = fit_dimensions(src_w, src_h, max_w, max_h);
    let mut pixels = scale_dc_to_bgra(
        screen_dc.0,
        src_dc.0,
        src_bmp.0,
        src_w,
        src_h,
        dst_w,
        dst_h,
    )?;

    let mut has_non_black = false;
    for [b, g, r, a] in pixels.as_chunks_mut::<4>().0 {
        if *b != 0 || *g != 0 || *r != 0 {
            has_non_black = true;
        }
        *a = 255;
    }
    if !has_non_black {
        return None;
    }
    Some((u32::try_from(dst_w).ok()?, u32::try_from(dst_h).ok()?, pixels))
}

#[napi]
pub(crate) fn capture_window_thumbnail(
    env: &Env,
    hwnd_str: String,
    max_width: u32,
    max_height: u32,
) -> napi::Result<PromiseRaw<'_, Option<WindowThumbnail>>> {
    env.spawn_future_with_callback(
        async move {
            tokio::task::spawn_blocking(move || {
                let hwnd = parse_hwnd(&hwnd_str)?;
                capture_window_bgra(hwnd, max_width, max_height)
            })
            .await
            .map_err(|error| napi::Error::from_reason(error.to_string()))
        },
        |_env, result| {
            Ok(result.map(|(width, height, bytes)| WindowThumbnail {
                width,
                height,
                data: Buffer::from(bytes),
            }))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::fit_dimensions;

    #[test]
    fn fits_aspect_ratio_inside_bounds() {
        assert_eq!(fit_dimensions(1920, 1080, 320, 180), (320, 180));
        assert_eq!(fit_dimensions(1080, 1920, 320, 180), (101, 180));
        assert_eq!(fit_dimensions(100, 50, 320, 180), (100, 50));
    }
}
