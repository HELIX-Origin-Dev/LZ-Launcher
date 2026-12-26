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

/// Align the GTK program name with the productName-derived desktop
/// file stem (e.g. "LZ Launcher" -> "LZ Launcher.desktop") so Wayland
/// app_id resolution finds the desktop entry and KWin shows the
/// correct window icon instead of the generic Wayland fallback
/// (tauri#16669). GTK derives app_id from prgname, which defaults
/// to the binary name; the bundler names the desktop file after
/// productName. Must run before GTK initializes.
pub fn set_gtk_program_name(product_name: &str) {
    glib::set_prgname(Some(product_name));
}
