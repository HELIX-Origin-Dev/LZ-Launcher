//! Optional in-window menu bar (reload / fullscreen / devtools /
//! quit) and its global menu-event handling.

use tauri::menu::{MenuBuilder, MenuEvent};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::options::Options;

/// Flattened bookmarks (`--bookmarks-menu`): menu item id → URL.
/// Managed as app state by `lib.rs` before the menu is attached.
pub struct BookmarkUrls(pub std::collections::HashMap<String, String>);

/// Flatten the bookmarks JSON tree to (label, url) leaf entries.
pub fn flatten_bookmarks(value: &serde_json::Value) -> Vec<(String, String)> {
    fn walk(items: &[serde_json::Value], prefix: &str, out: &mut Vec<(String, String)>) {
        for item in items {
            let label = item
                .get("label")
                .or_else(|| item.get("title"))
                .and_then(|v| v.as_str())
                .unwrap_or("Bookmark")
                .to_string();
            let label = if prefix.is_empty() {
                label
            } else {
                format!("{prefix} / {label}")
            };
            if let Some(children) = item.get("children").and_then(|v| v.as_array()) {
                walk(children, &label, out);
                continue;
            }
            if let Some(url) = item
                .get("url")
                .or_else(|| item.get("href"))
                .and_then(|v| v.as_str())
            {
                out.push((label, url.to_string()));
            }
        }
    }
    let mut out = Vec::new();
    if let Some(items) = value.as_array() {
        walk(items, "", &mut out);
    }
    out
}

pub fn attach_menu<R: tauri::Runtime>(
    app: &tauri::App<R>,
    window: &WebviewWindow<R>,
    options: &Options,
) -> tauri::Result<()> {
    let bookmarks: Vec<(String, String)> = options
        .bookmarks_menu
        .as_ref()
        .map(|v| flatten_bookmarks(v))
        .unwrap_or_default();
    if !options.show_menu_bar && bookmarks.is_empty() {
        return Ok(());
    }
    let mut menu_builder = MenuBuilder::new(app)
        .text("taurifier-reload", "Reload")
        .text("taurifier-fullscreen", "Toggle Full Screen");
    if !options.disable_dev_tools {
        menu_builder = menu_builder.text("taurifier-devtools", "Toggle DevTools");
    }
    for (i, (label, _url)) in bookmarks.iter().enumerate() {
        menu_builder = menu_builder.text(format!("taurifier-bookmark-{i}"), label);
    }
    let menu = menu_builder
        .separator()
        .text("taurifier-quit", "Quit")
        .build()?;
    window.set_menu(menu)?;
    Ok(())
}

pub fn handle_menu_event<R: tauri::Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    match event.id().as_ref() {
        "taurifier-reload" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.eval("window.location.reload()");
            }
        }
        "taurifier-fullscreen" => {
            if let Some(window) = app.get_webview_window("main") {
                let next = !window.is_fullscreen().unwrap_or(false);
                let _ = window.set_fullscreen(next);
            }
        }
        "taurifier-devtools" => {
            if let Some(window) = app.get_webview_window("main") {
                window.open_devtools();
            }
        }
        "taurifier-quit" => app.exit(0),
        id if id.starts_with("taurifier-bookmark-") => {
            use tauri::Manager;
            if let Some(state) = app.try_state::<BookmarkUrls>() {
                if let Some(url) = state.0.get(id) {
                    if let Some(window) = app.get_webview_window("main") {
                        if let Ok(parsed) = url.parse::<tauri::Url>() {
                            let _ = window.navigate(parsed);
                        }
                    }
                }
            }
        }
        _ => {}
    }
}
