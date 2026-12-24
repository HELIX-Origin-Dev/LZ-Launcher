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
        let out = std::process::Command::new("gsettings")
            .args(["get", "org.gnome.desktop.interface", "accent-color"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let name = text.trim().trim_matches('\'');
        // Exact libadwaita AccentColor hexes (libadwaita-rs docs).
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

/// System background/foreground anchor colors for the caller's theme,
/// used by the bridge to derive the whole palette from the platform
/// (surfaces/text/borders are mixes of these two). Windows: WinRT
/// `UISettings` Background/Foreground (theme-aware, documented API).
/// Other platforms: `None` — their native webviews resolve the CSS
/// `Canvas`/`CanvasText` system keywords to the same anchors.
#[derive(serde::Serialize)]
pub struct SystemColors {
    pub background: String,
    pub foreground: String,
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
                return Some(SystemColors {
                    background: format!("#{:02X}{:02X}{:02X}", bg.R, bg.G, bg.B),
                    foreground: format!("#{:02X}{:02X}{:02X}", fg.R, fg.G, fg.B),
                });
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}
