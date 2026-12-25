//! Taurifier Tauri template runtime.
//!
//! The builder generates `taurifier-options.json` (all ported CLI
//! options for this app) and `generated_inject.rs` (concatenated
//! --inject scripts) next to this file, then builds this template
//! with Tauri. The window loads the target site directly in the
//! system webview (WebView2 on Windows, WKWebView on macOS,
//! WebKitGTK on Linux); remote content gets no Tauri IPC
//! capabilities (see capabilities/default.json).
//!
//! Module layout (org template standard): shared logic lives in
//! `options` / `navigation` / `window` / `tray` / `menu`; anything
//! OS-specific lives in the cfg-gated `platform` modules.

mod adblock;
// LZ Launcher template customization: site-data commands (fetch/parse
// transport, streaming downloads, visible sign-in/web windows) layered
// on the Taurifier runtime below — Taurifier methods (options,
// injects, adblock, store) are used unchanged.
mod commands;
mod generated_inject;
mod holiday;
// Menu/tray are desktop-only Tauri surfaces (cfg(desktop) in tauri);
// mobile targets must not compile them.
#[cfg(desktop)]
mod menu;
mod navigation;
mod options;
mod platform;
mod store;
#[cfg(desktop)]
mod tray;
mod window;

use tauri::{Manager, WindowEvent};
#[cfg(desktop)]
use tauri::AppHandle;

/// Apply `--process-envs` and portable-mode data-dir redirection
/// before the Tauri builder resolves any paths.
fn apply_startup_env(options: &options::Options) {
    if options.portable {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let data_dir = dir.join("data");
                let _ = std::fs::create_dir_all(&data_dir);
                let s = data_dir.to_string_lossy().to_string();
                std::env::set_var("APPDATA", &s);
                std::env::set_var("XDG_DATA_HOME", &s);
            }
        }
    }
    let envs: Option<serde_json::Map<String, serde_json::Value>> =
        match &options.process_envs {
            Some(serde_json::Value::Object(map)) => Some(map.clone()),
            Some(serde_json::Value::String(text)) => serde_json::from_str(text).ok(),
            _ => None,
        };
    if let Some(map) = envs {
        for (key, value) in map {
            let text = match &value {
                serde_json::Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            std::env::set_var(key, text);
        }
    }
}

/// Best-effort crash reporting: panic hook logs the payload and, for
/// plain-http endpoints, POSTs it. HTTPS endpoints cannot be reached
/// with a std-only hook and are logged instead (documented limit).
fn install_crash_hook(endpoint: Option<String>) {
    let Some(endpoint) = endpoint.filter(|u| !u.is_empty()) else {
        return;
    };
    std::panic::set_hook(Box::new(move |info| {
        let payload = format!(
            "{{\"panic\":{:?}}}",
            info.to_string().replace('\\', "\\\\").replace('"', "'")
        );
        eprintln!("taurifier crash: {payload}");
        let Some(rest) = endpoint.strip_prefix("http://") else {
            eprintln!("taurifier crash: crash-reporter endpoint must be http:// for panic POST, got {endpoint}");
            return;
        };
        let (host_port, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, "/"),
        };
        let host_port = if host_port.contains(':') {
            host_port.to_string()
        } else {
            format!("{host_port}:80")
        };
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: {host_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            payload.len(),
            payload
        );
        if let Ok(mut stream) = std::net::TcpStream::connect(&host_port) {
            use std::io::Write;
            let _ = stream.write_all(request.as_bytes());
        }
    }));
}

/// Convert a Taurifier shortcut key string ("ctrl+shift+enter") to a
/// Tauri accelerator ("Ctrl+Shift+Enter").
#[cfg_attr(not(desktop), allow(dead_code))]
fn to_accelerator(key: &str) -> String {
    key.split('+')
        .map(|part| {
            let p = part.trim().to_lowercase();
            match p.as_str() {
                "ctrl" | "control" => "Ctrl".to_string(),
                "shift" => "Shift".to_string(),
                "alt" | "option" => "Alt".to_string(),
                "cmd" | "command" | "meta" | "super" | "win" => "CmdOrCtrl".to_string(),
                "enter" | "return" => "Enter".to_string(),
                "esc" | "escape" => "Escape".to_string(),
                "space" => "Space".to_string(),
                _ => {
                    if p.len() == 1 {
                        p.to_uppercase()
                    } else {
                        p
                    }
                }
            }
        })
        .collect::<Vec<_>>()
        .join("+")
}

#[allow(dead_code)]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Linux holiday-icon service mode: apply and exit before any
    // GTK/window initialization (invoked by the systemd user timer).
    #[cfg(target_os = "linux")]
    if holiday::handle_holiday_cli() {
        return;
    }
    let options = options::load();
    platform::prepare_platform_identity(&options.app_name());
    apply_startup_env(&options);
    install_crash_hook(options.crash_reporter.clone());

    let tray_enabled = options.tray != "false" && !options.tray.is_empty();
    let fast_quit = options.fast_quit;

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    if options.single_instance {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }

    // Global shortcuts (--global-shortcuts JSON): accelerator -> JS dispatch.
    // Desktop-only (handler + registration are cfg(desktop) below).
    #[cfg(desktop)]
    let shortcut_entries: Vec<(String, String)> = options
        .global_shortcuts
        .as_ref()
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|entry| {
                    let key = entry.get("key")?.as_str()?;
                    let accel = to_accelerator(key);
                    let events = entry
                        .get("inputEvents")
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let mut parts: Vec<String> = Vec::new();
                    for ev in &events {
                        let ty = ev.get("type").and_then(|v| v.as_str()).unwrap_or("keyDown");
                        let js_type = match ty {
                            "keyUp" => "keyup",
                            "char" => "keypress",
                            _ => "keydown",
                        };
                        let key_code = ev
                            .get("keyCode")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let mods = ev.get("modifiers");
                        let flag = |name: &str| -> bool {
                            mods.and_then(|m| m.get(name)).and_then(|v| v.as_bool()).unwrap_or(false)
                        };
                        parts.push(format!(
                            "window.dispatchEvent(new KeyboardEvent('{js_type}',{{key:'{key}',ctrlKey:{},shiftKey:{},altKey:{},metaKey:{},bubbles:true}}))",
                            flag("control"),
                            flag("shift"),
                            flag("alt"),
                            flag("meta") || flag("command"),
                            key = key_code.replace('\'', "\\'"),
                        ));
                    }
                    Some((accel, parts.join(";")))
                })
                .collect()
        })
        .unwrap_or_default();

    // LZ template customization: the global-shortcut plugin is always
    // initialized (the frontend registers its boss key at runtime);
    // --global-shortcuts entries still dispatch through the handler.
    // Desktop-only plugin surface.
    #[cfg(desktop)]
    {
        let handlers = shortcut_entries.clone();
        builder = builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app: &AppHandle, shortcut: &tauri_plugin_global_shortcut::Shortcut, event: tauri_plugin_global_shortcut::ShortcutEvent| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let pressed = shortcut.to_string().to_lowercase();
                        for (accel, js) in &handlers {
                            if accel.to_lowercase() == pressed || pressed.contains(&accel.to_lowercase().replace("cmdorctrl", "ctrl")) {
                                if let Some(window) = app.get_webview_window("main") {
                                    let _ = window.eval(js);
                                }
                                break;
                            }
                        }
                    }
                })
                .build(),
        );
    }

    // Beneficial plugins are included out of the box (local frontend
    // capabilities only; remote wrapped-site content gets none — see
    // capabilities/default.json, stamped by the builder per args).
    builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    // Desktop-only plugins (unavailable on mobile targets).
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_window_state::Builder::default().build())
            .plugin(tauri_plugin_autostart::Builder::new().build());
    }

    let has_protocol = options
        .protocol
        .as_ref()
        .is_some_and(|schemes| !schemes.is_empty());
    if has_protocol {
        builder = builder.plugin(tauri_plugin_deep_link::init());
    }
    if options.updater.is_some() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    // Discord Rich Presence is a plain rust client on its own
    // background thread (see setup), not a Tauri plugin.

    #[cfg(desktop)]
    {
        builder = builder.on_menu_event(menu::handle_menu_event);
    }

    builder
        // SQLite storage is included by default: the generated app's
        // local frontend uses it for cache + secure auth storage
        // (sqlite:secure.db in the app data dir). Remote wrapped-site
        // content gets no SQL capability (see capabilities/default.json).
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(move |window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if tray_enabled && !fast_quit {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            store::cache_get,
            store::cache_put,
            store::cache_delete,
            store::secure_get,
            store::secure_set,
            store::secure_delete,
            store::system_accent,
            store::system_colors,
            // LZ template data-layer commands (see commands.rs).
            commands::http_request,
            commands::open_web_window,
            commands::download_file,
            commands::open_login_window,
            commands::login_window_url,
            commands::harvest_cookies,
            commands::close_window,
            commands::download_cancel,
            commands::download_dir,
            commands::steam_userdata_dirs,
            commands::extract_zip,
            commands::launch_executable,
            commands::kill_pid,
            commands::process_alive,
            commands::vault_device_key,
            commands::fs_allow_dir,
            commands::relaunch_app,
            commands::install_layout,
            commands::android_is_installed,
            commands::android_launch_package,
            commands::android_uninstall_package,
            commands::android_install_apk,
            commands::android_active_launcher,
            commands::android_hidden_apps_menu,
        ])
        .setup(move |app| {
            // SQLite persistence on a background worker thread (see
            // store.rs): cache + secure storage, never on the UI thread.
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let worker = store::CacheWorker::spawn(data_dir.join("taurifier-store.db"))
                .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            app.manage(worker);
            // Adblock engine (--adguard): bundled base lists +
            // builder-stamped supplemental rules, compiled on a
            // background thread (see adblock.rs). Site-agnostic:
            // supplement texts come from generated options only.
            if options.adguard_enabled {
                let supplement = options.adguard_supplement.clone().unwrap_or_default();
                adblock::init_async(data_dir.clone(), supplement);
            }
            #[cfg(desktop)]
            if let Some(bookmarks) = &options.bookmarks_menu {
                let flat = menu::flatten_bookmarks(bookmarks);
                let map: std::collections::HashMap<String, String> = flat
                    .iter()
                    .enumerate()
                    .map(|(i, (_label, url))| (format!("taurifier-bookmark-{i}"), url.clone()))
                    .collect();
                app.manage(menu::BookmarkUrls(map));
            }
            let _window = window::create_main_window(app.handle(), &options)?;
            #[cfg(desktop)]
            menu::attach_menu(app, &_window, &options)?;
            #[cfg(desktop)]
            if tray_enabled {
                tray::create_tray(app, &options.app_name())?;
            }
            // Holiday icon variants: swap window/tray/shortcut
            // icons and the system launcher/dock icon when today
            // is in a variant window (see holiday.rs).
            #[cfg(desktop)]
            holiday::apply(app.handle(), &options.app_name());
            #[cfg(mobile)]
            holiday::apply_mobile();
            #[cfg(desktop)]
            if !shortcut_entries.is_empty() {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                for (accel, _js) in &shortcut_entries {
                    if let Err(e) = app.global_shortcut().register(accel.as_str()) {
                        eprintln!("taurifier: failed to register global shortcut {accel}: {e}");
                    }
                }
            }
            #[cfg(desktop)]
            if options.autostart {
                use tauri_plugin_autostart::ManagerExt;
                if let Err(e) = app.autolaunch().enable() {
                    eprintln!("taurifier: autostart enable failed: {e}");
                }
            }
            if has_protocol {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    if let Some(url) = event.urls().first() {
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.navigate(url.clone());
                        }
                    }
                });
            }
            if options.updater.is_some() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    use tauri_plugin_updater::UpdaterExt;
                    match handle.updater() {
                        Ok(updater) => match updater.check().await {
                            Ok(Some(update)) => {
                                eprintln!("taurifier: update available: {:?}", update.version);
                                let _ = update
                                    .download_and_install(|_, _| {}, || {})
                                    .await;
                            }
                            Ok(None) => {}
                            Err(e) => eprintln!("taurifier: update check failed: {e}"),
                        },
                        Err(e) => eprintln!("taurifier: updater unavailable: {e}"),
                    }
                });
            }
            if let Some(client_id) = &options.discord_rpc {
                if !client_id.is_empty() {
                    let client_id = client_id.clone();
                    let state_text = options.app_name();
                    let details = options.target_url.clone();
                    std::thread::Builder::new()
                        .name("taurifier-discord-rpc".to_string())
                        .spawn(move || {
                            let Ok(id) = client_id.parse::<u64>() else {
                                eprintln!("taurifier: discord rpc client id must be numeric: {client_id}");
                                return;
                            };
                            let mut client = discord_rpc_client::Client::new(id);
                            client.start();
                            if let Err(e) = client.set_activity(move |activity| {
                                activity.state(state_text).details(details)
                            }) {
                                eprintln!("taurifier: discord rpc set_activity failed: {e}");
                                return;
                            }
                            loop {
                                std::thread::park();
                            }
                        })
                        .ok();
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
