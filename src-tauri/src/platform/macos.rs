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
