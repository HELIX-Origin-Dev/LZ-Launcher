//! macOS-only platform hooks (WKWebView).
//!
//! WKWebView exposes no browser-process argument surface, so extra
//! browser args are ignored here by design (documented limitation);
//! proxy/UA-class behavior that needs browser args is Windows-only.

use tauri::{webview::WebviewWindowBuilder, Manager};

#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// macOS title-bar style (`hidden` / `hiddenInset`); other values leave
/// the default title bar untouched.
#[allow(dead_code)]
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    use tauri::TitleBarStyle;
    // Tauri 2.13 renamed the variants: old `hidden` is now
    // Transparent, old `hiddenInset` is now Overlay.
    match style {
        Some("hidden") => builder.title_bar_style(TitleBarStyle::Transparent),
        Some("hiddenInset") => builder.title_bar_style(TitleBarStyle::Overlay),
        _ => builder,
    }
}

fn variant_png(variant: crate::holiday::Variant) -> &'static [u8] {
    match variant {
        crate::holiday::Variant::Christmas => {
            include_bytes!("../../icons/holiday/christmas.png")
        }
        crate::holiday::Variant::NewYear => {
            include_bytes!("../../icons/holiday/new-year.png")
        }
        crate::holiday::Variant::Halloween => {
            include_bytes!("../../icons/holiday/halloween.png")
        }
    }
}

/// Holiday-variant icon from the bundled PNG masters (embedded at
/// compile time; feeds the runtime window/tray swap).
#[allow(dead_code)]
pub fn load_holiday_icon(
    variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    tauri::image::Image::from_bytes(variant_png(variant)).ok()
}

/// Swap the Dock tile icon for the variant (or restore the primary
/// icon when None) via `NSApplication.applicationIconImage` — the
/// documented runtime mechanism; affects the running app's Dock
/// tile only (Finder/Launchpad keep the bundle icon). Must run on
/// the main thread (startup apply does).
pub fn apply_dock_icon(variant: Option<crate::holiday::Variant>) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSData;

    unsafe {
        let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        match variant {
            Some(variant) => {
                let data = NSData::with_bytes(variant_png(variant));
                let alloc: *mut AnyObject = msg_send![class!(NSImage), alloc];
                let image: *mut AnyObject = msg_send![alloc, initWithData: &*data];
                if !image.is_null() {
                    let _: () = msg_send![app, setApplicationIconImage: image];
                }
            }
            None => {
                let _: () =
                    msg_send![app, setApplicationIconImage: std::ptr::null_mut::<AnyObject>()];
            }
        }
    }
}
