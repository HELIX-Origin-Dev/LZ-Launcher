//! Main window construction: loads the target site directly as the
//! webview's external URL (the proven no-frontend runtime path — the
//! Svelte shell is build-time fallback only), with navigation and
//! new-window (popup) routing via `navigation::NavRules`.

#[cfg(desktop)]
use std::sync::atomic::{AtomicI64, Ordering};
#[cfg(desktop)]
use std::sync::Arc;

use tauri::{
    webview::{DownloadEvent, NewWindowResponse, WebviewWindow, WebviewWindowBuilder},
    AppHandle, Manager, Url, WebviewUrl,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[cfg(desktop)]
fn parse_counter(title: &str) -> Option<i64> {
    let mut digits = String::new();
    for ch in title.chars() {
        if ch.is_ascii_digit() {
            digits.push(ch);
        } else if !digits.is_empty() {
            break;
        }
    }
    digits.parse().ok()
}

use crate::generated_inject;
use crate::navigation::{NavRules, Route};
use crate::options::Options;
use crate::platform;

fn parse_color(value: &str) -> Option<tauri::window::Color> {
    let hex = value.trim().strip_prefix('#')?;
    if hex.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
    Some(tauri::window::Color(r, g, b, 255))
}

fn build_init_script(options: &Options) -> String {
    let mut script = String::from(generated_inject::INJECT_SCRIPT);
    if let Some(zoom) = options.zoom {
        script.push_str(&format!(
            "window.__taurifierZoom={zoom};document.addEventListener('DOMContentLoaded',function(){{document.documentElement.style.zoom=window.__taurifierZoom;}});document.addEventListener('keydown',function(e){{if(!e.ctrlKey&&!e.metaKey)return;var z=window.__taurifierZoom||1;if(e.key==='='||e.key==='+')z=Math.min(5,z+0.1);else if(e.key==='-')z=Math.max(0.1,z-0.1);else if(e.key==='0')z=1;else return;window.__taurifierZoom=Math.round(z*100)/100;document.documentElement.style.zoom=window.__taurifierZoom;}});"
        ));
    }
    if options.disable_context_menu {
        script.push_str(
            "document.addEventListener('contextmenu',function(e){e.preventDefault();},true);",
        );
    }
    script
}

fn browser_args(options: &Options) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    if options.disable_gpu {
        args.push("--disable-gpu".to_string());
    }
    if options.ignore_certificate || options.insecure {
        args.push("--ignore-certificate-errors".to_string());
    }
    if options.enable_es3_apis {
        args.push("--enable-es3-apis".to_string());
    }
    if options.ignore_gpu_blacklist {
        args.push("--ignore-gpu-blocklist".to_string());
    }
    if let Some(proxy) = &options.proxy {
        if !proxy.is_empty() {
            args.push(format!("--proxy-server={proxy}"));
        }
    } else if let Some(proxy_rules) = &options.proxy_rules {
        if !proxy_rules.is_empty() {
            args.push(format!("--proxy-server={proxy_rules}"));
        }
    }
    if let Some(lang) = &options.lang {
        if !lang.is_empty() {
            args.push(format!("--lang={lang}"));
        }
    }
    if let Some(size) = options.disk_cache_size {
        args.push(format!("--disk-cache-size={size}"));
    }
    args
}

pub fn create_main_window<R: tauri::Runtime>(
    app: &AppHandle<R>,
    options: &Options,
) -> tauri::Result<WebviewWindow<R>> {
    let target_url: Url = options
        .target_url
        .parse()
        .unwrap_or_else(|_| "https://example.com".parse().unwrap());
    let app_name = options.app_name();
    let start_in_tray = options.tray == "start-in-tray";
    let rules = NavRules::from_options(options, &target_url);

    let nav_handle = app.clone();
    let nav_rules = rules.clone();
    let new_window_handle = app.clone();
    let new_window_rules = rules.clone();

    // LZ Launcher template customization: the main window loads the
    // template's own local UI (frontendDist index.html), not the site.
    // Site access happens via the template commands (fetch/parse) and
    // visible child webview windows. The LZ shell draws its own
    // titlebar + caption controls, so the native frame is always off.
    let is_local_ui = |url: &Url| -> bool {
        url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
    };
    let mut builder = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::App("index.html".into()),
    )
    .title(&app_name)
    .inner_size(
        f64::from(options.width.unwrap_or(1280)),
        f64::from(options.height.unwrap_or(800)),
    )
    .visible(!start_in_tray)
    .initialization_script(build_init_script(options))
    .on_navigation(move |url: &Url| {
        if is_local_ui(url) {
            return true;
        }
        match nav_rules.route(url) {
        Route::InApp => true,
        Route::External => {
            let _ = nav_handle
                .opener()
                .open_url(url.as_str(), None::<String>);
            false
        }
        Route::Blocked => false,
        }
    })
    .on_new_window(move |url: Url, _features| {
        match new_window_rules.route(&url) {
            Route::InApp => {
                // LZ template customization: the main window is the
                // local UI shell and must never navigate away to a
                // popup target — open popups in a visible child
                // webview window instead (no IPC capabilities there).
                use std::sync::atomic::{AtomicU64, Ordering};
                static POPUP_COUNTER: AtomicU64 = AtomicU64::new(0);
                let n = POPUP_COUNTER.fetch_add(1, Ordering::SeqCst) + 1;
                let label = format!("web-popup-{n}");
                let _ = WebviewWindowBuilder::new(
                    &new_window_handle,
                    &label,
                    WebviewUrl::External(url),
                )
                .title("LewdZone")
                .inner_size(1100.0, 800.0)
                .build();
            }
            Route::External => {
                let _ = new_window_handle
                    .opener()
                    .open_url(url.as_str(), None::<String>);
            }
            Route::Blocked => {}
        }
        NewWindowResponse::Deny
    });

    if let (Some(min_w), Some(min_h)) = (options.min_width, options.min_height) {
        builder = builder.min_inner_size(f64::from(min_w), f64::from(min_h));
    }
    if let (Some(max_w), Some(max_h)) = (options.max_width, options.max_height) {
        builder = builder.max_inner_size(f64::from(max_w), f64::from(max_h));
    }
    if let (Some(x), Some(y)) = (options.x, options.y) {
        builder = builder.position(f64::from(x), f64::from(y));
    }
    if let Some(color) = options.background_color.as_deref().and_then(parse_color) {
        builder = builder.background_color(color);
    }
    let theme = match options.theme.as_deref() {
        Some("dark") => Some(tauri::Theme::Dark),
        Some("light") => Some(tauri::Theme::Light),
        _ => None,
    };
    if theme.is_some() {
        builder = builder.theme(theme);
    }
    builder = platform::apply_title_bar_style(builder, options.title_bar_style.as_deref());

    #[allow(unused_mut)]
    let mut args = browser_args(options);
    // Browser extensions (--browser-extensions): Windows/WebView2
    // best-effort via the Chromium --load-extension flag against the
    // bundled resources; other platforms have no equivalent surface.
    if let Some(names) = &options.browser_extensions {
        if !names.is_empty() {
            #[cfg(target_os = "windows")]
            {
                if let Ok(resource_dir) = app.path().resource_dir() {
                    let dirs: Vec<String> = names
                        .iter()
                        .filter_map(|name| {
                            let p = resource_dir.join("extensions").join(name);
                            p.exists().then(|| p.to_string_lossy().into_owned())
                        })
                        .collect();
                    if !dirs.is_empty() {
                        args.push(format!("--load-extension={}", dirs.join(",")));
                    }
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                eprintln!(
                    "taurifier: --browser-extensions is Windows/WebView2 best-effort only; ignored on this platform"
                );
            }
        }
    }
    if !args.is_empty() {
        builder = platform::apply_browser_args(builder, &args.join(" "));
    }

    // Downloads (--file-download-options): disabled downloads are
    // cancelled; enabled ones keep the platform default destination,
    // or prompt with a save dialog when saveAs is set.
    let downloads_enabled = options.downloads_enabled();
    let save_as = options.save_as();
    builder = builder.on_download(move |webview, event| match event {
        DownloadEvent::Requested { url, destination } => {
            if !downloads_enabled {
                return false;
            }
            if save_as {
                let file_name = destination
                    .file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .or_else(|| {
                        url.path_segments()
                            .and_then(|mut s| s.next_back())
                            .map(|s| s.to_string())
                    })
                    .unwrap_or_else(|| "download".to_string());
                let picked = webview
                    .app_handle()
                    .dialog()
                    .file()
                    .set_title("Save download")
                    .set_file_name(file_name)
                    .blocking_save_file();
                match picked.and_then(|p| p.into_path().ok()) {
                    Some(p) => {
                        *destination = p;
                        true
                    }
                    None => false,
                }
            } else {
                true
            }
        }
        DownloadEvent::Finished { url, path, success } => {
            eprintln!("taurifier: download {url} -> {path:?} success={success}");
            true
        }
        _ => true,
    });

    // Counter badge (--counter / --bounce): dock badge from the first
    // number in the document title; bounce the dock icon when it grows.
    // Desktop-only (dock badges have no mobile surface).
    #[cfg(desktop)]
    if options.counter {
        let last_count = Arc::new(AtomicI64::new(-1));
        let bounce = options.bounce;
        builder = builder.on_document_title_changed(move |webview, title| {
            let handle = webview.app_handle().clone();
            if let Some(n) = parse_counter(&title) {
                let prev = last_count.load(Ordering::SeqCst);
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.set_badge_count(Some(n));
                    if bounce && n > prev {
                        let _ = window.request_user_attention(Some(
                            tauri::UserAttentionType::Informational,
                        ));
                    }
                }
                last_count.store(n, Ordering::SeqCst);
            } else if let Some(window) = handle.get_webview_window("main") {
                let _ = window.set_badge_count(None);
            }
        });
    }

    // Maximized/fullscreen/always-on-top/decorations are desktop-only
    // (no such builder methods on mobile).
    #[cfg(desktop)]
    {
        builder = builder
            .maximized(options.maximize)
            .fullscreen(options.full_screen)
            .always_on_top(options.always_on_top)
            .decorations(false);
    }

    let window = builder.build()?;

    if options.clear_cache {
        let _ = window.clear_all_browsing_data();
    }

    Ok(window)
}
