use windows::Win32::Graphics::Gdi::{
    DeleteDC, DeleteObject, HBITMAP, HDC, HGDIOBJ, ReleaseDC, SelectObject,
};

pub(crate) struct ScreenDc(pub(crate) HDC);
impl Drop for ScreenDc {
    #[expect(unsafe_code, reason = "Win32 ReleaseDC is an FFI call")]
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: `self.0` came from `GetDC(None)`.
            unsafe {
                ReleaseDC(None, self.0);
            }
        }
    }
}

pub(crate) struct CompatDc(pub(crate) HDC);
impl Drop for CompatDc {
    #[expect(unsafe_code, reason = "Win32 DeleteDC is an FFI call")]
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: `self.0` came from `CreateCompatibleDC`.
            unsafe {
                let _ = DeleteDC(self.0);
            }
        }
    }
}

pub(crate) struct OwnedBitmap(pub(crate) HBITMAP);
impl Drop for OwnedBitmap {
    #[expect(unsafe_code, reason = "Win32 DeleteObject is an FFI call")]
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: `self.0` is not selected into a DC when dropped.
            unsafe {
                let _ = DeleteObject(HGDIOBJ(self.0.0));
            }
        }
    }
}

pub(crate) struct SelectedObject {
    pub(crate) dc: HDC,
    pub(crate) prev: HGDIOBJ,
}
impl Drop for SelectedObject {
    #[expect(unsafe_code, reason = "Win32 SelectObject is an FFI call")]
    fn drop(&mut self) {
        if !self.prev.is_invalid() {
            // SAFETY: Restores the DC's original object before bitmap deletion.
            unsafe {
                SelectObject(self.dc, self.prev);
            }
        }
    }
}
