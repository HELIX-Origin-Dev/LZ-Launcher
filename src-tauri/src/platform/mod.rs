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

/// Load today's holiday-variant icon image for the runtime
/// window/tray swap (see holiday.rs). Windows reads the variant
/// icon resource embedded in the exe; other desktop platforms
/// decode the bundled PNG master.
#[cfg(desktop)]
pub fn load_holiday_icon(
    variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    #[cfg(target_os = "windows")]
    {
        windows::load_holiday_icon(variant)
    }
    #[cfg(target_os = "macos")]
    {
        macos::load_holiday_icon(variant)
    }
    #[cfg(target_os = "linux")]
    {
        linux::load_holiday_icon(variant)
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        mobile::load_holiday_icon(variant)
    }
    #[cfg(not(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux",
        target_os = "android",
        target_os = "ios"
    )))]
    {
        let _ = variant;
        None
    }
}

/// Register the holiday-icon scheduled task (Windows only;
/// no-op elsewhere). Complements launch-time switching: the task
/// fires daily + at logon so shortcuts switch on variant boundary
/// dates even when the app never launches.
#[cfg(desktop)]
pub fn register_holiday_icon_task<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    app_name: &str,
) {
    #[cfg(target_os = "windows")]
    {
        windows::register_holiday_icon_task(app, app_name)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, app_name);
    }
}

/// Point this app's shortcuts at the given exe icon index
/// (Windows only; no-op elsewhere).
#[cfg(desktop)]
pub fn update_shortcut_icon(app_name: &str, icon_index: i32) {
    #[cfg(target_os = "windows")]
    {
        windows::update_shortcut_icon(app_name, icon_index)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app_name, icon_index);
    }
}
