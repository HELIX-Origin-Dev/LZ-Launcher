//! iOS-only platform hooks (WKWebView on iOS).
//!
//! The iOS webview exposes no browser-process argument surface and
//! no title-bar styling, so both hooks are no-ops by design
//! (documented limitation, mirroring the android module). This
//! module exists from the start so iOS-specific support lands here
//! instead of leaking into the macOS module (separate target_os).

use tauri::{webview::WebviewWindowBuilder, Manager};

#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

#[allow(dead_code)]
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}
