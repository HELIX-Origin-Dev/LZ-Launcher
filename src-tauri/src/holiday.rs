//! Holiday icon variants, chosen by local date.
//!
//! The baked-in application icon never changes. In a variant
//! window (Halloween Oct 1-31, Christmas Dec 1-25, New Year Dec
//! 31 + Jan 1) the seasonal icon is applied per platform: Windows swaps
//! window/tray icons and repoints shortcuts (kept current by a
//! Task Scheduler task, see platform/windows.rs), Linux shadows
//! the desktop entry with a seasonal Icon (kept current by a
//! systemd user timer, see platform/linux.rs), macOS swaps the
//! Dock tile while running, and iOS/Android switch the launcher
//! icon via system alternate-icon/alias mechanisms. Outside a
//! variant window every platform is restored to the primary icon.
//! Windows icon resources live above the app-icon resource id
//! (32512) so the default icon stays shortcut index 0.

#[cfg(desktop)]
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Christmas,
    NewYear,
    Halloween,
}

impl Variant {
    /// Windows exe icon resource id (see build.rs, which embeds
    /// these via `append_rc_content` next to the app icon 32512).
    /// Windows-only: the sole caller is platform/windows.rs, so on
    /// every other target this would be dead code under `-D warnings`.
    #[cfg(windows)]
    pub fn resource_id(self) -> u16 {
        match self {
            Variant::Christmas => 32513,
            Variant::NewYear => 32514,
            Variant::Halloween => 32515,
        }
    }

    /// Shortcut icon index for this variant. Icon resources are
    /// enumerated in resource-id order, so the app icon (32512) is
    /// index 0 and the variants follow.
    #[cfg(desktop)]
    pub fn shortcut_index(self) -> i32 {
        match self {
            Variant::Christmas => 1,
            Variant::NewYear => 2,
            Variant::Halloween => 3,
        }
    }
}

/// Halloween: Oct 1-31. Christmas: Dec 1-25. New Year: Dec 31 and Jan 1. Default otherwise.
pub fn variant_for_today() -> Option<Variant> {
    let md = chrono::Local::now().format("%m-%d").to_string();
    if md.as_str() >= "10-01" && md.as_str() <= "10-31" {
        Some(Variant::Halloween)
    } else if md.as_str() >= "12-01" && md.as_str() <= "12-25" {
        Some(Variant::Christmas)
    } else if md == "12-31" || md == "01-01" {
        Some(Variant::NewYear)
    } else {
        None
    }
}

/// Apply today's variant (if any). Registers the per-OS background
/// keep-current mechanism first (Windows Task Scheduler task,
/// Linux systemd user timer), then applies the system icon, then
/// the Windows window/tray/shortcut swap. On default days this
/// restores the primary icon everywhere and re-points Windows
/// shortcuts at the default, tidying up after a holiday launch.
#[cfg(desktop)]
pub fn apply<R: tauri::Runtime>(app: &AppHandle<R>, app_name: &str) {
    crate::platform::register_holiday_icon_task(app, app_name);
    crate::platform::register_holiday_timer(app_name);
    let variant = variant_for_today();
    crate::platform::apply_system_holiday_icon(app, app_name, variant);
    let Some(variant) = variant else {
        crate::platform::update_shortcut_icon(app_name, 0);
        return;
    };
    let Some(image) = crate::platform::load_holiday_icon(variant) else {
        return;
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_icon(image.clone());
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_icon(Some(image));
    }
    crate::platform::update_shortcut_icon(app_name, variant.shortcut_index());
}

/// Mobile: apply today's variant to the launcher icon (iOS alternate
/// icon, Android activity-alias), or restore the primary icon.
#[cfg(mobile)]
pub fn apply_mobile() {
    crate::platform::apply_mobile_holiday_icon(variant_for_today());
}

/// Linux CLI entry points run before any GTK/window initialization:
/// `--apply-holiday-icon` applies today's variant (used by the systemd
/// user timer), and `--clear-holiday-icon` removes any managed
/// user-local desktop-entry shadow so the packaged entry takes effect
/// immediately. Returns true when a handled flag was present (caller
/// must exit without starting the app).
#[cfg(target_os = "linux")]
pub fn handle_holiday_cli() -> bool {
    if std::env::args().any(|a| a == "--clear-holiday-icon") {
        crate::platform::clear_holiday_icon_shadow();
        true
    } else if std::env::args().any(|a| a == "--apply-holiday-icon") {
        crate::platform::apply_holiday_icon_for_date();
        true
    } else {
        false
    }
}
