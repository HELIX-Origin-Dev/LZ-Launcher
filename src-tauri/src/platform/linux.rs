//! Linux-only platform hooks (WebKitGTK).
//!
//! WebKitGTK exposes no browser-process argument surface, so extra
//! browser args are ignored here by design (documented limitation).

use tauri::{webview::WebviewWindowBuilder, Manager};

#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// Holiday-variant icon from the bundled PNG masters (embedded
/// at compile time; Linux desktop icons stay static, this feeds
/// the runtime window/tray swap).
#[allow(dead_code)]
pub fn load_holiday_icon(
    variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    let bytes: &[u8] = match variant {
        crate::holiday::Variant::Christmas => {
            include_bytes!("../../icons/holiday/christmas.png")
        }
        crate::holiday::Variant::NewYear => {
            include_bytes!("../../icons/holiday/new-year.png")
        }
    };
    tauri::image::Image::from_bytes(bytes).ok()
}
