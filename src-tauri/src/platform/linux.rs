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

/// Registered FreeDesktop multi-categories (Games + Internet).
const DEFAULT_CATEGORIES: &str = "Game;Network;";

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

fn find_system_desktop_entry(stem: &str) -> Option<std::path::PathBuf> {
    let data_dirs = std::env::var_os("XDG_DATA_DIRS")
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| std::ffi::OsString::from("/usr/local/share:/usr/share"));
    for dir in std::env::split_paths(&data_dirs) {
        if !dir.is_absolute() {
            continue;
        }
        let candidate = dir.join("applications").join(format!("{stem}.desktop"));
        // Follow symlinks on read so immutable distros (e.g. NixOS/OSTree) resolve cleanly.
        if std::fs::metadata(&candidate).is_ok_and(|m| m.is_file()) {
            return Some(candidate);
        }
    }
    None
}

fn is_symlink(path: &std::path::Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

fn write_file_atomic(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if is_symlink(path) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "refusing to write through symlink",
        ));
    }
    let Some(parent) = path.parent() else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "target path has no parent directory",
        ));
    };
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy())
        .unwrap_or_default();
    let tmp = parent.join(format!(".tmp.{}.{name}", std::process::id()));
    let write_res = std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, path));
    if write_res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    write_res
}

const SHADOW_MARKER: &str = "# Managed by LZ Launcher holiday icons. Delete this file to restore the packaged launcher.\n";

fn ensure_categories_line(content: &str, required_categories: &str) -> String {
    let required: Vec<&str> = required_categories
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let mut out: Vec<String> = Vec::new();
    let mut saw_categories = false;
    for line in content.lines() {
        if let Some(existing_raw) = line.strip_prefix("Categories=") {
            saw_categories = true;
            let existing: Vec<&str> = existing_raw
                .split(';')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect();
            let has_all = required.iter().all(|req| existing.contains(req));
            if has_all {
                out.push(line.to_string());
            } else {
                let mut merged: Vec<&str> = required.clone();
                for token in existing {
                    if !merged.contains(&token) {
                        merged.push(token);
                    }
                }
                out.push(format!("Categories={};", merged.join(";")));
            }
        } else {
            out.push(line.to_string());
        }
    }
    if !saw_categories {
        let line = format!("Categories={required_categories}");
        if let Some(pos) = out.iter().position(|l| l.starts_with("Type=")) {
            out.insert(pos + 1, line);
        } else if let Some(pos) = out.iter().position(|l| l.trim() == "[Desktop Entry]") {
            out.insert(pos + 1, line);
        } else {
            out.push(line);
        }
    }
    out.join("\n") + "\n"
}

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
/// Managed shadows are always rebuilt from the packaged system entry
/// in `$XDG_DATA_DIRS` so package upgrades propagate updated
/// categories/keywords/Exec on every Linux distro and flavor.
/// `None` removes the shadow (or restores the stock themed icon
/// when the user entry pre-existed without our marker).
pub fn apply_holiday_icon(app_name: &str, variant: Option<crate::holiday::Variant>) {
    let Some(data_home) = xdg_data_home() else {
        return;
    };
    let stem = desktop_stem(app_name);
    let apps_dir = data_home.join("applications");
    let shadow = apps_dir.join(format!("{stem}.desktop"));
    if is_symlink(&shadow) {
        return;
    }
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
            if write_file_atomic(&icon_path, variant_png(variant)).is_err() {
                return;
            }
            let existing_shadow = std::fs::read_to_string(&shadow).ok();
            let is_preexisting_user_entry = existing_shadow
                .as_deref()
                .is_some_and(|c| !c.starts_with(SHADOW_MARKER));
            let mut content = if is_preexisting_user_entry {
                existing_shadow.unwrap_or_default()
            } else if let Some(system_entry) = find_system_desktop_entry(&stem) {
                std::fs::read_to_string(&system_entry).unwrap_or_default()
            } else {
                existing_shadow.unwrap_or_default()
            };
            if content.is_empty() {
                let exe = std::env::current_exe().unwrap_or_default();
                content = format!(
                    "[Desktop Entry]\nType=Application\nName={app_name}\nCategories={DEFAULT_CATEGORIES}\nExec={}\nTerminal=false\n",
                    exe.display()
                );
            }
            let content = ensure_categories_line(&content, DEFAULT_CATEGORIES);
            let mut content = set_icon_line(&content, &icon_path.to_string_lossy());
            if !is_preexisting_user_entry && !content.starts_with(SHADOW_MARKER) {
                content = format!("{SHADOW_MARKER}{content}");
            }
            if std::fs::create_dir_all(&apps_dir).is_ok() {
                let _ = write_file_atomic(&shadow, content.as_bytes());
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
                // restore the stock themed icon name and categories in place.
                if let Ok(content) = std::fs::read_to_string(&shadow) {
                    let restored = set_icon_line(&content, &slugify(app_name));
                    let restored = ensure_categories_line(&restored, DEFAULT_CATEGORIES);
                    let _ = write_file_atomic(&shadow, restored.as_bytes());
                }
            }
            refresh_desktop_database(&apps_dir);
        }
    }
}

/// Remove a managed user-local holiday desktop-entry shadow if present.
/// Safe on all Linux distributions and desktop environments; never
/// removes symlinks or unmanaged user entries.
pub fn clear_holiday_icon_shadow(app_name: &str) -> bool {
    let Some(data_home) = xdg_data_home() else {
        return false;
    };
    let stem = desktop_stem(app_name);
    let apps_dir = data_home.join("applications");
    let shadow = apps_dir.join(format!("{stem}.desktop"));
    if is_symlink(&shadow) {
        return false;
    }
    let ours = std::fs::read_to_string(&shadow)
        .is_ok_and(|c| c.starts_with(SHADOW_MARKER));
    let removed = if ours {
        std::fs::remove_file(&shadow).is_ok()
    } else {
        false
    };
    if removed {
        refresh_desktop_database(&apps_dir);
    }
    removed
}

/// CLI-mode entry (`--clear-holiday-icon`): remove the managed shadow
/// and print a concise status line.
pub fn clear_holiday_icon_shadow_cli() {
    if clear_holiday_icon_shadow(PRODUCT_NAME) {
        println!("Removed managed holiday desktop shadow for {PRODUCT_NAME}.");
    } else {
        println!("No managed holiday desktop shadow found for {PRODUCT_NAME}.");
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
