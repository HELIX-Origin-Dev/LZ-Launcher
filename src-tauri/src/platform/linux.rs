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

/// Holiday-variant icon from the bundled PNG masters (embedded at
/// compile time; feeds the runtime window/tray swap).
#[allow(dead_code)]
pub fn load_holiday_icon(
    variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    tauri::image::Image::from_bytes(variant_png(variant)).ok()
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

/// Product name for CLI-mode applies (no options loaded there).
const PRODUCT_NAME: &str = "LZ Launcher";

fn slugify(app_name: &str) -> String {
    app_name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_whitespace() { '-' } else { c })
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect()
}

fn desktop_stem(app_name: &str) -> String {
    app_name.chars().filter(|c| !c.is_whitespace()).collect()
}

fn xdg_data_home() -> Option<std::path::PathBuf> {
    match std::env::var_os("XDG_DATA_HOME") {
        Some(v) if !v.is_empty() => Some(v.into()),
        _ => std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".local/share")),
    }
}

const SHADOW_MARKER: &str = "# Managed by LZ Launcher holiday icons. Delete this file to restore the packaged launcher.\n";

fn set_icon_line(content: &str, icon_value: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut replaced = false;
    for line in content.lines() {
        if line.starts_with("Icon=") {
            out.push(format!("Icon={icon_value}"));
            replaced = true;
        } else {
            out.push(line.to_string());
        }
    }
    if !replaced {
        if let Some(pos) = out.iter().position(|l| l.starts_with("Exec=")) {
            out.insert(pos + 1, format!("Icon={icon_value}"));
        }
    }
    out.join("\n") + "\n"
}

fn refresh_desktop_database(apps_dir: &std::path::Path) {
    let _ = std::process::Command::new("update-desktop-database")
        .arg(apps_dir)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Apply today's variant to the launcher icon via a user-local
/// desktop-entry shadow: `$XDG_DATA_HOME/applications/<Stem>.desktop`
/// outranks the system entry (XDG precedence), so rewriting its
/// `Icon=` to the seasonal PNG (absolute path, no theme-cache
/// dependency) switches the launcher/tray icon without root.
/// `None` removes the shadow (or restores the stock themed icon
/// when the user entry pre-existed without our marker).
pub fn apply_holiday_icon(app_name: &str, variant: Option<crate::holiday::Variant>) {
    let Some(data_home) = xdg_data_home() else {
        return;
    };
    let stem = desktop_stem(app_name);
    let apps_dir = data_home.join("applications");
    let shadow = apps_dir.join(format!("{stem}.desktop"));
    match variant {
        Some(variant) => {
            let icon_dir = data_home.join(slugify(app_name)).join("icons");
            if std::fs::create_dir_all(&icon_dir).is_err() {
                return;
            }
            let file_name = match variant {
                crate::holiday::Variant::Christmas => "christmas.png",
                crate::holiday::Variant::NewYear => "new-year.png",
                crate::holiday::Variant::Halloween => "halloween.png",
            };
            let icon_path = icon_dir.join(file_name);
            if std::fs::write(&icon_path, variant_png(variant)).is_err() {
                return;
            }
            let system_entry =
                std::path::PathBuf::from(format!("/usr/share/applications/{stem}.desktop"));
            let mut content = if shadow.exists() {
                std::fs::read_to_string(&shadow).unwrap_or_default()
            } else if system_entry.exists() {
                std::fs::read_to_string(&system_entry).unwrap_or_default()
            } else {
                String::new()
            };
            if content.is_empty() {
                let exe = std::env::current_exe().unwrap_or_default();
                content = format!(
                    "[Desktop Entry]\nType=Application\nName={app_name}\nCategories=Game;Network;\nExec={}\nTerminal=false\n",
                    exe.display()
                );
            }
            let mut content = set_icon_line(&content, &icon_path.to_string_lossy());
            if !content.starts_with(SHADOW_MARKER) {
                content = format!("{SHADOW_MARKER}{content}");
            }
            if std::fs::create_dir_all(&apps_dir).is_ok() {
                let _ = std::fs::write(&shadow, content);
                refresh_desktop_database(&apps_dir);
            }
        }
        None => {
            let ours = std::fs::read_to_string(&shadow)
                .is_ok_and(|c| c.starts_with(SHADOW_MARKER));
            if ours {
                let _ = std::fs::remove_file(&shadow);
            } else if shadow.exists() {
                // Pre-existing user entry (e.g. AppImage integration):
                // restore the stock themed icon name in place.
                if let Ok(content) = std::fs::read_to_string(&shadow) {
                    let restored = set_icon_line(&content, &slugify(app_name));
                    let _ = std::fs::write(&shadow, restored);
                }
            }
            refresh_desktop_database(&apps_dir);
        }
    }
}

/// CLI-mode entry (systemd service): apply today's variant.
pub fn apply_holiday_icon_for_date() {
    apply_holiday_icon(
        PRODUCT_NAME,
        crate::holiday::variant_for_today(),
    );
}

/// Register the systemd user timer that keeps the launcher icon
/// current on variant boundary dates even when the app never
/// launches (the Linux Task Scheduler equivalent). Units are
/// written to `~/.config/systemd/user/` and enabled best-effort;
/// user timers need no root and no lingering for this use case
/// (Persistent=true catches up at the next login).
pub fn register_holiday_timer(app_name: &str) {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(home) = std::env::var_os("HOME") else {
        return;
    };
    let unit_dir =
        std::path::PathBuf::from(home).join(".config/systemd/user");
    if std::fs::create_dir_all(&unit_dir).is_err() {
        return;
    }
    let slug = slugify(app_name);
    let exe_display = exe.display();
    let service = format!(
        "[Unit]\nDescription={app_name} holiday icon (calendar)\n\n[Service]\nType=oneshot\nConditionPathExists={exe_display}\nExecStart={exe_display} --apply-holiday-icon\n"
    );
    let timer = format!(
        "[Unit]\nDescription=\"{app_name} holiday icon timer\"\n\n[Timer]\nOnCalendar=*-*-01 00:05:00\nOnCalendar=*-*-26 00:05:00\nOnCalendar=*-12-31 00:05:00\nOnCalendar=*-01-02 00:05:00\nPersistent=true\nAccuracySec=1min\nUnit={slug}-holiday.service\n\n[Install]\nWantedBy=timers.target\n"
    );
    let service_path = unit_dir.join(format!("{slug}-holiday.service"));
    let timer_path = unit_dir.join(format!("{slug}-holiday.timer"));
    if std::fs::write(&service_path, service).is_err()
        || std::fs::write(&timer_path, timer).is_err()
    {
        return;
    }
    let _ = std::process::Command::new("systemctl")
        .args(["--user", "daemon-reload"])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    let _ = std::process::Command::new("systemctl")
        .args([
            "--user",
            "enable",
            "--now",
            &format!("{slug}-holiday.timer"),
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Align the GTK program name with the productName-derived desktop
/// file stem (e.g. "NH Reader" -> "NHReader.desktop") so Wayland
/// app_id resolution finds the desktop entry and KWin shows the
/// correct window icon instead of the generic Wayland fallback
/// (tauri#16669). GTK derives app_id from prgname, which defaults
/// to the binary name; the bundler names the desktop file after
/// productName. Must run before GTK initializes.
pub fn set_gtk_program_name(product_name: &str) {
    let stem: String = product_name
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    glib::set_prgname(Some(stem.as_str()));
}
