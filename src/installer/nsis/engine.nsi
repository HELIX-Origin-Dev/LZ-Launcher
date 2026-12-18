; LZ Launcher — NSIS install engine (embedded inside the installer exe).
;
; This engine is never distributed standalone: the custom Electron
; installer UI (src/installer) drives it silently. The
; engine only copies the packaged app layout, writes shortcuts and the
; uninstall registry entry, and appends milestone lines to a log file
; the installer tails for status text.
;
; In-place update over legacy NSIS installs: the installer passes the
; detected uninstall registry key name via /UNINSTALLKEY= so this
; engine writes its entry under the SAME key (single entry in
; Settings > Apps, legacy uninstaller superseded in place).
;
; Build-defined constants (makensis -D): VERSION, APP_PUBLISHER,
; WINLAYOUT, OUTFILE, SIZEKB (estimated install size, KB).
;
; Optional NSIS plugins (ELECTRON-STANDARDS.md §15, adopted org-wide):
; scripts/build/installer.mjs resolves the machine plugin tool dir at
; build time and passes LOCKEDLIST_PLUGIN_DIR / WINSHELL_PLUGIN_DIR
; (x86-unicode dirs) only when the DLLs exist. Absent defines — CI
; runners stage nothing — compile every plugin call out entirely, so
; the plain engine behavior is unchanged there.
!ifdef LOCKEDLIST_PLUGIN_DIR
  !addplugindir "${LOCKEDLIST_PLUGIN_DIR}"
!endif
!ifdef WINSHELL_PLUGIN_DIR
  !addplugindir "${WINSHELL_PLUGIN_DIR}"
!endif
;
; APP_AUMID (optional -D): the app's explicit runtime AppUserModelId
; (app.setAppUserModelId in src/main). The build extracts it from the
; main process source so the shortcut stamp can never drift from the
; runtime identity. Apps with no explicit runtime ID pass no define
; and shortcuts stay unstamped (Windows derives identity itself) —
; never stamp an ID the running app does not also claim.

!ifndef APP_PUBLISHER
  !define APP_PUBLISHER "HELIX Origin"
!endif

Unicode true
Name "LZ Launcher"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\LZ Launcher"
RequestExecutionLevel user
SilentInstall silent
SetCompressor /SOLID lzma

!include "FileFunc.nsh"
!include "LogicLib.nsh"

Var LogPath
Var LogHandle
Var DesktopTask
Var CustomDir
Var UninstallKey
Var RegIndex
Var RegKeyName
Var RegDisplayName
Var EnvDir
Var EnvLog
Var EnvDry
Var LockedFound
Var LockedInfo

Function LogLine
  ; Caller sets $0 to the message first.
  FileWrite $LogHandle "$0$\r$\n"
FunctionEnd

; LockedList (silent search): record the first process locking our exe
; and keep enumerating. Stack on entry: pid, path, description
; (LockedList 3.0.0.4 callback contract); must push "true"/"false"/
; "autoclose" — we only observe, never close anything from here.
Function LockedSearchCallback
  Pop $R0 ; process id
  Pop $R1 ; file path
  Pop $R2 ; description
  ${If} $LockedFound == "0"
    StrCpy $LockedFound "1"
    StrCpy $LockedInfo "$R2 ($R1)"
  ${EndIf}
  Push "true"
FunctionEnd

Function CheckNotLocked
  ; Sets $LockedFound to "1" when a running instance locks the app exe
  ; in $INSTDIR (module and/or open handle). No-op when the plugin was
  ; absent at build time. Callers log + Abort BEFORE touching files, so
  ; an update/uninstall never half-overwrites a running install.
  StrCpy $LockedFound "0"
  StrCpy $LockedInfo ""
!ifdef LOCKEDLIST_PLUGIN_DIR
  LockedList::AddModule "$INSTDIR\LZ Launcher.exe"
  LockedList::AddFile "$INSTDIR\LZ Launcher.exe"
  GetFunctionAddress $R0 LockedSearchCallback
  LockedList::SilentSearch $R0
  Pop $R0 ; "done" / "cancel"
!endif
FunctionEnd

Function .onInit
  StrCpy $LogPath "$TEMP\lz-launcher-engine.log"
  ${GetParameters} $R0
  ${GetOptions} $R0 "/LOG=" $LogPath
  ${GetOptions} $R0 "/INSTALLDIR=" $CustomDir
  ; Install dir / log transport: the shell passes these via environment
  ; variables, NOT /INSTALLDIR= on the command line — NSIS GetOptions
  ; cannot parse quoted values containing spaces (the common case:
  ; "Programs\LZ Launcher"), so a command-line value is silently
  ; dropped and the default dir wins. Env vars are space-proof.
  ; Command-line forms stay as a fallback for direct engine invocation.
  ReadEnvStr $EnvDir "HELIX_INSTALLDIR"
  ${If} $EnvDir != ""
    StrCpy $CustomDir $EnvDir
  ${EndIf}
  ReadEnvStr $EnvLog "HELIX_INSTALL_LOG"
  ${If} $EnvLog != ""
    StrCpy $LogPath $EnvLog
  ${EndIf}
  ${If} $CustomDir != ""
    StrCpy $INSTDIR $CustomDir
  ${EndIf}
  ${GetOptions} $R0 "/DESKTOP=" $DesktopTask
  ${If} $DesktopTask == ""
    StrCpy $DesktopTask "1"
  ${EndIf}
  ${GetOptions} $R0 "/UNINSTALLKEY=" $UninstallKey
  ${If} $UninstallKey == ""
    StrCpy $UninstallKey "{7F3A9C2E-5B48-4D1A-9E77-3C2F8A51D904}"
  ${EndIf}
  FileOpen $LogHandle $LogPath "w"
  StrCpy $0 "Starting LZ Launcher installation (version ${VERSION}) to $INSTDIR"
  Call LogLine
  ; Dry-run (HELIX_INSTALL_DRYRUN=1): resolution above is the proof —
  ; log the would-be target and quit before ANY file, shortcut, or
  ; registry mutation. Verification must use this mode, never a real
  ; install to a scratch dir.
  ReadEnvStr $EnvDry "HELIX_INSTALL_DRYRUN"
  ${If} $EnvDry == "1"
    StrCpy $0 "DRY RUN: would install to $INSTDIR (no changes made)"
    Call LogLine
    FileClose $LogHandle
    ; A bare Quit from .onInit exits 2 in silent mode, which automation
    ; reads as failure — a successful dry-run must exit 0.
    SetErrorLevel 0
    Quit
  ${EndIf}
FunctionEnd

Section "Main" SEC_MAIN
  ; LockedList gate: a running instance (update-over) must abort here,
  ; before any file is touched — the shell surfaces the log line and
  ; the non-zero exit instead of a half-updated install.
  Call CheckNotLocked
  ${If} $LockedFound == "1"
    StrCpy $0 "ERROR: LZ Launcher is still running ($LockedInfo). Close it, then run Setup again — no files were changed."
    Call LogLine
    FileClose $LogHandle
    SetErrorLevel 1
    Abort
  ${EndIf}

  StrCpy $0 "Extracting application files"
  Call LogLine
  SetOutPath "$INSTDIR"
  File /r "${WINLAYOUT}\*.*"

  StrCpy $0 "Writing uninstaller"
  Call LogLine
  WriteUninstaller "$INSTDIR\Uninstall LZ Launcher.exe"

  StrCpy $0 "Creating shortcuts"
  Call LogLine
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\${APP_PUBLISHER}"
  CreateShortcut "$SMPROGRAMS\${APP_PUBLISHER}\LZ Launcher.lnk" "$INSTDIR\LZ Launcher.exe" "" "$INSTDIR\LZ Launcher.exe" 0
  ${If} $DesktopTask == "1"
    CreateShortcut "$DESKTOP\LZ Launcher.lnk" "$INSTDIR\LZ Launcher.exe" "" "$INSTDIR\LZ Launcher.exe" 0
  ${EndIf}
  ; Clean up legacy per-app Start Menu folder from earlier releases
  ; so upgrades never leave duplicate shortcuts behind.
!ifdef WINSHELL_PLUGIN_DIR
  WinShell::UninstShortcut "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk"
!endif
  Delete "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk"
  RMDir "$SMPROGRAMS\LZ Launcher"
  ; WinShell: stamp the shortcuts with the runtime AppUserModelId so
  ; taskbar grouping, pinned icons, and notifications resolve to this
  ; app (only compiled in when the build defines APP_AUMID — see the
  ; constants note at the top of this script).
!ifdef APP_AUMID
!ifdef WINSHELL_PLUGIN_DIR
  ClearErrors
  WinShell::SetLnkAUMI "$SMPROGRAMS\${APP_PUBLISHER}\LZ Launcher.lnk" "${APP_AUMID}"
  ${If} ${Errors}
    StrCpy $0 "WARNING: could not stamp AppUserModelId on the Start Menu shortcut"
    Call LogLine
  ${EndIf}
  ${If} $DesktopTask == "1"
    ClearErrors
    WinShell::SetLnkAUMI "$DESKTOP\LZ Launcher.lnk" "${APP_AUMID}"
    ${If} ${Errors}
      StrCpy $0 "WARNING: could not stamp AppUserModelId on the Desktop shortcut"
      Call LogLine
    ${EndIf}
  ${EndIf}
!endif
!endif

  StrCpy $0 "Registering uninstall entry"
  Call LogLine
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "DisplayName" "LZ Launcher"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "UninstallString" '"$INSTDIR\Uninstall LZ Launcher.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "QuietUninstallString" '"$INSTDIR\Uninstall LZ Launcher.exe" /S'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "DisplayIcon" "$INSTDIR\LZ Launcher.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "EstimatedSize" "${SIZEKB}"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "NoRepair" 1

  StrCpy $0 "Installation complete"
  Call LogLine
  FileClose $LogHandle
SectionEnd

Function un.onInit
  ; Locate our uninstall key by DisplayName (works for both this
  ; engine's key and a legacy electron-builder NSIS key).
  StrCpy $UninstallKey "{7F3A9C2E-5B48-4D1A-9E77-3C2F8A51D904}"
  StrCpy $RegIndex 0
  ${Do}
    EnumRegKey $RegKeyName HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall" $RegIndex
    ${If} ${Errors}
      ${ExitDo}
    ${EndIf}
    ReadRegStr $RegDisplayName HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$RegKeyName" "DisplayName"
    ${If} $RegDisplayName == "LZ Launcher"
      StrCpy $UninstallKey $RegKeyName
      ${ExitDo}
    ${EndIf}
    IntOp $RegIndex $RegIndex + 1
  ${Loop}
FunctionEnd

; Uninstaller copies of the LockedList gate (NSIS needs explicit un.
; functions; same observe-only callback contract as the installer).
Function un.LockedSearchCallback
  Pop $R0 ; process id
  Pop $R1 ; file path
  Pop $R2 ; description
  ${If} $LockedFound == "0"
    StrCpy $LockedFound "1"
    StrCpy $LockedInfo "$R2 ($R1)"
  ${EndIf}
  Push "true"
FunctionEnd

Function un.CheckNotLocked
  StrCpy $LockedFound "0"
  StrCpy $LockedInfo ""
!ifdef LOCKEDLIST_PLUGIN_DIR
  LockedList::AddModule "$INSTDIR\LZ Launcher.exe"
  LockedList::AddFile "$INSTDIR\LZ Launcher.exe"
  GetFunctionAddress $R0 un.LockedSearchCallback
  LockedList::SilentSearch $R0
  Pop $R0 ; "done" / "cancel"
!endif
FunctionEnd

Section Uninstall
  ; LockedList gate: never RMDir /r out from under a running instance.
  Call un.CheckNotLocked
  ${If} $LockedFound == "1"
    ${If} ${Silent}
    ${Else}
      MessageBox MB_ICONSTOP|MB_OK "LZ Launcher is still running ($LockedInfo). Close it, then run the uninstaller again — no files were removed."
    ${EndIf}
    SetErrorLevel 1
    Abort
  ${EndIf}

  SetShellVarContext current
!ifdef WINSHELL_PLUGIN_DIR
  ; Drop this app's jump-list destinations / pinned entry before the
  ; shortcuts themselves go (WinShell uninstall helpers).
!ifdef APP_AUMID
  WinShell::UninstAppUserModelId "${APP_AUMID}"
!endif
  WinShell::UninstShortcut "$SMPROGRAMS\${APP_PUBLISHER}\LZ Launcher.lnk"
  WinShell::UninstShortcut "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk"
  WinShell::UninstShortcut "$DESKTOP\LZ Launcher.lnk"
!endif
  Delete "$SMPROGRAMS\${APP_PUBLISHER}\LZ Launcher.lnk"
  RMDir "$SMPROGRAMS\${APP_PUBLISHER}"
  Delete "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk"
  RMDir "$SMPROGRAMS\LZ Launcher"
  Delete "$DESKTOP\LZ Launcher.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey"
  RMDir /r "$INSTDIR"
  ; User data (settings/library/downloads under the app-data dirs) is
  ; deliberately NOT touched here — the installer's remove-all toggle
  ; decides that after the uninstaller exits.
SectionEnd
