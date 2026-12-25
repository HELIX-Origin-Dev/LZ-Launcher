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

/// Register the holiday-icon systemd user timer (Linux only;
/// no-op elsewhere). Fires on variant boundary dates so the
/// launcher icon switches even when the app never launches.
#[cfg(desktop)]
pub fn register_holiday_timer(app_name: &str) {
    #[cfg(target_os = "linux")]
    {
        linux::register_holiday_timer(app_name);
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app_name;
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

/// Apply the system-level holiday icon for the variant (or the
/// primary icon when None): macOS Dock tile, iOS alternate icon,
/// Android launcher alias, Linux XDG desktop-entry shadow.
/// Windows handles its equivalents in holiday::apply itself.
#[cfg(desktop)]
pub fn apply_system_holiday_icon<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    app_name: &str,
    variant: Option<crate::holiday::Variant>,
) {
    // Each desktop OS consumes a different subset of the arguments;
    // mark them all used so `-D warnings` holds on every target.
    let _ = (app, app_name, variant);
    #[cfg(target_os = "macos")]
    {
        macos::apply_dock_icon(variant);
    }
    #[cfg(target_os = "linux")]
    {
        linux::apply_holiday_icon(app_name, variant);
    }
}

/// Mobile launcher-icon switch: iOS alternate icon, Android
/// activity-alias. Called from holiday::apply_mobile at startup.
#[cfg(mobile)]
pub fn apply_mobile_holiday_icon(variant: Option<crate::holiday::Variant>) {
    #[cfg(target_os = "ios")]
    {
        mobile::apply_alternate_icon(variant);
    }
    #[cfg(target_os = "android")]
    {
        mobile::apply_launcher_icon(variant);
    }
}

/// Linux service entry: apply today's variant (called from the
/// systemd timer via the binary's `--apply-holiday-icon` mode).
#[cfg(target_os = "linux")]
pub fn apply_holiday_icon_for_date() {
    linux::apply_holiday_icon_for_date();
}

/// Linux CLI entry: remove any managed user-local holiday desktop
/// shadow (`--clear-holiday-icon`).
#[cfg(target_os = "linux")]
pub fn clear_holiday_icon_shadow() {
    linux::clear_holiday_icon_shadow_cli();
}
