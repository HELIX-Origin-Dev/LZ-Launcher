//! LewdZone template commands: the local UI's data layer.
//!
//! The main window loads the template's own frontend; all site data
//! flows through these commands (legitimate HTTP fetch/parse — the
//! site is never driven through a hidden browser). Child webview
//! windows (login, external links) are visible native windows with
//! no IPC capabilities.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
    /// false = do not follow redirects (caller reads Location).
    pub follow_redirects: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpReply {
    pub status: u16,
    pub url: String,
    pub headers: HashMap<String, String>,
    pub text: String,
}

/// Flatten an error's source chain into one display string so UI
/// failures keep their root cause (reqwest displays only the top
/// "error decoding response body" otherwise).
fn err_chain(e: &(dyn std::error::Error + 'static)) -> String {
    let mut out = e.to_string();
    let mut cur = std::error::Error::source(e);
    while let Some(src) = cur {
        out.push_str(": ");
        out.push_str(&src.to_string());
        cur = std::error::Error::source(src);
    }
    out
}

fn client() -> Result<reqwest::Client, String> {
    // One shared client with a cookie jar: session cookies set by
    // auth endpoints persist across requests (NextAuth flows).
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let built = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::limited(10))
        .cookie_store(true)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built.clone());
    Ok(built)
}

/// Download client: NO total request timeout (the 60s cap on the
/// page-fetch client kills long/throttled file transfers mid-body,
/// surfacing as "error decoding response body: ... operation timed
/// out"). Only the connect phase is bounded.
fn download_client() -> Result<reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let built = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .cookie_store(true)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built.clone());
    Ok(built)
}

fn client_no_redirect() -> Result<reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let built = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .cookie_store(true)
        .build()
        .map_err(|e| e.to_string())?;
    let _ = CLIENT.set(built.clone());
    Ok(built)
}

/// Fetch a URL (text response) for the local UI's parser layer.
#[tauri::command]
pub async fn http_request(request: HttpRequest) -> Result<HttpReply, String> {
    let method = request
        .method
        .as_deref()
        .unwrap_or("GET")
        .parse::<reqwest::Method>()
        .map_err(|e| e.to_string())?;
    let http_client = if request.follow_redirects == Some(false) {
        client_no_redirect()?
    } else {
        client()?
    };
    let mut builder = http_client.request(method, &request.url);
    if let Some(headers) = &request.headers {
        for (k, v) in headers {
            builder = builder.header(k, v);
        }
    }
    if let Some(body) = &request.body {
        builder = builder.body(body.clone());
    }
    let response = builder.send().await.map_err(|e| err_chain(&e))?;
    let status = response.status().as_u16();
    let url = response.url().to_string();
    let mut headers: HashMap<String, String> = HashMap::new();
    for (k, v) in response.headers() {
        let key = k.to_string();
        let value = String::from_utf8_lossy(v.as_bytes()).to_string();
        if key.eq_ignore_ascii_case("set-cookie") {
            // Join duplicate Set-Cookie headers (HashMap would keep
            // only the last); bridge cookie parsing splits on ', '.
            match headers.get_mut(&key) {
                Some(existing) => {
                    existing.push_str(", ");
                    existing.push_str(&value);
                }
                None => {
                    headers.insert(key, value);
                }
            }
        } else {
            headers.insert(key, value);
        }
    }
    let text = response.text().await.map_err(|e| err_chain(&e))?;
    Ok(HttpReply {
        status,
        url,
        headers,
        text,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CookieOut {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
}

/// Popup targets from child windows (e.g. OAuth provider popups)
/// open as additional in-app child windows — never the system
/// browser, never a bare Deny that would break sign-in flows.
fn spawn_popup_child(app: &AppHandle, url: Url) {
    static POPUP_COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = POPUP_COUNTER.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("web-popup-{n}");
    let handler_app = app.clone();
    // Fully asynchronous: the navigation callback returns instantly
    // (never builds a window synchronously on the UI thread — that
    // deadlocked it: frozen white window, dead close button).
    // A background thread hands creation to the main-thread queue.
    std::thread::spawn(move || {
        let nested_app = handler_app.clone();
        let builder_app = handler_app.clone();
        let _ = handler_app.run_on_main_thread(move || {
            let _ = WebviewWindowBuilder::new(&builder_app, &label, WebviewUrl::External(url))
                .title("LewdZone")
                .inner_size(1100.0, 800.0)
                .on_new_window(move |url, _features| {
                    spawn_popup_child(&nested_app, url);
                    NewWindowResponse::Deny
                })
                .build();
        });
    });
}

/// Open the interactive sign-in window (visible native webview).
/// Reuses a single "login" window; focuses it if already open.
#[tauri::command]
pub fn open_login_window(app: AppHandle, url: String) -> Result<String, String> {
    if let Some(existing) = app.get_webview_window("login") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok("login".to_string());
    }
    let parsed: Url = Url::parse(&url).map_err(|e| e.to_string())?;
    let popup_app = app.clone();
    WebviewWindowBuilder::new(&app, "login", WebviewUrl::External(parsed))
        .title("LewdZone sign-in")
        .inner_size(1024.0, 800.0)
        .on_new_window(move |url, _features| {
            spawn_popup_child(&popup_app, url);
            NewWindowResponse::Deny
        })
        .build()
        .map(|_| "login".to_string())
        .map_err(|e| e.to_string())
}

/// Current URL of a labeled window (login completion detection).
#[tauri::command]
pub fn login_window_url(app: AppHandle, label: String) -> Option<String> {
    app.get_webview_window(&label)
        .and_then(|w| w.url().ok())
        .map(|u| u.to_string())
}

/// Harvest cookies from a labeled webview window's profile.
/// Async command: runs on Tauri's async runtime (background), never
/// blocking the UI thread while the login poll reads cookies.
#[tauri::command]
pub async fn harvest_cookies(app: AppHandle, label: String) -> Result<Vec<CookieOut>, String> {
    let window = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("no such window: {label}"))?;
    let cookies = window.cookies().map_err(|e| e.to_string())?;
    Ok(cookies
        .into_iter()
        .map(|c| CookieOut {
            name: c.name().to_string(),
            value: c.value().to_string(),
            domain: c.domain().map(|d| d.to_string()),
            path: c.path().map(|p| p.to_string()),
        })
        .collect())
}

/// Close a labeled window (login window after successful harvest).
#[tauri::command]
pub fn close_window(app: AppHandle, label: String) -> Result<(), String> {
    match app.get_webview_window(&label) {
        Some(w) => w.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

static WEB_WINDOW_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Open a visible child webview window for a URL (login flows,
/// game pages, external links). No IPC capabilities on these windows.
#[tauri::command]
pub fn open_web_window(app: AppHandle, url: String, title: Option<String>) -> Result<String, String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let n = WEB_WINDOW_COUNTER.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("web-{n}");
    let builder_title = title.unwrap_or_else(|| "LewdZone".to_string());
    let popup_app = app.clone();
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .title(builder_title)
        .inner_size(1100.0, 800.0)
        .on_new_window(move |url, _features| {
            spawn_popup_child(&popup_app, url);
            NewWindowResponse::Deny
        })
        .build()
        .map(|_| label.clone())
        .map_err(|e| e.to_string())?;
    let _ = app.get_webview_window("main").map(|w| w.set_focus());
    Ok(label)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub id: String,
    pub received: u64,
    pub total: Option<u64>,
    pub done: bool,
    pub error: Option<String>,
}

static CANCELLED_DOWNLOADS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashSet::new()));

/// Cancel an in-flight `download_file` by id (checked per chunk).
#[tauri::command]
pub fn download_cancel(id: String) {
    if let Ok(mut set) = CANCELLED_DOWNLOADS.lock() {
        set.insert(id);
    }
}

/// Steam userdata profile directories (`<Steam>/userdata/<id>`),
/// for the "Add to Steam" library integration. Windows resolves the
/// Steam install path from the HKCU registry (via reg.exe); other
/// platforms use the standard per-user Steam locations.
#[tauri::command]
pub fn steam_userdata_dirs(app: AppHandle) -> Vec<String> {
    use tauri::Manager;
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(out) = std::process::Command::new("reg")
            .args(["query", r"HKCU\Software\Valve\Steam", "/v", "SteamPath"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if line.contains("SteamPath") && parts.len() >= 3 {
                    roots.push(std::path::PathBuf::from(parts[parts.len() - 1]).join("userdata"));
                }
            }
        }
        for var in ["PROGRAMFILES(X86)", "PROGRAMFILES"] {
            if let Ok(base) = std::env::var(var) {
                roots.push(std::path::PathBuf::from(base).join("Steam").join("userdata"));
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            roots.push(std::path::PathBuf::from(local).join("Steam").join("userdata"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = app.path().home_dir() {
            roots.push(
                home.join("Library")
                    .join("Application Support")
                    .join("Steam")
                    .join("userdata"),
            );
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(home) = app.path().home_dir() {
            roots.push(home.join(".steam").join("steam").join("userdata"));
            roots.push(home.join(".local").join("share").join("Steam").join("userdata"));
        }
    }
    let mut dirs: Vec<String> = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                dirs.push(p.to_string_lossy().to_string());
            }
        }
    }
    dirs.sort();
    dirs.dedup();
    dirs
}

/// System Downloads directory (default download destination).
#[tauri::command]
pub fn download_dir(app: AppHandle) -> Result<String, String> {
    app.path()
        .download_dir()
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_string())
}

/// Stream-download a file to disk with progress events
/// (\`download-progress\` on the app handle), mirroring the backup
/// download manager semantics: \`.part\` file + HTTP Range resume
/// (206 append / 416 restart), HTML-page rejection, size + hash
/// verification. Pause (cancel) keeps the \`.part\` for resume;
/// other failures remove it.
#[tauri::command]
pub async fn download_file(
    app: AppHandle,
    id: String,
    url: String,
    dest_path: String,
    headers: Option<HashMap<String, String>>,
    expected_sha256: Option<String>,
    expected_md5: Option<String>,
    speed_limit_kbps: Option<u64>,
    expected_size_bytes: Option<u64>,
) -> Result<(), String> {
    use sha2::Digest;
    use std::io::Read as _;
    use tokio::io::AsyncWriteExt;

    let emit = |received: u64, total: Option<u64>, done: bool, error: Option<String>| {
        let _ = app.emit(
            "download-progress",
            DownloadProgress {
                id: id.clone(),
                received,
                total,
                done,
                error: error.map(|e| e.to_string()),
            },
        );
    };

    // Security block (backup semantics): refuse classic fake-download
    // trap extensions outright, before any byte is written.
    {
        let dest_name = std::path::Path::new(&dest_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        const DANGEROUS: [&str; 9] = [".msi", ".scr", ".vbs", ".vbe", ".bat", ".cmd", ".ps1", ".iso", ".lnk"];
        if let Some(dot) = dest_name.rfind('.') {
            let ext = &dest_name[dot..];
            if DANGEROUS.contains(&ext) {
                let msg = format!(
                    "Security block: Refused unexpected file type \"{ext}\" ({dest_name}). This looks like a fake download redirect."
                );
                emit(0, None, true, Some(msg.clone()));
                return Err(msg);
            }
        }
    }

    let part_path = format!("{dest_path}.part");
    let mut resume_offset: u64 = tokio::fs::metadata(&part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let build_send = |offset: u64| -> Result<reqwest::RequestBuilder, String> {
        let mut builder = download_client()?.get(&url);
        if let Some(h) = &headers {
            for (k, v) in h {
                builder = builder.header(k, v);
            }
        }
        if offset > 0 {
            builder = builder.header(reqwest::header::RANGE, format!("bytes={offset}-"));
        }
        Ok(builder)
    };

    let mut response = match build_send(resume_offset)?.send().await {
        Ok(r) => r,
        Err(e) => {
            emit(resume_offset, None, true, Some(err_chain(&e)));
            return Err(err_chain(&e));
        }
    };
    // 416 Range Not Satisfiable: the partial is stale — restart cleanly.
    if response.status().as_u16() == 416 && resume_offset > 0 {
        resume_offset = 0;
        let _ = tokio::fs::remove_file(&part_path).await;
        response = match build_send(0)?.send().await {
            Ok(r) => r,
            Err(e) => {
                emit(0, None, true, Some(err_chain(&e)));
                return Err(err_chain(&e));
            }
        };
    }
    let status = response.status();
    if !status.is_success() {
        let msg = format!("download failed (HTTP {})", status.as_u16());
        emit(resume_offset, None, true, Some(msg.clone()));
        return Err(msg);
    }
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .map(|v| v.to_str().unwrap_or_default().to_lowercase())
        .unwrap_or_default();
    if content_type.contains("text/html") {
        let msg = "Host returned an HTML page instead of a file stream (link expired or verification required)".to_string();
        emit(resume_offset, None, true, Some(msg.clone()));
        return Err(msg);
    }
    let is_partial = status.as_u16() == 206 && resume_offset > 0;
    if !is_partial {
        resume_offset = 0;
    }
    let encoded = response
        .headers()
        .get(reqwest::header::CONTENT_ENCODING)
        .map(|v| !v.to_str().unwrap_or_default().trim().eq_ignore_ascii_case("identity"))
        .unwrap_or(false);
    let expected_total: Option<u64> = if encoded {
        None
    } else {
        response
            .content_length()
            .map(|len| if is_partial { resume_offset + len } else { len })
    };
    let total = expected_total;

    let parent = std::path::Path::new(&dest_path).parent();
    if let Some(parent) = parent {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    let want_sha = expected_sha256.is_some();
    let want_md5 = expected_md5.is_some();
    let mut sha_hasher = sha2::Sha256::new();
    let mut md5_hasher = md5::Context::new();
    if is_partial && (want_sha || want_md5) {
        // Hash the already-downloaded prefix so resume verification
        // covers the whole file.
        if let Ok(mut f) = std::fs::File::open(&part_path) {
            let mut buf = [0u8; 64 * 1024];
            loop {
                match f.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if want_sha {
                            sha_hasher.update(&buf[..n]);
                        }
                        if want_md5 {
                            md5_hasher.consume(&buf[..n]);
                        }
                    }
                    Err(_) => break,
                }
            }
        }
    }

    let mut file = match tokio::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(is_partial)
        .truncate(!is_partial)
        .open(&part_path)
        .await
    {
        Ok(f) => f,
        Err(e) => {
            emit(resume_offset, total, true, Some(e.to_string()));
            return Err(e.to_string());
        }
    };
    if let Ok(mut set) = CANCELLED_DOWNLOADS.lock() {
        set.remove(&id);
    }

    let mut received: u64 = resume_offset;
    let mut last_emit: u64 = resume_offset;
    let mut first_chunk = true;
    let stream_start = std::time::Instant::now();
    let mut stream_bytes: u64 = 0;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                let cancelled = CANCELLED_DOWNLOADS
                    .lock()
                    .map(|mut set| {
                        if set.contains(&id) {
                            set.remove(&id);
                            true
                        } else {
                            false
                        }
                    })
                    .unwrap_or(false);
                if cancelled {
                    let _ = file.flush().await;
                    emit(received, total, true, Some("cancelled".to_string()));
                    return Err("cancelled".to_string());
                }
                if first_chunk && !is_partial {
                    first_chunk = false;
                    let mut start = 0;
                    while start < chunk.len() && matches!(chunk[start], b' ' | b'\t' | b'\r' | b'\n') {
                        start += 1;
                    }
                    if chunk[start..].starts_with(b"\xef\xbb\xbf") {
                        start += 3;
                    }
                    let head: String = chunk[start..]
                        .iter()
                        .take(16)
                        .map(|b| b.to_ascii_lowercase() as char)
                        .collect();
                    if head.starts_with("<!doctype") || head.starts_with("<html") {
                        drop(file);
                        let _ = tokio::fs::remove_file(&part_path).await;
                        let msg = "Host returned an HTML page instead of a file stream (link expired or verification required)".to_string();
                        emit(received, total, true, Some(msg.clone()));
                        return Err(msg);
                    }
                }
                if want_sha {
                    sha_hasher.update(&chunk);
                }
                if want_md5 {
                    md5_hasher.consume(&chunk);
                }
                received += chunk.len() as u64;
                if let Err(e) = file.write_all(&chunk).await {
                    drop(file);
                    let _ = tokio::fs::remove_file(&part_path).await;
                    emit(received, total, true, Some(e.to_string()));
                    return Err(e.to_string());
                }
                if received - last_emit >= 256 * 1024 {
                    last_emit = received;
                    emit(received, total, false, None);
                }
                stream_bytes += chunk.len() as u64;
                if let Some(limit) = speed_limit_kbps.filter(|v| *v > 0) {
                    let target = std::time::Duration::from_secs_f64(
                        stream_bytes as f64 / (limit as f64 * 1024.0),
                    );
                    loop {
                        let elapsed = stream_start.elapsed();
                        if elapsed >= target {
                            break;
                        }
                        let cancelled = CANCELLED_DOWNLOADS
                            .lock()
                            .map(|mut set| set.remove(&id))
                            .unwrap_or(false);
                        if cancelled {
                            let _ = file.flush().await;
                            emit(received, total, true, Some("cancelled".to_string()));
                            return Err("cancelled".to_string());
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    }
                }
            }
            Ok(None) => break,
            Err(e) => {
                drop(file);
                let cancelled = CANCELLED_DOWNLOADS
                    .lock()
                    .map(|mut set| set.remove(&id))
                    .unwrap_or(false);
                if !cancelled {
                    let _ = tokio::fs::remove_file(&part_path).await;
                }
                emit(received, total, true, Some(err_chain(&e)));
                return Err(err_chain(&e));
            }
        }
    }
    if let Err(e) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&part_path).await;
        emit(received, total, true, Some(e.to_string()));
        return Err(e.to_string());
    }
    drop(file);
    drop(response);

    if let Some(expected) = expected_total {
        if received != expected {
            let msg = format!("incomplete download ({received}/{expected} bytes) — resume to continue");
            emit(received, total, true, Some(msg.clone()));
            return Err(msg);
        }
    }

    // Promote .part to the final path (backup order: rename, then verify).
    let _ = tokio::fs::remove_file(&dest_path).await;
    if let Err(e) = tokio::fs::rename(&part_path, &dest_path).await {
        emit(received, total, true, Some(e.to_string()));
        return Err(e.to_string());
    }

    // Security block (backup semantics): a tiny standalone .exe when
    // the game is listed as >50 MB is a classic ad-network trap.
    {
        let dest_name = std::path::Path::new(&dest_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if dest_name.ends_with(".exe")
            && received > 0
            && received < 10 * 1024 * 1024
            && expected_size_bytes.unwrap_or(0) > 50 * 1024 * 1024
        {
            let msg = format!(
                "Security block: Downloaded file \"{dest_name}\" is a small executable ({} KB) that does not match the expected game size.",
                received / 1024
            );
            emit(received, total, true, Some(msg.clone()));
            return Err(msg);
        }
    }

    if let Some(expected) = &expected_sha256 {
        let actual = format!("{:x}", sha_hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected.trim()) {
            let msg = "SHA256 checksum mismatch — archive corrupted".to_string();
            emit(received, total, true, Some(msg.clone()));
            return Err(msg);
        }
    }
    if let Some(expected) = &expected_md5 {
        let actual = md5_hasher.compute().0.iter().map(|b| format!("{b:02x}")).collect::<String>();
        if !actual.eq_ignore_ascii_case(expected.trim()) {
            let msg = "MD5 checksum mismatch — archive corrupted".to_string();
            emit(received, total, true, Some(msg.clone()));
            return Err(msg);
        }
    }

    emit(received, total, true, None);
    Ok(())
}

/// Bundled 7-Zip binary for this platform/arch, shipped as a Tauri
/// resource (resources/7z/<os>-<arch>/, official 26.06 set staged from
/// ip7z/7zip releases). Resolution: LZ_7Z_PATH env override, then the
/// bundle resource dir, then the dev manifest-relative path.
fn bundled_7z(app: &AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    if let Ok(p) = std::env::var("LZ_7Z_PATH") {
        let pb = std::path::PathBuf::from(&p);
        if pb.exists() {
            return Some(pb);
        }
    }
    let arch_label = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    let bin = if cfg!(windows) { "7z.exe" } else { "7zz" };
    let rel = format!("7z/{}-{arch_label}/{bin}", std::env::consts::OS);
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join(&rel);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    let dev_candidate = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join(&rel);
    if dev_candidate.exists() {
        return Some(dev_candidate);
    }
    None
}

/// Extract an archive into a directory (zip-slip guarded). The bundled
/// 7-Zip binary is primary (full format range incl. RAR/7z, backup
/// parity); the zip crate is the fallback for plain ZIPs when no
/// bundled binary resolves.
#[tauri::command]
pub async fn extract_zip(
    app: AppHandle,
    archive_path: String,
    dest_dir: String,
) -> Result<(), String> {
    let sevenzip = bundled_7z(&app);
    tokio::task::spawn_blocking(move || extract_zip_blocking(&archive_path, &dest_dir, sevenzip.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

fn extract_zip_blocking(
    archive_path: &str,
    dest_dir: &str,
    sevenzip: Option<&std::path::Path>,
) -> Result<(), String> {
    std::fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;
    if let Some(bin) = sevenzip {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(bin, std::fs::Permissions::from_mode(0o755));
        }
        let status = std::process::Command::new(bin)
            .arg("x")
            .arg("-y")
            .arg(format!("-o{dest_dir}"))
            .arg(archive_path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        match status {
            Ok(st) if st.success() => return Ok(()),
            Ok(st) => {
                if !archive_path.to_lowercase().ends_with(".zip") {
                    return Err(format!("bundled 7z extraction failed ({st})"));
                }
            }
            Err(e) => {
                if !archive_path.to_lowercase().ends_with(".zip") {
                    return Err(format!("bundled 7z spawn failed: {e}"));
                }
            }
        }
    }
    // Fallback: zip crate (plain ZIP archives only).
    use std::io::Read as _;
    let file = std::fs::File::open(archive_path)
        .map_err(|e| format!("cannot open archive: {e}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("not a readable zip archive: {e}"))?;
    let dest_root = std::path::Path::new(dest_dir);
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("zip entry unreadable: {e}"))?;
        let Some(rel) = entry.enclosed_name() else {
            continue; // zip-slip / absolute paths are skipped, never extracted
        };
        let out_path = dest_root.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&out_path).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Some(mode) = entry.unix_mode() {
                let _ = std::fs::set_permissions(&out_path, std::fs::Permissions::from_mode(mode));
            }
        }
        let _ = std::io::Read::by_ref(&mut entry);
    }
    Ok(())
}

/// Spawn a game executable and return its pid (launch tracking +
/// stop support, mirroring the backup gameLauncher process model).
#[tauri::command]
pub fn launch_executable(path: String) -> Result<u32, String> {
    let p = std::path::Path::new(&path);
    let mut cmd = std::process::Command::new(p);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            cmd.current_dir(parent);
        }
    }
    let child = cmd.spawn().map_err(|e| format!("launch failed ({path}): {e}"))?;
    Ok(child.id())
}

#[tauri::command]
pub fn kill_pid(pid: u32) -> Result<(), String> {
    #[cfg(windows)]
    {
        let st = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/F"])
            .status()
            .map_err(|e| e.to_string())?;
        if st.success() {
            return Ok(());
        }
        return Err(format!("taskkill failed for pid {pid}"));
    }
    #[cfg(not(windows))]
    {
        let st = std::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .status()
            .map_err(|e| e.to_string())?;
        if st.success() {
            return Ok(());
        }
        Err(format!("kill failed for pid {pid}"))
    }
}

#[tauri::command]
pub fn process_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let out = std::process::Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .output();
        match out {
            Ok(o) => {
                let text = String::from_utf8_lossy(&o.stdout);
                text.lines().any(|l| {
                    let cols: Vec<&str> = l.split(',').collect();
                    cols.get(1).map(|c| c.trim().trim_matches('"')) == Some(pid.to_string().as_str())
                })
            }
            Err(_) => false,
        }
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }
}

/// Per-device vault key held in the OS credential store (keyring:
/// Windows Credential Manager / macOS Keychain / Linux Secret Service).
/// Generated once, then stable. The renderer uses it for AES-GCM
/// encryption of secure-store values at rest (Electron safeStorage
/// parity). Errors surface honestly — the bridge degrades to
/// plaintext only with a loud warning.
#[tauri::command]
pub fn vault_device_key() -> Result<String, String> {
    use rand::RngCore;
    let entry = keyring::Entry::new(
        "dev.helix.taurifier.lz-launcher-app-d2f1f6",
        "vault-device-key-v1",
    )
    .map_err(|e| e.to_string())?;
    if let Ok(existing) = entry.get_password() {
        if existing.len() >= 32 {
            return Ok(existing);
        }
    }
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    entry.set_password(&hex).map_err(|e| e.to_string())?;
    Ok(hex)
}

// ── Android package operations ─────────────────────────────────────────
// JNI implementations (cfg android only; desktop builds get honest
// stubs). Context/VM come from ndk-context (set by the Tauri Android
// runtime). Mirrors the backup HelixAndroidGamesPlugin surface:
// package-installed checks, launch/uninstall intents, APK install via
// FileProvider VIEW intent, active-launcher resolution, and the
// known-launcher hidden-apps menu attempts.

#[cfg(target_os = "android")]
mod android_ops {
    use jni::objects::{JObject, JString, JValue};
    use jni::JNIEnv;

    const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;
    const FLAG_GRANT_READ_URI_PERMISSION: i32 = 0x0000_0001;
    const MATCH_DEFAULT_ONLY: i32 = 0x0001_0000;

    pub struct LauncherProfile {
        pub display_name: &'static str,
        pub hidden_activities: &'static [&'static str],
        pub settings_activities: &'static [&'static str],
        pub hint: &'static str,
    }

    pub static KNOWN_LAUNCHERS: &[(&str, LauncherProfile)] = &[
        ("ginlemon.flowerfree", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("ginlemon.flowerpro", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("ginlemon.flower", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("com.teslacoilsw.launcher", LauncherProfile { display_name: "Nova Launcher", hidden_activities: &[], settings_activities: &["com.teslacoilsw.launcher.nova.SettingsActivity", "com.teslacoilsw.launcher.preferences.SettingsActivity"], hint: "Nova Settings -> App & widget drawers -> Hide apps" }),
        ("app.lawnchair", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("app.lawnchair.play", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("app.lawnchair.nightly", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("ch.deletescape.lawnchair.plah", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("bitpit.launcher", LauncherProfile { display_name: "Niagara Launcher", hidden_activities: &[], settings_activities: &[], hint: "Niagara Settings -> Productivity -> Hide apps (or long-press app -> Advanced -> Hide)" }),
        ("com.microsoft.launcher", LauncherProfile { display_name: "Microsoft Launcher", hidden_activities: &[], settings_activities: &[], hint: "App Drawer -> three-dot menu -> Hidden apps" }),
        ("com.actionlauncher.playstore", LauncherProfile { display_name: "Action Launcher", hidden_activities: &[], settings_activities: &[], hint: "Action Launcher Settings -> App drawers -> Hidden apps" }),
        ("projekt.launcher", LauncherProfile { display_name: "Hyperion Launcher", hidden_activities: &[], settings_activities: &[], hint: "Hyperion Settings -> Drawer -> Hidden apps" }),
        ("com.mi.android.globallauncher", LauncherProfile { display_name: "POCO Launcher", hidden_activities: &[], settings_activities: &[], hint: "POCO Launcher Settings -> Hide app icons" }),
        ("com.ss.launcher2", LauncherProfile { display_name: "Total Launcher", hidden_activities: &[], settings_activities: &[], hint: "App Drawer -> menu -> Hide apps" }),
        ("ru.execbit.aiolauncher", LauncherProfile { display_name: "AIO Launcher", hidden_activities: &[], settings_activities: &[], hint: "AIO Settings -> Applications -> Hidden apps" }),
        ("de.mm20.launcher2.release", LauncherProfile { display_name: "Kvaesitso", hidden_activities: &[], settings_activities: &[], hint: "Settings -> Search -> Hidden items" }),
        ("com.sec.android.app.launcher", LauncherProfile { display_name: "Samsung One UI Home", hidden_activities: &[], settings_activities: &[], hint: "Home screen settings -> Hide apps on Home and Apps screens" }),
        ("com.oneplus.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("net.oneplus.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("com.oppo.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("com.miui.home", LauncherProfile { display_name: "MIUI / HyperOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Settings -> Apps -> App lock -> Hidden apps" }),
        ("com.google.android.apps.nexuslauncher", LauncherProfile { display_name: "Pixel Launcher", hidden_activities: &[], settings_activities: &[], hint: "Home settings (or Private Space on Android 15+)" }),
    ];

    fn with_env<R>(f: impl for<'a> FnOnce(&mut JNIEnv<'a>, &JObject<'a>) -> Result<R, String>) -> Result<R, String> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm() as *mut _) }
            .map_err(|e| format!("jni vm: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("jni attach: {e}"))?;
        let context = unsafe { JObject::from_raw(ctx.context() as *mut _) };
        f(&mut env, &context)
    }

    fn clear_exc(env: &mut JNIEnv) {
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
    }

    fn call<'e, 'o>(env: &mut JNIEnv<'e>, obj: &JObject<'e>, name: &str, sig: &str, args: &[JValue<'e, 'o>]) -> Result<JObject<'e>, String> {
        match env.call_method(obj, name, sig, args) {
            Ok(v) => v.l().map_err(|e| format!("{name}: {e}")),
            Err(e) => {
                clear_exc(env);
                Err(format!("{name}: {e}"))
            }
        }
    }

    fn package_manager<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>) -> Result<JObject<'a>, String> {
        call(env, ctx, "getPackageManager", "()Landroid/content/pm/PackageManager;", &[])
    }

    fn jstring<'a>(env: &mut JNIEnv<'a>, obj: &JObject<'a>) -> Result<String, String> {
        match env.call_method(obj, "toString", "()Ljava/lang/String;", &[]) {
            Ok(v) => {
                let s: JString = v.l().map_err(|e| e.to_string())?.into();
                env.get_string(&s).map(|js| js.to_string_lossy().into_owned()).map_err(|e| e.to_string())
            }
            Err(e) => Err(e.to_string()),
        }
    }

    fn new_intent<'a>(env: &mut JNIEnv<'a>, action: Option<&str>) -> Result<JObject<'a>, String> {
        let cls = env.find_class("android/content/Intent").map_err(|e| e.to_string())?;
        match action {
            Some(a) => {
                let a_str = env.new_string(a).map_err(|e| e.to_string())?;
                env.new_object(cls, "(Ljava/lang/String;)V", &[JValue::Object(&a_str.into())])
                    .map_err(|e| e.to_string())
            }
            None => env.new_object(cls, "()V", &[]).map_err(|e| e.to_string()),
        }
    }

    fn add_flags<'a>(env: &mut JNIEnv<'a>, intent: &JObject<'a>, flags: i32) -> Result<(), String> {
        call(env, intent, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(flags)]).map(|_| ())
    }

    fn start_activity<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>, intent: &JObject<'a>) -> Result<(), String> {
        add_flags(env, intent, FLAG_ACTIVITY_NEW_TASK)?;
        env.call_method(ctx, "startActivity", "(Landroid/content/Intent;)V", &[JValue::Object(intent)])
            .map(|_| ())
            .map_err(|e| {
                clear_exc(env);
                format!("startActivity: {e}")
            })
    }

    pub fn is_installed(package: &str) -> bool {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let name = env.new_string(pkg).map_err(|e| e.to_string())?;
            match env.call_method(&pm, "getPackageInfo", "(Ljava/lang/String;I)Landroid/content/pm/PackageInfo;", &[JValue::Object(&name.into()), JValue::Int(0)]) {
                Ok(_) => Ok(true),
                Err(_) => {
                    clear_exc(env);
                    Ok(false)
                }
            }
        })
        .unwrap_or(false)
    }

    pub fn launch_package(package: &str) -> Result<(), String> {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let name = env.new_string(pkg.as_str()).map_err(|e| e.to_string())?;
            let intent = call(env, &pm, "getLaunchIntentForPackage", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&name.into())])?;
            if intent.is_null() {
                let _ = env.exception_clear();
                return Err(format!("no launch intent for {pkg}"));
            }
            start_activity(env, ctx, &intent)
        })
    }

    pub fn uninstall_package(package: &str) -> Result<(), String> {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let uri_str = env.new_string(format!("package:{pkg}")).map_err(|e| e.to_string())?;
            let uri_cls = env.find_class("android/net/Uri").map_err(|e| e.to_string())?;
            let uri = env
                .call_static_method(uri_cls, "parse", "(Ljava/lang/String;)Landroid/net/Uri;", &[JValue::Object(&uri_str.into())])
                .map_err(|e| e.to_string())?
                .l()
                .map_err(|e| e.to_string())?;
            let action = env.new_string("android.intent.action.DELETE").map_err(|e| e.to_string())?;
            let intent_cls = env.find_class("android/content/Intent").map_err(|e| e.to_string())?;
            let intent = env
                .new_object(intent_cls, "(Ljava/lang/String;Landroid/net/Uri;)V", &[JValue::Object(&action.into()), JValue::Object(&uri)])
                .map_err(|e| e.to_string())?;
            start_activity(env, ctx, &intent)
        })
    }

    pub fn install_apk(path: &str) -> Result<String, String> {
        let apk_path = path.to_string();
        with_env(|env, ctx| {
            let pkg_name_obj = call(env, ctx, "getPackageName", "()Ljava/lang/String;", &[])?;
            let own_pkg = jstring(env, &pkg_name_obj)?;
            let authority = env.new_string(format!("{own_pkg}.fileprovider")).map_err(|e| e.to_string())?;
            let file_str = env.new_string(apk_path.clone()).map_err(|e| e.to_string())?;
            let file_cls = env.find_class("java/io/File").map_err(|e| e.to_string())?;
            let file = env.new_object(file_cls, "(Ljava/lang/String;)V", &[JValue::Object(&file_str.into())]).map_err(|e| e.to_string())?;
            let provider_cls = env.find_class("androidx/core/content/FileProvider").map_err(|e| e.to_string())?;
            let uri = env
                .call_static_method(
                    provider_cls,
                    "getUriForFile",
                    "(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;",
                    &[JValue::Object(ctx), JValue::Object(&authority.into()), JValue::Object(&file)],
                )
                .map_err(|e| {
                    clear_exc(env);
                    format!("FileProvider uri: {e}")
                })?
                .l()
                .map_err(|e| e.to_string())?;
            let intent = new_intent(env, Some("android.intent.action.VIEW"))?;
            let mime = env.new_string("application/vnd.android.package-archive").map_err(|e| e.to_string())?;
            call(env, &intent, "setDataAndType", "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&uri), JValue::Object(&mime.into())])?;
            add_flags(env, &intent, FLAG_GRANT_READ_URI_PERMISSION)?;
            start_activity(env, ctx, &intent)?;
            Ok(apk_path)
        })
    }

    fn active_launcher_pkg<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>) -> Result<(String, String), String> {
        let pm = package_manager(env, ctx)?;
        let intent = new_intent(env, Some("android.intent.action.MAIN"))?;
        let cat = env.new_string("android.intent.category.HOME").map_err(|e| e.to_string())?;
        call(env, &intent, "addCategory", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&cat.into())])?;
        let resolve = call(env, &pm, "resolveActivity", "(Landroid/content/Intent;I)Landroid/content/pm/ResolveInfo;", &[JValue::Object(&intent), JValue::Int(MATCH_DEFAULT_ONLY)])?;
        if resolve.is_null() {
            return Err("no home activity resolved".to_string());
        }
        let info = env
            .get_field(&resolve, "activityInfo", "Landroid/content/pm/ActivityInfo;")
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        let pkg_obj = env
            .get_field(&info, "packageName", "Ljava/lang/String;")
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        let pkg = jstring(env, &pkg_obj)?;
        let label_obj = call(env, &info, "loadLabel", "(Landroid/content/pm/PackageManager;)Ljava/lang/CharSequence;", &[JValue::Object(&pm)])?;
        let label = jstring(env, &label_obj).unwrap_or_else(|_| pkg.clone());
        Ok((pkg, label))
    }

    pub fn active_launcher() -> Result<Option<(String, String)>, String> {
        match with_env(|env, ctx| active_launcher_pkg(env, ctx)) {
            Ok(pair) => Ok(Some(pair)),
            Err(_) => Ok(None),
        }
    }

    fn try_component_intent<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>, pkg: &str, class: &str) -> bool {
        let pkg_s = match env.new_string(pkg) { Ok(v) => v, Err(_) => return false };
        let cls_s = match env.new_string(class) { Ok(v) => v, Err(_) => return false };
        let cn_cls = match env.find_class("android/content/ComponentName") { Ok(c) => c, Err(_) => return false };
        let cn = match env.new_object(cn_cls, "(Ljava/lang/String;Ljava/lang/String;)V", &[JValue::Object(&pkg_s.into()), JValue::Object(&cls_s.into())]) {
            Ok(v) => v,
            Err(_) => { clear_exc(env); return false; }
        };
        let intent = match new_intent(env, None) { Ok(v) => v, Err(_) => return false };
        if call(env, &intent, "setComponent", "(Landroid/content/ComponentName;)Landroid/content/Intent;", &[JValue::Object(&cn)]).is_err() {
            return false;
        }
        start_activity(env, ctx, &intent).is_ok()
    }

    pub fn hidden_apps_menu() -> Result<bool, String> {
        with_env(|env, ctx| {
            let (home_pkg, _label) = active_launcher_pkg(env, ctx).unwrap_or_default();
            let profile = KNOWN_LAUNCHERS.iter().find(|(p, _)| *p == home_pkg).map(|(_, prof)| prof);
            if let Some(prof) = profile {
                for cls in prof.hidden_activities {
                    if try_component_intent(env, ctx, &home_pkg, cls) {
                        return Ok(true);
                    }
                }
                // ACTION_APPLICATION_PREFERENCES scoped to the launcher package.
                if let Ok(intent) = new_intent(env, Some("android.intent.action.APPLICATION_PREFERENCES")) {
                    let pkg_s = env.new_string(home_pkg.clone()).map_err(|e| e.to_string())?;
                    let _ = call(env, &intent, "setPackage", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&pkg_s.into())]);
                    if start_activity(env, ctx, &intent).is_ok() {
                        return Ok(true);
                    }
                }
                for cls in prof.settings_activities {
                    if try_component_intent(env, ctx, &home_pkg, cls) {
                        return Ok(true);
                    }
                }
            }
            if let Ok(intent) = new_intent(env, Some("android.settings.HOME_SETTINGS")) {
                if start_activity(env, ctx, &intent).is_ok() {
                    return Ok(true);
                }
            }
            Ok(false)
        })
    }
}

#[tauri::command]
pub fn android_is_installed(package_name: String) -> bool {
    #[cfg(target_os = "android")]
    {
        android_ops::is_installed(&package_name)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = package_name;
        false
    }
}

#[tauri::command]
pub fn android_launch_package(package_name: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        android_ops::launch_package(&package_name)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = package_name;
        Err("Android-only operation".to_string())
    }
}

#[tauri::command]
pub fn android_uninstall_package(package_name: String) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        android_ops::uninstall_package(&package_name)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = package_name;
        Err("Android-only operation".to_string())
    }
}

#[tauri::command]
pub fn android_install_apk(path: String) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        android_ops::install_apk(&path)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = path;
        Err("Android-only operation".to_string())
    }
}

#[tauri::command]
pub fn android_active_launcher() -> Result<Option<(String, String)>, String> {
    #[cfg(target_os = "android")]
    {
        android_ops::active_launcher()
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn android_hidden_apps_menu() -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        android_ops::hidden_apps_menu()
    }
    #[cfg(not(target_os = "android"))]
    {
        Err("Android-only operation".to_string())
    }
}

/// Extend the plugin-fs runtime scope with a user-chosen directory
/// (library/downloads outside the static capability scopes), so
/// sidecar/save/extraction writes through plugin-fs keep working.
#[tauri::command]
pub fn fs_allow_dir(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_fs::FsExt;
    app.fs_scope()
        .allow_directory(&path, true)
        .map_err(|e| e.to_string())
}
