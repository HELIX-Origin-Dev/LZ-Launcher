//! SQLite persistence layer (cache + secure storage) on a dedicated
//! background thread.
//!
//! Architecture rule for generated apps: the UI thread never touches
//! disk. Frontends keep an in-memory copy and hydrate/mutate through
//! these commands; every command is async and resolves over a channel
//! to the single worker thread that owns the SQLite connection, so
//! disk I/O can never block interaction. `cache` is the persistence
//! layer for app data; `secure` holds auth/session secrets (the file
//! lives in the OS app-data dir, inheriting its protections).

use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;

use tauri::State;

enum Request {
    Get {
        table: &'static str,
        key: String,
        reply: mpsc::Sender<Option<String>>,
    },
    Put {
        table: &'static str,
        key: String,
        value: String,
        reply: mpsc::Sender<Result<(), String>>,
    },
    Delete {
        table: &'static str,
        key: String,
        reply: mpsc::Sender<Result<(), String>>,
    },
}

pub struct CacheWorker {
    tx: std::sync::Mutex<mpsc::Sender<Request>>,
}

impl CacheWorker {
    pub fn spawn(db_path: PathBuf) -> Result<Self, String> {
        let (tx, rx) = mpsc::channel::<Request>();
        thread::Builder::new()
            .name("taurifier-store".to_string())
            .spawn(move || {
                let _ = run_worker(db_path, rx);
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            tx: std::sync::Mutex::new(tx),
        })
    }

    async fn get(&self, table: &'static str, key: String) -> Result<Option<String>, String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Get {
                table,
                key,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || {
            reply_rx.recv().ok().flatten()
        })
        .await
        .map_err(|e| e.to_string())?;
        Ok(joined)
    }

    async fn put(
        &self,
        table: &'static str,
        key: String,
        value: String,
    ) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Put {
                table,
                key,
                value,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || reply_rx.recv().ok())
            .await
            .map_err(|e| e.to_string())?;
        joined.ok_or_else(|| "store worker dropped".to_string())?
    }

    async fn delete(&self, table: &'static str, key: String) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        self.tx
            .lock()
            .map_err(|e| e.to_string())?
            .send(Request::Delete {
                table,
                key,
                reply: reply_tx,
            })
            .map_err(|e| e.to_string())?;
        let joined = tauri::async_runtime::spawn_blocking(move || reply_rx.recv().ok())
            .await
            .map_err(|e| e.to_string())?;
        joined.ok_or_else(|| "store worker dropped".to_string())?
    }
}

fn run_worker(db_path: PathBuf, rx: mpsc::Receiver<Request>) -> Result<(), String> {
    let conn = rusqlite::Connection::open(&db_path).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS secure (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);",
    )
    .map_err(|e| e.to_string())?;
    while let Ok(req) = rx.recv() {
        match req {
            Request::Get { table, key, reply } => {
                let value = conn
                    .query_row(
                        &format!("SELECT value FROM {table} WHERE key = ?1"),
                        [&key],
                        |row| row.get::<_, String>(0),
                    )
                    .optional()
                    .ok()
                    .flatten();
                let _ = reply.send(value);
            }
            Request::Put {
                table,
                key,
                value,
                reply,
            } => {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                let result = conn
                    .execute(
                        &format!(
                            "INSERT INTO {table} (key, value, updated_at) VALUES (?1, ?2, ?3) \
                             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
                        ),
                        rusqlite::params![key, value, now],
                    )
                    .map(|_| ())
                    .map_err(|e| e.to_string());
                let _ = reply.send(result);
            }
            Request::Delete { table, key, reply } => {
                let result = conn
                    .execute(
                        &format!("DELETE FROM {table} WHERE key = ?1"),
                        [&key],
                    )
                    .map(|_| ())
                    .map_err(|e| e.to_string());
                let _ = reply.send(result);
            }
        }
    }
    Ok(())
}

use rusqlite::OptionalExtension;

#[tauri::command]
pub async fn cache_get(state: State<'_, CacheWorker>, key: String) -> Result<Option<String>, String> {
    state.get("cache", key).await
}

#[tauri::command]
pub async fn cache_put(
    state: State<'_, CacheWorker>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.put("cache", key, value).await
}

#[tauri::command]
pub async fn cache_delete(state: State<'_, CacheWorker>, key: String) -> Result<(), String> {
    state.delete("cache", key).await
}

#[tauri::command]
pub async fn secure_get(state: State<'_, CacheWorker>, key: String) -> Result<Option<String>, String> {
    state.get("secure", key).await
}

#[tauri::command]
pub async fn secure_set(
    state: State<'_, CacheWorker>,
    key: String,
    value: String,
) -> Result<(), String> {
    state.put("secure", key, value).await
}

#[tauri::command]
pub async fn secure_delete(state: State<'_, CacheWorker>, key: String) -> Result<(), String> {
    state.delete("secure", key).await
}

/// The OS accent color as `#RRGGBB` for the caller's theme, read
/// live from the platform's documented system API on every call
/// (nothing cached or hardcoded app-side; the bridge re-reads on
/// theme flip and window focus):
/// - Windows: WinRT `UISettings.GetColorValue` — AccentDark1 in light
///   mode, AccentLight1 in dark mode (the WPF-UI production pattern).
///   Fallback: `AccentColor` DWORD under
///   `HKCU\Software\Microsoft\Windows\DWM`, decoded ABGR
///   (R = lowest byte — WPF-UI `UnsafeNativeMethods.GetAccentColor`).
/// - macOS: `defaults read -g AppleAccentColor` index mapped to the
///   per-theme Apple system colors (absent/-2 = default blue).
/// - Linux: GNOME `org.gnome.desktop.interface accent-color` via
///   `gsettings`, mapped to the exact libadwaita AccentColor hexes.
/// - Android/iOS: no sandbox-readable accent from Rust (Android
///   dynamic color lives in the platform palette APIs, iOS tint is
///   system blue) — `None`; the webview's CSS `AccentColor` system
///   keyword supplies the system accent there instead.
#[tauri::command]
pub async fn system_accent(_light: bool) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use windows::UI::ViewManagement::{UIColorType, UISettings};
        if let Ok(settings) = UISettings::new() {
            let ty = if _light {
                UIColorType::AccentDark1
            } else {
                UIColorType::AccentLight1
            };
            if let Ok(c) = settings.GetColorValue(ty) {
                return Some(format!("#{:02X}{:02X}{:02X}", c.R, c.G, c.B));
            }
        }
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(dwm) = hkcu.open_subkey(r"Software\Microsoft\Windows\DWM") {
            if let Ok(v) = dwm.get_value::<u32, _>("AccentColor") {
                // ABGR: alpha in the top byte, then blue, green, red.
                let r = v & 0xFF;
                let g = (v >> 8) & 0xFF;
                let b = (v >> 16) & 0xFF;
                if (r | g | b) != 0 {
                    return Some(format!("#{r:02X}{g:02X}{b:02X}"));
                }
            }
        }
        None
    }
    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("defaults")
            .args(["read", "-g", "AppleAccentColor"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let idx: i32 = text.trim().parse().ok()?;
        // Apple system colors, (light, dark) per accent index.
        let (light_hex, dark_hex) = match idx {
            -1 => ("#8E8E93", "#98989F"), // graphite
            0 => ("#FF3B30", "#FF453A"),  // red
            1 => ("#FF9500", "#FF9F0A"),  // orange
            2 => ("#FFCC00", "#FFD60A"),  // yellow
            3 => ("#34C759", "#30D158"),  // green
            5 => ("#AF52DE", "#BF5AF2"),  // purple
            6 => ("#FF2D55", "#FF375F"),  // pink
            _ => ("#007AFF", "#0A84FF"),  // 4 / -2 / absent: blue
        };
        Some(if _light { light_hex } else { dark_hex }.to_string())
    }
    #[cfg(target_os = "linux")]
    {
        // 1. FreeDesktop XDG Desktop Portal (KDE Plasma 6+, GNOME 47+, wlroots).
        if let Some(hex) = linux_portal_accent() {
            return Some(hex);
        }
        // 2. KDE kdeglobals ([General] AccentColor or [Colors:Selection] BackgroundNormal).
        if let Some(hex) = kde_color("General", "AccentColor")
            .or_else(|| kde_color("Colors:Selection", "BackgroundNormal"))
        {
            return Some(hex);
        }
        // 3. GNOME gsettings accent-color fallback.
        let out = std::process::Command::new("gsettings")
            .args(["get", "org.gnome.desktop.interface", "accent-color"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let name = text.trim().trim_matches('\'');
        let hex = match name {
            "blue" => "#3584e4",
            "teal" => "#2190a4",
            "green" => "#3a944a",
            "yellow" => "#c88800",
            "orange" => "#ed5b00",
            "red" => "#e62d42",
            "pink" => "#d56199",
            "purple" => "#9141ac",
            "slate" => "#6f8396",
            _ => return None,
        };
        Some(hex.to_string())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

#[cfg(target_os = "linux")]
fn parse_rgb_triplet(raw: &str) -> Option<(u8, u8, u8)> {
    let mut parts = raw.trim().split(',');
    let r: u8 = parts.next()?.trim().parse().ok()?;
    let g: u8 = parts.next()?.trim().parse().ok()?;
    let b: u8 = parts.next()?.trim().parse().ok()?;
    Some((r, g, b))
}

#[cfg(target_os = "linux")]
fn kde_rgb(section: &str, key: &str) -> Option<(u8, u8, u8)> {
    let config_dir = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    let content = std::fs::read_to_string(config_dir.join("kdeglobals")).ok()?;
    let header = format!("[{section}]");
    let mut in_section = false;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_section = trimmed == header;
            continue;
        }
        if in_section {
            if let Some((k, v)) = trimmed.split_once('=') {
                if k.trim() == key {
                    return parse_rgb_triplet(v);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn kde_color(section: &str, key: &str) -> Option<String> {
    let (r, g, b) = kde_rgb(section, key)?;
    Some(format!("#{r:02X}{g:02X}{b:02X}"))
}

#[cfg(target_os = "linux")]
fn linux_portal_accent() -> Option<String> {
    let out = std::process::Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.portal.Desktop",
            "--object-path",
            "/org/freedesktop/portal/desktop",
            "--method",
            "org.freedesktop.portal.Settings.Read",
            "org.freedesktop.appearance",
            "accent-color",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    // Format: "(<<(0.2392, 0.6824, 0.9137)>>,)"
    let start = text.find("<<(")? + 3;
    let end = text[start..].find(")>>")? + start;
    let mut parts = text[start..end].split(',');
    let r: f64 = parts.next()?.trim().parse().ok()?;
    let g: f64 = parts.next()?.trim().parse().ok()?;
    let b: f64 = parts.next()?.trim().parse().ok()?;
    let to_u8 = |v: f64| -> u8 { (v.clamp(0.0, 1.0) * 255.0).round() as u8 };
    let (r8, g8, b8) = (to_u8(r), to_u8(g), to_u8(b));
    if (r8 | g8 | b8) == 0 {
        return None;
    }
    Some(format!("#{r8:02X}{g8:02X}{b8:02X}"))
}

#[cfg(target_os = "linux")]
fn gtk_ini_theme() -> Option<&'static str> {
    let config_dir = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    for rel in ["gtk-4.0/settings.ini", "gtk-3.0/settings.ini"] {
        if let Ok(content) = std::fs::read_to_string(config_dir.join(rel)) {
            let mut prefer_dark: Option<bool> = None;
            let mut theme_dark = false;
            for line in content.lines() {
                let trimmed = line.trim();
                if let Some((k, v)) = trimmed.split_once('=') {
                    let key = k.trim();
                    let val = v.trim().to_lowercase();
                    if key == "gtk-application-prefer-dark-theme" {
                        if val == "1" || val == "true" {
                            prefer_dark = Some(true);
                        } else if val == "0" || val == "false" {
                            prefer_dark = Some(false);
                        }
                    } else if key == "gtk-theme-name" && (val.contains("dark") || val.ends_with(":dark")) {
                        theme_dark = true;
                    }
                }
            }
            if let Some(is_dark) = prefer_dark {
                return Some(if is_dark || theme_dark { "dark" } else { "light" });
            }
            if theme_dark {
                return Some("dark");
            }
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn linux_system_theme() -> Option<&'static str> {
    // 0. Explicit GTK_THEME override (minimal WMs: i3, sway, hyprland, openbox).
    if let Ok(env_theme) = std::env::var("GTK_THEME") {
        let lower = env_theme.to_lowercase();
        if lower.contains(":dark") || lower.contains("-dark") {
            return Some("dark");
        }
        if lower.contains(":light") || lower.contains("-light") {
            return Some("light");
        }
    }
    // 1. FreeDesktop XDG Desktop Portal (KDE Plasma 6+, GNOME 42+, COSMIC, Hyprland, Sway, LXQt, Cinnamon).
    if let Ok(out) = std::process::Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.freedesktop.portal.Desktop",
            "--object-path",
            "/org/freedesktop/portal/desktop",
            "--method",
            "org.freedesktop.portal.Settings.Read",
            "org.freedesktop.appearance",
            "color-scheme",
        ])
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if text.contains("uint32 1") {
                return Some("dark");
            }
            if text.contains("uint32 2") {
                return Some("light");
            }
        }
    }
    // 2. GNOME / Budgie / KDE-bridged gsettings color-scheme.
    if let Ok(out) = std::process::Command::new("gsettings")
        .args(["get", "org.gnome.desktop.interface", "color-scheme"])
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if text.contains("prefer-dark") {
                return Some("dark");
            }
            if text.contains("prefer-light") {
                return Some("light");
            }
        }
    }
    // 3. KDE Plasma kdeglobals window background luminance (Plasma 5 & 6).
    if let Some((r, g, b)) = kde_rgb("Colors:Window", "BackgroundNormal") {
        let luma = (0.299 * r as f64) + (0.587 * g as f64) + (0.114 * b as f64);
        return Some(if luma < 128.0 { "dark" } else { "light" });
    }
    // 4. XFCE xsettings theme name.
    if let Ok(out) = std::process::Command::new("xfconf-query")
        .args(["-c", "xsettings", "-p", "/Net/ThemeName"])
        .output()
    {
        if out.status.success() {
            let lower = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if !lower.trim().is_empty() {
                return Some(if lower.contains("dark") { "dark" } else { "light" });
            }
        }
    }
    // 5. Cinnamon / MATE / GNOME legacy gtk-theme gsettings.
    for schema in [
        "org.cinnamon.desktop.interface",
        "org.mate.interface",
        "org.gnome.desktop.interface",
    ] {
        if let Ok(out) = std::process::Command::new("gsettings")
            .args(["get", schema, "gtk-theme"])
            .output()
        {
            if out.status.success() {
                let lower = String::from_utf8_lossy(&out.stdout).to_lowercase();
                if lower.contains("dark") {
                    return Some("dark");
                }
            }
        }
    }
    // 6. GTK 3/4 settings.ini (minimal WMs: i3, bspwm, dwm, awesome, openbox, LXDE).
    gtk_ini_theme()
}

/// System background/foreground anchor colors + native OS color mode
/// (`theme`: "dark" | "light"), used by the frontend to derive the
/// palette and honor the OS dark/light mode reliably across platforms
/// (including Linux KDE/GNOME where GTK theme names lack a "-dark" suffix).
#[derive(serde::Serialize)]
pub struct SystemColors {
    pub background: String,
    pub foreground: String,
    pub theme: Option<String>,
}

#[tauri::command]
pub async fn system_colors(light: bool) -> Option<SystemColors> {
    let _ = light;
    #[cfg(target_os = "windows")]
    {
        use windows::UI::ViewManagement::{UIColorType, UISettings};
        if let Ok(settings) = UISettings::new() {
            if let (Ok(bg), Ok(fg)) = (
                settings.GetColorValue(UIColorType::Background),
                settings.GetColorValue(UIColorType::Foreground),
            ) {
                let luma = (0.299 * bg.R as f64) + (0.587 * bg.G as f64) + (0.114 * bg.B as f64);
                let theme = Some(if luma < 128.0 { "dark" } else { "light" }.to_string());
                return Some(SystemColors {
                    background: format!("#{:02X}{:02X}{:02X}", bg.R, bg.G, bg.B),
                    foreground: format!("#{:02X}{:02X}{:02X}", fg.R, fg.G, fg.B),
                    theme,
                });
            }
        }
        None
    }
    #[cfg(target_os = "linux")]
    {
        let detected = linux_system_theme();
        let is_dark = match detected {
            Some("dark") => true,
            Some("light") => false,
            _ => !light,
        };
        // Prefer exact KDE window palette when its brightness matches the active mode.
        if let (Some((br, bg, bb)), Some((fr, fg, fb))) = (
            kde_rgb("Colors:Window", "BackgroundNormal"),
            kde_rgb("Colors:Window", "ForegroundNormal"),
        ) {
            let luma = (0.299 * br as f64) + (0.587 * bg as f64) + (0.114 * bb as f64);
            if (luma < 128.0) == is_dark {
                return Some(SystemColors {
                    background: format!("#{br:02X}{bg:02X}{bb:02X}"),
                    foreground: format!("#{fr:02X}{fg:02X}{fb:02X}"),
                    theme: detected.map(str::to_string),
                });
            }
        }
        // Fallback Linux system anchors when portal/gsettings reported a theme
        // (avoids WebKitGTK painting white Canvas when GTK theme lacks "-dark").
        let theme = detected?.to_string();
        let (background, foreground) = if is_dark {
            ("#242424".to_string(), "#FFFFFF".to_string())
        } else {
            ("#FAFAFA".to_string(), "#1E1E1E".to_string())
        };
        Some(SystemColors {
            background,
            foreground,
            theme: Some(theme),
        })
    }
    #[cfg(target_os = "macos")]
    {
        let dark = std::process::Command::new("defaults")
            .args(["read", "-g", "AppleInterfaceStyle"])
            .output()
            .ok()
            .is_some_and(|o| {
                o.status.success()
                    && String::from_utf8_lossy(&o.stdout)
                        .trim()
                        .eq_ignore_ascii_case("dark")
            });
        Some(SystemColors {
            background: String::new(),
            foreground: String::new(),
            theme: Some(if dark { "dark" } else { "light" }.to_string()),
        })
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        None
    }
}
