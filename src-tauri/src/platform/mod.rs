//! Per-OS platform hooks. Shared/template code never branches on the
//! OS inline; platform-specific behavior lives in the cfg-gated
//! modules below so one platform's constraints never block another.

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(any(target_os = "android", target_os = "ios"))]
pub mod mobile;
#[cfg(target_os = "windows")]
pub mod windows;

use tauri::{webview::WebviewWindowBuilder, Manager};

/// Apply extra browser-process arguments (Windows/WebView2 only;
/// other platforms have no equivalent surface and ignore them).
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "windows")]
    {
        windows::apply_browser_args(builder, _args)
    }
    #[cfg(target_os = "macos")]
    {
        macos::apply_browser_args(builder, _args)
    }
    #[cfg(target_os = "linux")]
    {
        linux::apply_browser_args(builder, _args)
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        mobile::apply_browser_args(builder, _args)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux", target_os = "android", target_os = "ios")))]
    {
        builder
    }
}

/// Pre-GTK platform identity alignment (Linux: GTK program name vs
/// desktop file stem — see linux.rs). No-op on other platforms.
/// Call before tauri::Builder initializes GTK.
pub fn prepare_platform_identity(product_name: &str) {
    #[cfg(target_os = "linux")]
    {
        linux::set_gtk_program_name(product_name);
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = product_name;
    }
}

/// Apply the macOS title-bar style (`--title-bar-style`); no-op elsewhere.
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "macos")]
    {
        macos::apply_title_bar_style(builder, style)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = style;
        builder
    }
}
