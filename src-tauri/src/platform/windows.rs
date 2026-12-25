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

/// Register the holiday-icon Task Scheduler task (daily + at-logon):
/// a shipped PowerShell script repoints this app's shortcuts at the
/// holiday .ico on variant dates (and back to the exe default
/// afterwards), so switching also happens on boundary days when the
/// app itself never launches. Per-user task (InteractiveToken,
/// least privilege — no elevation, no stored password), created
/// from XML because schtasks/PowerShell triggers cannot express
/// daily+logon in one task without it. Best-effort: every failure
/// is ignored (launch-time switching in holiday.rs still applies).
/// Re-registered idempotently (`/f`) on every launch, which also
/// repairs a deleted task.
pub fn register_holiday_icon_task<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    app_name: &str,
) {
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Ok(resource_dir) = app.path().resource_dir() else {
        return;
    };
    let script = resource_dir.join("icons/holiday/holiday-icons.ps1");
    if !script.exists() {
        return;
    }
    let Some(sid) = current_user_sid() else {
        return;
    };
    // Daily release-check state file (written by the task script,
    // surfaced in-app later): <app_data_dir>/update-check.json.
    let state_file = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join("update-check.json"));
    let xml = holiday_task_xml(&sid, &script, &exe, app_name, state_file.as_deref());
    // schtasks /xml wants UTF-16LE with BOM.
    let mut bytes: Vec<u8> = vec![0xFF, 0xFE];
    for unit in xml.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    let tmp_path: PathBuf =
        std::env::temp_dir().join(format!("holiday-task-{}.xml", std::process::id()));
    if std::fs::write(&tmp_path, &bytes).is_err() {
        return;
    }
    let task_name = format!(r"HelixOrigin\{app_name} Holiday Icons");
    let _ = Command::new("schtasks.exe")
        .args(["/create", "/xml"])
        .arg(&tmp_path)
        .args(["/tn", &task_name, "/f"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    let _ = std::fs::remove_file(&tmp_path);
}

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn current_user_sid() -> Option<String> {
    let output = std::process::Command::new("whoami.exe")
        .args(["/user", "/fo", "csv", "/nh"])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    // CSV row: "<domain>\<user>","S-1-5-21-..." — take the SID field.
    text.split(',')
        .filter_map(|field| {
            let field = field.trim().trim_matches('"');
            field.starts_with("S-1-").then(|| field.to_string())
        })
        .next()
}

fn holiday_task_xml(
    sid: &str,
    script: &std::path::Path,
    exe: &std::path::Path,
    app_name: &str,
    state_file: Option<&std::path::Path>,
) -> String {
    // Repo slug is per-app template data (this windows.rs is the
    // app template's own platform module): set it to the app's
    // official GitHub repo for the daily release check.
    let arguments = match state_file {
        Some(state) => format!(
            "-NoProfile -WindowStyle Hidden -File \"{}\" -ExePath \"{}\" -AppName \"{}\" -RepoSlug \"HELIX-Origin-Dev/lz-launcher\" -CurrentVersion \"{}\" -StateFile \"{}\"",
            xml_escape(&script.display().to_string()),
            xml_escape(&exe.display().to_string()),
            xml_escape(app_name),
            env!("CARGO_PKG_VERSION"),
            xml_escape(&state.display().to_string()),
        ),
        None => format!(
            "-NoProfile -WindowStyle Hidden -File \"{}\" -ExePath \"{}\" -AppName \"{}\"",
            xml_escape(&script.display().to_string()),
            xml_escape(&exe.display().to_string()),
            xml_escape(app_name),
        ),
    };
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Holiday shortcut-icon switching for {app_name} (Halloween/Christmas/New Year variants, restored to default afterwards).</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2020-01-01T00:05:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>
    </CalendarTrigger>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{sid}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT5M</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>powershell.exe</Command>
      <Arguments>{arguments}</Arguments>
    </Exec>
  </Actions>
</Task>
"#
    )
}
