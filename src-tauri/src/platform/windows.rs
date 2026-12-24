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

/// Load a holiday-variant icon from the resources embedded in
/// this exe (ids assigned in build.rs next to the app icon).
pub fn load_holiday_icon(
    variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    tauri::image::Image::from_icon_resource(variant.resource_id(), 32, 32).ok()
}

/// Point this app's Desktop/Start Menu shortcuts at the given
/// icon index in this exe. Best-effort: every failure is ignored,
/// leaving the existing shortcut icon untouched. The shell icon
/// cache may keep showing the previous icon until the next
/// logon/boot, which is acceptable for date-keyed variants.
pub fn update_shortcut_icon(app_name: &str, icon_index: i32) {
    use std::path::{Path, PathBuf};

    use windows::{
        core::{Interface, PCWSTR},
        Win32::{
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER,
                COINIT_APARTMENTTHREADED, IPersistFile, STGM,
            },
            UI::Shell::{
                FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, ShellLink, KNOWN_FOLDER_FLAG,
                SHGetKnownFolderPath,
            },
        },
    };

    fn known_folder(id: &windows::core::GUID) -> Option<PathBuf> {
        // SAFETY: SHGetKnownFolderPath returns a
        // CoTaskMem-allocated wide string; freed below on every path.
        let Ok(raw) = (unsafe {
            SHGetKnownFolderPath(id as *const _, KNOWN_FOLDER_FLAG(0), None)
        }) else {
            return None;
        };
        if raw.is_null() {
            return None;
        }
        // SAFETY: `raw` is the documented CoTaskMem string; read it
        // before freeing, then release it exactly once.
        let folder = unsafe { raw.to_string() }.ok().map(PathBuf::from);
        // SAFETY: pairs with the allocation above.
        unsafe { CoTaskMemFree(Some(raw.as_ptr() as *const std::ffi::c_void)) };
        folder
    }

    fn collect_lnk(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if depth < 3 {
                    collect_lnk(&path, depth + 1, out);
                }
            } else if path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
            {
                out.push(path);
            }
        }
    }

    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let mut shortcuts: Vec<PathBuf> = Vec::new();
    for id in [&FOLDERID_Desktop, &FOLDERID_Programs] {
        if let Some(folder) = known_folder(id) {
            collect_lnk(&folder, 0, &mut shortcuts);
        }
    }
    let wanted_name = format!("{app_name}.lnk");
    shortcuts.retain(|path| {
        path.file_name()
            .is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(&wanted_name))
    });
    if shortcuts.is_empty() {
        return;
    }

    // SAFETY: COM init is thread-local; a failure here (already
    // initialized in another mode) still allows object creation.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    }
    let exe_wide: Vec<u16> = exe
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let exe_pcwstr = PCWSTR(exe_wide.as_ptr());
    let exe_cmp = exe.to_string_lossy().replace('/', "\\").to_lowercase();

    for shortcut in shortcuts {
        // SAFETY: each COM call below manages its own strings for
        // the duration of the call; failures skip this shortcut.
        unsafe {
            let Ok(link) = CoCreateInstance::<_, IShellLinkW>(
                &ShellLink,
                None,
                CLSCTX_INPROC_SERVER,
            ) else {
                continue;
            };
            let Ok(persist) = link.cast::<IPersistFile>() else {
                continue;
            };
            let shortcut_wide: Vec<u16> = shortcut
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let shortcut_pcwstr = PCWSTR(shortcut_wide.as_ptr());
            // STGM_READWRITE = 2 (windows crate Storage constants
            // are not enabled in this template's feature set).
            if persist.Load(shortcut_pcwstr, STGM(2)).is_err() {
                continue;
            }
            let mut target_buf = vec![0u16; 1024];
            if link
                .GetPath(&mut target_buf, std::ptr::null_mut(), 0)
                .is_err()
            {
                continue;
            }
            let target_text = windows::core::PWSTR(target_buf.as_mut_ptr())
                .to_string()
                .unwrap_or_default();
            if target_text.replace('/', "\\").to_lowercase() != exe_cmp {
                continue;
            }
            if link.SetIconLocation(exe_pcwstr, icon_index).is_err() {
                continue;
            }
            let _ = persist.Save(Some(&shortcut_pcwstr), true);
        }
    }
}
