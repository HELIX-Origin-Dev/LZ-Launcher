//! Windows-only platform hooks (WebView2).

use tauri::{webview::WebviewWindowBuilder, Manager};

pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    if args.is_empty() {
        builder
    } else {
        builder.additional_browser_args(args)
    }
}
