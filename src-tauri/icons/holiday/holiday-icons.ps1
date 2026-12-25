<#
.SYNOPSIS
  Holiday shortcut-icon switcher, run by the Windows Task Scheduler
  task the app registers on first launch (see platform/windows.rs:
  register_holiday_icon_task). Computes today's variant from the
  local date -- the same windows src/holiday.rs uses at app launch
  -- and points this app's Desktop/Start Menu shortcuts at the
  matching icon: the sibling halloween.ico / christmas.ico /
  new-year.ico while a variant is active (Halloween Oct 1-31;
  Christmas Dec 1-25; New Year Dec 31 + Jan 1), back to the exe's
  default icon (index 0) otherwise. Idempotent;
  safe to run any time. Best-effort: failures are ignored so a
  broken shortcut can never break the schedule.

  Second job on the same daily task: check GitHub for the app
  repo's latest published release, record it in the state file
  (the app surfaces it in-app), and balloon-notify when a newer
  version first appears.
#>
param(
    [Parameter(Mandatory = $true)][string]$ExePath,
    [Parameter(Mandatory = $true)][string]$AppName,
    [string]$RepoSlug,
    [string]$CurrentVersion,
    [string]$StateFile
)
$ErrorActionPreference = 'SilentlyContinue'

$md = Get-Date -Format 'MM-dd'
if ($md -ge '10-01' -and $md -le '10-31') {
    $iconLocation = "$(Join-Path $PSScriptRoot 'halloween.ico'),0"
} elseif ($md -ge '12-01' -and $md -le '12-25') {
    $iconLocation = "$(Join-Path $PSScriptRoot 'christmas.ico'),0"
} elseif ($md -eq '12-31' -or $md -eq '01-01') {
    $iconLocation = "$(Join-Path $PSScriptRoot 'new-year.ico'),0"
} else {
    $iconLocation = "$ExePath,0"
}

function Get-Shortcuts($Dir, $Depth) {
    if ($Depth -gt 3 -or -not (Test-Path -LiteralPath $Dir)) { return }
    foreach ($item in Get-ChildItem -LiteralPath $Dir -Force) {
        if ($item.PSIsContainer) {
            Get-Shortcuts $item.FullName ($Depth + 1)
        } elseif ($item.Extension -eq '.lnk' -and $item.Name -eq "$AppName.lnk") {
            $item.FullName
        }
    }
}

$shell = New-Object -ComObject WScript.Shell
$exeCmp = $ExePath.Replace('/', '\').ToLowerInvariant()
$changed = $false
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
    foreach ($lnk in @(Get-Shortcuts $folder 0)) {
        $sc = $shell.CreateShortcut($lnk)
        if ($sc.TargetPath.Replace('/', '\').ToLowerInvariant() -ne $exeCmp) { continue }
        $sc.IconLocation = $iconLocation
        $sc.Save()
        $changed = $true
    }
}

# Force Explorer to drop cached shortcut icons: SHCNE_ICONSUPDATE
# (0x08000000) with SHCNF_FLUSH (0x1000), broadcast form (no pidls).
if ($changed) {
    Add-Type -Name ShellNotify -Namespace HolidayIcons -MemberDefinition @'
[DllImport("shell32.dll", CharSet = CharSet.Auto)]
public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
'@
    [HolidayIcons.ShellNotify]::SHChangeNotify(0x08000000, 0x1000, [IntPtr]::Zero, [IntPtr]::Zero)
}

# Daily release check (same task): ask GitHub for the latest
# published release of this app's repo, record it in the state
# file (the app surfaces it in-app), and balloon-notify only when
# the latest version changes to something newer than the running
# app. Unauthenticated API use is fine at daily cadence.
if ($RepoSlug -and $CurrentVersion -and $StateFile) {
    try {
        $headers = @{ 'User-Agent' = "$AppName update check" }
        $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$RepoSlug/releases/latest" -Headers $headers -UseBasicParsing
        $latest = ([string]$release.tag_name).TrimStart('v')
        $url = [string]$release.html_url
        $priorLatest = $null
        if (Test-Path -LiteralPath $StateFile) {
            try { $priorLatest = (Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json).latest } catch { }
        }
        $stateDir = Split-Path $StateFile
        if ($stateDir -and -not (Test-Path -LiteralPath $stateDir)) {
            New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
        }
        @{ latest = $latest; url = $url; checked = (Get-Date -Format o) } |
            ConvertTo-Json | Set-Content -LiteralPath $StateFile -Encoding ASCII
        # Desktop balloon obeys the app's notification toggle: the
        # app drops a `notifications-on` marker beside the state
        # file while desktop notifications are enabled. The state
        # file (in-app bell source) is written either way.
        $notifyEnabled = Test-Path -LiteralPath (Join-Path $stateDir 'notifications-on')
        if ($notifyEnabled -and [version]$latest -gt [version]$CurrentVersion -and $priorLatest -ne $latest) {
            Add-Type -AssemblyName System.Windows.Forms
            $notify = New-Object System.Windows.Forms.NotifyIcon
            $notify.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($ExePath)
            $notify.BalloonTipTitle = "$AppName update available"
            $notify.BalloonTipText = "Version $latest is available (you have $CurrentVersion). Click to open the release page."
            $notify.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info
            $notify.Visible = $true
            $notify.Add_MouseClick({ Start-Process $url })
            $notify.ShowBalloonTip(10000)
            Start-Sleep -Seconds 11
            $notify.Dispose()
        }
    } catch { }
}
