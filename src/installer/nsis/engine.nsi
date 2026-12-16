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
; Build-defined constants (makensis -D): VERSION, WINLAYOUT, OUTFILE,
; SIZEKB (estimated install size, KB).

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

Function LogLine
  ; Caller sets $0 to the message first.
  FileWrite $LogHandle "$0$\r$\n"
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
  CreateDirectory "$SMPROGRAMS\LZ Launcher"
  CreateShortcut "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk" "$INSTDIR\LZ Launcher.exe" "" "$INSTDIR\LZ Launcher.exe" 0
  ${If} $DesktopTask == "1"
    CreateShortcut "$DESKTOP\LZ Launcher.lnk" "$INSTDIR\LZ Launcher.exe" "" "$INSTDIR\LZ Launcher.exe" 0
  ${EndIf}

  StrCpy $0 "Registering uninstall entry"
  Call LogLine
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "DisplayName" "LZ Launcher"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey" "Publisher" "HELIX Origin"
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

Section Uninstall
  SetShellVarContext current
  Delete "$SMPROGRAMS\LZ Launcher\LZ Launcher.lnk"
  RMDir "$SMPROGRAMS\LZ Launcher"
  Delete "$DESKTOP\LZ Launcher.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\$UninstallKey"
  RMDir /r "$INSTDIR"
  ; User data (settings/library/downloads under the app-data dirs) is
  ; deliberately NOT touched here — the installer's remove-all toggle
  ; decides that after the uninstaller exits.
SectionEnd
