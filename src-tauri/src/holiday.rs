//! Holiday icon variants, chosen at startup by local date.
//!
//! The baked-in application icon never changes; when today falls in
//! a variant window the window/tray icons are swapped at runtime
//! (and, on Windows, shortcut icon indexes are pointed at the
//! matching icon resource embedded in the exe). Windows icon
//! resources live above the app-icon resource id (32512) so the
//! default icon stays shortcut index 0.

#[cfg(desktop)]
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Variant {
    Christmas,
    NewYear,
}

impl Variant {
    /// Windows exe icon resource id (see build.rs, which embeds
    /// these via `append_rc_content` next to the app icon 32512).
    /// Windows-only: the sole caller is platform/windows.rs, so on
    /// every other target this would be dead code under -D warnings.
    #[cfg(windows)]
    pub fn resource_id(self) -> u16 {
        match self {
            Variant::Christmas => 32513,
            Variant::NewYear => 32514,
        }
    }

    /// Shortcut icon index for this variant. Icon resources are
    /// enumerated in resource-id order, so the app icon (32512) is
    /// index 0 and the variants follow.
    pub fn shortcut_index(self) -> i32 {
        match self {
            Variant::Christmas => 1,
            Variant::NewYear => 2,
        }
    }
}

/// Christmas: Dec 1-25. New Year: Dec 31 and Jan 1. Default otherwise.
pub fn variant_for_today() -> Option<Variant> {
    let md = chrono::Local::now().format("%m-%d").to_string();
    if md.as_str() >= "12-01" && md.as_str() <= "12-25" {
        Some(Variant::Christmas)
    } else if md == "12-31" || md == "01-01" {
        Some(Variant::NewYear)
    } else {
        None
    }
}

/// Apply today's variant (if any) to the main window and tray, and
/// point this app's shortcuts at the matching icon. On default
/// days this only re-points shortcuts at the default icon, which
/// tidies up after a holiday launch changed them.
#[cfg(desktop)]
pub fn apply<R: tauri::Runtime>(app: &AppHandle<R>, app_name: &str) {
    // Windows: daily/at-logon task keeps shortcuts switched on
    // boundary dates even when the app never launches (no-op elsewhere).
    crate::platform::register_holiday_icon_task(app, app_name);
    let Some(variant) = variant_for_today() else {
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
