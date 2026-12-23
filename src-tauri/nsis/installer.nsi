; HELIX custom NSIS template for LZ Launcher (forked from Tauri default installer.nsi, tauri-v2.13.1).
; Adds a maintenance page (Update / Repair / Uninstall + optional delete-all-data / Portable)
; replacing Tauri's two-option reinstall page. Keep in sync with upstream when bumping Tauri.

Target {{installer_target}}
Unicode {{unicode}}
ManifestDPIAware true
; Add in `dpiAwareness` `PerMonitorV2` to manifest for Windows 10 1607+ (note this should not affect lower versions since they should be able to ignore this and pick up `dpiAware` `true` set by `ManifestDPIAware true`)
; Currently undocumented on NSIS's website but is in the Docs folder of source tree, see
; https://github.com/kichik/nsis/blob/5fc0b87b819a9eec006df4967d08e522ddd651c9/Docs/src/attributes.but#L286-L300
; https://github.com/tauri-apps/tauri/pull/10106
ManifestDPIAwareness PerMonitorV2

!if "{{compression}}" == "none"
  SetCompress off
!else
  ; Set the compression algorithm. We default to LZMA.
  SetCompressor /SOLID "{{compression}}"
!endif

; Keep above !include to stay ahead of any plugin command
; see https://github.com/tauri-apps/tauri/pull/15422#discussion_r3289239624
{{#if signed_plugins_path}}
!addplugindir "{{signed_plugins_path}}"
{{else}}
{{#each additional_plugins_paths}}
!addplugindir "{{this}}"
{{/each}}
{{/if}}

!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
!include LogicLib.nsh
!include Util.nsh
!include WordFunc.nsh
!include "FileAssociation.nsh"
!include "Win\COM.nsh"
!include "Win\Propkey.nsh"
!include "Win\RestartManager.nsh"
!include "StrFunc.nsh"
${StrCase}
${StrLoc}

; The tauri directory, i.e. the one holding `tauri.conf.json`. Defined here
; rather than with the other defines below because the installer hooks are
; included on the next line and a hook can only use what is already defined,
; and pointing at a file kept next to the config is what a hook needs it for:
;   !define MUI_UNICON "${TAURIDIR}\nsis\uninstall.ico"
{{#if tauri_dir}}
!define TAURIDIR "{{tauri_dir}}"
{{/if}}

{{#if installer_hooks}}
!include "{{installer_hooks}}"
{{/if}}

!define MANUFACTURER "{{manufacturer}}"
!define PRODUCTNAME "{{product_name}}"
!define VERSION "{{version}}"
!define VERSIONWITHBUILD "{{version_with_build}}"
!define HOMEPAGE "{{homepage}}"
!define INSTALLMODE "{{install_mode}}"
!define LICENSE "{{license}}"
!define INSTALLERICON "{{installer_icon}}"
!define SIDEBARIMAGE "{{sidebar_image}}"
!define HEADERIMAGE "{{header_image}}"
!define UNINSTALLERICON "{{uninstaller_icon}}"
!define UNINSTALLERHEADERIMAGE "{{uninstaller_header_image}}"
!define MAINBINARYNAME "{{main_binary_name}}"
!define MAINBINARYSRCPATH "{{main_binary_path}}"
!define BUNDLEID "{{bundle_id}}"
!define COPYRIGHT "{{copyright}}"
!define OUTFILE "{{out_file}}"
!define ARCH "{{arch}}"
!define ALLOWDOWNGRADES "{{allow_downgrades}}"
!define DISPLAYLANGUAGESELECTOR "{{display_language_selector}}"
!define INSTALLWEBVIEW2MODE "{{install_webview2_mode}}"
!define WEBVIEW2INSTALLERARGS "{{webview2_installer_args}}"
!define WEBVIEW2BOOTSTRAPPERPATH "{{webview2_bootstrapper_path}}"
!define WEBVIEW2INSTALLERPATH "{{webview2_installer_path}}"
!define MINIMUMWEBVIEW2VERSION "{{minimum_webview2_version}}"
!define WINDOWSUNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define UNINSTKEY "${WINDOWSUNINSTKEY}\${PRODUCTNAME}"
!define MANUKEY "Software\${MANUFACTURER}"
!define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
!define UNINSTALLERSIGNCOMMAND "{{uninstaller_sign_cmd}}"
!define ESTIMATEDSIZE "{{estimated_size}}"
!define STARTMENUFOLDER "{{start_menu_folder}}"

; Windows 11 dark-mode palette (neutral gunmetal greys, R=G=B so the
; scheme reads correctly regardless of channel-order interpretation):
; FG #F2F2F2, BG0 #202020 (Win11 dark app background), BG1 #272727
; (header/footer surface), BG2 #2C2C2C (inset controls).
!define DARK_FGCOLOR 0xF2F2F2
!define DARK_BGCOLOR_0 0x202020
!define DARK_BGCOLOR_1 0x272727
!define DARK_BGCOLOR_2 0x2C2C2C

# additional plugins
;
; Keep above the includes below, they use plugin commands
!addplugindir "${ADDITIONALPLUGINSPATH}"

; Command line arguments without the executable path
Var InstallerArgs

; Command line flags, set to 1 when the flag was passed to the installer
Var PassiveMode    ; /P
Var UpdateMode     ; /UPDATE
Var NoShortcutMode ; /NS

; Start menu folder picked in the start menu page,
; also used by the uninstaller to find the shortcut to delete
Var AppStartMenuFolder

; Uninstall registry key of a previous WiX installation,
; empty when we are not migrating away from WiX
Var WixUninstallKey

; Install directory of a previous installation, read from the registry
Var PreviousInstallDir

; Main binary name of a previous installation, read from the registry.
; We used to use the product name as main binary name,
; so this is not necessarily `${MAINBINARYNAME}.exe`
Var OldMainBinaryName

; Install directory passed with `/D=`, empty if there is none.
; Kept because `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
Var CmdLineInstallDir

; Version of a previous installation, empty if there is none
Var ExistingVersion

; How ${VERSION} compares to the version of a previous installation,
; 0 if equal, 1 if we are upgrading and -1 if we are downgrading
Var VersionCompareResult

; HELIX maintenance page state
Var MaintenanceMode
Var PortableMode
Var DeleteAllData
Var MaintDialog
Var MaintLabel
Var MaintUpdateOption
Var MaintRepairOption
Var MaintUninstallOption
Var MaintPortableOption
Var MaintDeleteDataCheck
Var MaintSelection
Var MaintPageCheck
Var MaintMessageText
Var MaintNoPrevious
Var MaintUpdateText
Var DarkMode

; Macros and variables only, with no instructions and no dependency on installer
; state, so that they stay safe to include from anywhere in a template
!include "console.nsh"
!include "context.nsh"
!include "dpi.nsh"
!include "process.nsh"
!include "shell.nsh"

; Functions built on top of the macros above
!include "shortcuts.nsh"

Name "${PRODUCTNAME}"
BrandingText "${COPYRIGHT}"
OutFile "${OUTFILE}"

; We don't actually use this value as default install path,
; it's just for nsis to append the product name folder in the directory selector
; https://nsis.sourceforge.io/Reference/InstallDir
!define PLACEHOLDER_INSTALL_DIR "placeholder\${PRODUCTNAME}"
InstallDir "${PLACEHOLDER_INSTALL_DIR}"

VIProductVersion "${VERSIONWITHBUILD}"
VIAddVersionKey "ProductName" "${PRODUCTNAME}"
VIAddVersionKey "FileDescription" "${PRODUCTNAME}"
VIAddVersionKey "LegalCopyright" "${COPYRIGHT}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

; Uninstaller signing command
!if "${UNINSTALLERSIGNCOMMAND}" != ""
  !uninstfinalize '${UNINSTALLERSIGNCOMMAND}'
!endif

; Handle install mode, `perUser`, `perMachine` or `both`
!if "${INSTALLMODE}" == "perMachine"
  RequestExecutionLevel admin
!endif

!if "${INSTALLMODE}" == "currentUser"
  RequestExecutionLevel user
!endif

!if "${INSTALLMODE}" == "both"
  !define MULTIUSER_MUI
  !define MULTIUSER_INSTALLMODE_INSTDIR "${PRODUCTNAME}"
  !define MULTIUSER_INSTALLMODE_COMMANDLINE
  !if "${ARCH}" == "x64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !else if "${ARCH}" == "arm64"
    !define MULTIUSER_USE_PROGRAMFILES64
  !endif
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_KEY "${UNINSTKEY}"
  !define MULTIUSER_INSTALLMODE_DEFAULT_REGISTRY_VALUENAME "CurrentUser"
  !define MULTIUSER_INSTALLMODEPAGE_SHOWUSERNAME
  !define MULTIUSER_INSTALLMODE_FUNCTION SetMultiUserInstallLocation
  !define MULTIUSER_EXECUTIONLEVEL Highest
  !include MultiUser.nsh
!endif

; Installer icon, unless an installer hook already defined one
!if "${INSTALLERICON}" != ""
  !ifndef MUI_ICON
    !define MUI_ICON "${INSTALLERICON}"
  !endif
!endif

; Installer sidebar image
!if "${SIDEBARIMAGE}" != ""
  !define MUI_WELCOMEFINISHPAGE_BITMAP "${SIDEBARIMAGE}"
!endif

; Enable header images for installer and uninstaller pages when either image is configured.
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!else if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE
!endif

; Installer header image
!if "${HEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_BITMAP "${HEADERIMAGE}"
!endif

; Uninstaller header image
!if "${UNINSTALLERHEADERIMAGE}" != ""
  !define MUI_HEADERIMAGE_UNBITMAP "${UNINSTALLERHEADERIMAGE}"
!endif

; Uninstaller icon, unless an installer hook already defined one
!if "${UNINSTALLERICON}" != ""
  !ifndef MUI_UNICON
    !define MUI_UNICON "${UNINSTALLERICON}"
  !endif
!endif

; Define registry key to store installer language
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "${MANUPRODUCTKEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Installer Language"

; Dark GUI init (installer + uninstaller share the body via the macro below)
!define MUI_CUSTOMFUNCTION_GUIINIT HelixDarkGuiInit
!define MUI_UNCUSTOMFUNCTION_GUIINIT un.HelixDarkGuiInit

; Installer pages, must be ordered as they appear
; 1. Welcome Page
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!define MUI_PAGE_CUSTOMFUNCTION_SHOW WelcomeShow
!insertmacro MUI_PAGE_WELCOME

; 2. License Page (if defined)
!if "${LICENSE}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MUI_PAGE_LICENSE "${LICENSE}"
!endif

; 3. Install mode (if it is set to `both`)
!if "${INSTALLMODE}" == "both"
  !define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
  !insertmacro MULTIUSER_PAGE_INSTALLMODE
!endif

; 4. Custom page to ask user if he wants to reinstall/uninstall
;    only if a previous installation was detected
!include "pages\reinstall.nsh"
Page custom PageMaintenance PageLeaveMaintenance

; 5. Choose install directory page
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!define MUI_PAGE_CUSTOMFUNCTION_SHOW DirectoryShow
!insertmacro MUI_PAGE_DIRECTORY

; 6. Start menu shortcut page
!if "${STARTMENUFOLDER}" != ""
  !define MUI_PAGE_CUSTOMFUNCTION_PRE StartMenuPre
  !define MUI_STARTMENUPAGE_DEFAULTFOLDER "${STARTMENUFOLDER}"
!else
  !define MUI_PAGE_CUSTOMFUNCTION_PRE StartMenuPre
!endif
!insertmacro MUI_PAGE_STARTMENU Application $AppStartMenuFolder

; 7. Installation page
!define MUI_PAGE_CUSTOMFUNCTION_SHOW InstFilesShow
!insertmacro MUI_PAGE_INSTFILES

; 8. Finish page
;
; Don't auto jump to finish page after installation page,
; because the installation page has useful info that can be used debug any issues with the installer.
!define MUI_FINISHPAGE_NOAUTOCLOSE
; Use show readme button in the finish page as a button create a desktop shortcut
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(createDesktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcutIfNotPortable
; Show run app after installation.
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunMainBinary
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipIfPassive
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FinishShow
; Allow hooks to `!undef` or redefine the finish page defines above
!ifmacrodef NSIS_HOOK_PREFINISHPAGE
  !insertmacro NSIS_HOOK_PREFINISHPAGE
!endif
!insertmacro MUI_PAGE_FINISH



; ── HELIX dark mode ───────────────────────────────────────────────────────
; Technique after qutebrowser's production NSIS dark mode: immersive dark
; title bar + per-page Show callbacks with SetCtlColors/SetWindowTheme.
; Scrollbars are intentionally not themed (known NSIS limitation).

!macro HelixDarkGuiInitBody
  ${If} $DarkMode = 1
    System::Call 'uxtheme::#135(i1)' ; SetPreferredAppMode(AllowDark)
    System::Call 'dwmapi::DwmSetWindowAttribute(p$HWNDPARENT, i20, *i1, i4) i.r0' ; immersive dark title (20H1+)
    ${If} $0 != 0
      System::Call 'dwmapi::DwmSetWindowAttribute(p$HWNDPARENT, i19, *i1, i4)' ; fallback (19H1)
    ${EndIf}
    SetCtlColors $HWNDPARENT ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.Header.Image ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.Header.Background ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.Header.Text ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.Header.SubText ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.Button.Next '' ${DARK_BGCOLOR_0}
    System::Call 'uxtheme::SetWindowTheme(p$mui.Button.Next, w"DarkMode_Explorer", n)'
    SetCtlColors $mui.Button.Back '' ${DARK_BGCOLOR_0}
    System::Call 'uxtheme::SetWindowTheme(p$mui.Button.Back, w"DarkMode_Explorer", n)'
    SetCtlColors $mui.Button.Cancel '' ${DARK_BGCOLOR_0}
    System::Call 'uxtheme::SetWindowTheme(p$mui.Button.Cancel, w"DarkMode_Explorer", n)'
    SetCtlColors $mui.Branding.Text /BRANDING '' transparent
  ${EndIf}
!macroend

Function HelixDarkGuiInit
  !insertmacro HelixDarkGuiInitBody
FunctionEnd

Function un.HelixDarkGuiInit
  !insertmacro HelixDarkGuiInitBody
FunctionEnd

Function WelcomeShow
  ${If} $DarkMode = 1
    SetCtlColors $mui.WelcomePage ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.WelcomePage.Title ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.WelcomePage.Text ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
  ${EndIf}
FunctionEnd

Function DirectoryShow
  ${If} $DarkMode = 1
    SetCtlColors $mui.DirectoryPage ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.DirectoryPage.Text ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    System::Call 'uxtheme::SetWindowTheme(p$mui.DirectoryPage.DirectoryBox, w" ", w" ")'
    SetCtlColors $mui.DirectoryPage.DirectoryBox ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.DirectoryPage.Directory ${DARK_FGCOLOR} ${DARK_BGCOLOR_2}
    System::Call 'uxtheme::SetWindowTheme(p$mui.DirectoryPage.BrowseButton, w"DarkMode_Explorer", n)'
    SetCtlColors $mui.DirectoryPage.BrowseButton ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.DirectoryPage.SpaceRequired ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.DirectoryPage.SpaceAvailable ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
  ${EndIf}
FunctionEnd

Function InstFilesShow
  ${If} $DarkMode = 1
    SetCtlColors $mui.InstFilesPage ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    SetCtlColors $mui.InstFilesPage.Text ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
    System::Call 'uxtheme::SetWindowTheme(p$mui.InstFilesPage.ShowLogButton, w"DarkMode_Explorer", n)'
    SetCtlColors $mui.InstFilesPage.ShowLogButton ${DARK_FGCOLOR} ${DARK_BGCOLOR_2}
    System::Call 'uxtheme::SetWindowTheme(p$mui.InstFilesPage.Log, w"DarkMode_Explorer", n)'
    SendMessage $mui.InstFilesPage.Log ${LVM_SETBKCOLOR} 0 ${DARK_BGCOLOR_2}
    SendMessage $mui.InstFilesPage.Log ${LVM_SETTEXTCOLOR} 0 ${DARK_FGCOLOR}
    SendMessage $mui.InstFilesPage.Log ${LVM_SETTEXTBKCOLOR} 0 ${DARK_BGCOLOR_2}
  ${EndIf}
FunctionEnd

Function FinishShow
  ${If} $DarkMode = 1
    SetCtlColors $mui.FinishPage ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.FinishPage.Title ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    SetCtlColors $mui.FinishPage.Text ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    System::Call 'uxtheme::SetWindowTheme(p$mui.FinishPage.Run, w" ", w" ")'
    SetCtlColors $mui.FinishPage.Run ${DARK_FGCOLOR} ${DARK_BGCOLOR_1}
    System::Call 'uxtheme::SetWindowTheme(p$mui.FinishPage.ShowReadme, w" ", w" ")'
    SetCtlColors $mui.FinishPage.ShowReadme ${DARK_FGCOLOR} transparent
  ${EndIf}
FunctionEnd

; ── HELIX maintenance page ────────────────────────────────────────────────
; Replaces Tauri's two-option reinstall page. Shown only when a previous
; installation is detected (same detection as PageReinstall). Choices:
;   update    - install over the existing version (default)
;   repair    - run the previous uninstaller, then install fresh
;   uninstall - run the previous uninstaller, then exit (optional
;               delete-all-data wipes $APPDATA/$LOCALAPPDATA\${BUNDLEID})
;   portable  - install into a user-chosen folder with no shortcuts and
;               no registry entries (uninstaller file still written)

Function StartMenuPre
  ${If} $PortableMode = 1
    Abort
  ${EndIf}
  ${If} $PassiveMode = 1
    Abort
  ${EndIf}
FunctionEnd

Function CreateDesktopShortcutIfNotPortable
  ${If} $PortableMode != 1
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
FunctionEnd

Function PageMaintenanceUpdateSelection
  ${NSD_GetState} $MaintUpdateOption $MaintSelection
  ${If} $MaintSelection == ${BST_CHECKED}
    StrCpy $MaintPageCheck 1
    EnableWindow $MaintDeleteDataCheck 0
  ${Else}
    ${NSD_GetState} $MaintRepairOption $MaintSelection
    ${If} $MaintSelection == ${BST_CHECKED}
      StrCpy $MaintPageCheck 2
      EnableWindow $MaintDeleteDataCheck 0
    ${Else}
      ${NSD_GetState} $MaintUninstallOption $MaintSelection
      ${If} $MaintSelection == ${BST_CHECKED}
        StrCpy $MaintPageCheck 3
        EnableWindow $MaintDeleteDataCheck 1
      ${Else}
        StrCpy $MaintPageCheck 4
        EnableWindow $MaintDeleteDataCheck 0
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function PageMaintenance
  Call FindWixInstall
  ${If} $WixSearchResult != ""
    StrCpy $WixUninstallKey "$WixSearchResult"
    Goto maint_compare_version
  ${EndIf}

  ReadRegStr $ExistingUninstallKeyValue SHCTX "${UNINSTKEY}" ""
  ReadRegStr $ExistingUninstallString SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} "$ExistingUninstallKeyValue$ExistingUninstallString" == ""
    StrCpy $MaintNoPrevious 1
  ${EndIf}

  maint_compare_version:
  ${If} $WixUninstallKey != ""
    ReadRegStr $ExistingVersion HKLM "$WixUninstallKey" "DisplayVersion"
  ${Else}
    ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${EndIf}

  nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
  Pop $VersionCompareResult

  ${If} $MaintNoPrevious = 1
    StrCpy $MaintMessageText "${PRODUCTNAME} is not installed yet. Choose how to install:"
    !insertmacro MUI_HEADER_TEXT "$(maintFreshTitle)" "$(maintFreshSub)"
  ${ElseIf} $ExistingVersion != ""
    StrCpy $MaintMessageText "A previous version ($ExistingVersion) of ${PRODUCTNAME} is installed. Choose what to do:"
    !insertmacro MUI_HEADER_TEXT "$(alreadyInstalled)" "$(chooseMaintenanceOption)"
  ${Else}
    StrCpy $MaintMessageText "A previous version of ${PRODUCTNAME} is installed. Choose what to do:"
    !insertmacro MUI_HEADER_TEXT "$(alreadyInstalled)" "$(chooseMaintenanceOption)"
  ${EndIf}

  ${If} $PassiveMode = 1
    Call PageLeaveMaintenance
  ${Else}
    nsDialogs::Create 1018
    Pop $MaintDialog
    ${IfThen} $(^RTL) = 1 ${|} nsDialogs::SetRTL $(^RTL) ${|}

    ${NSD_CreateLabel} 0 0 100% 24u $MaintMessageText
    Pop $MaintLabel

    ${If} $MaintNoPrevious = 1
      StrCpy $MaintUpdateText "$(maintInstallNormal)"
    ${Else}
      StrCpy $MaintUpdateText "$(maintUpdate)"
    ${EndIf}
    ${NSD_CreateRadioButton} 30u 46u -30u 8u $MaintUpdateText
    Pop $MaintUpdateOption
    ${NSD_OnClick} $MaintUpdateOption PageMaintenanceUpdateSelection

    ${NSD_CreateRadioButton} 30u 64u -30u 8u "$(maintRepair)"
    Pop $MaintRepairOption
    ${NSD_OnClick} $MaintRepairOption PageMaintenanceUpdateSelection

    ${NSD_CreateRadioButton} 30u 82u -30u 8u "$(maintUninstall)"
    Pop $MaintUninstallOption
    ${NSD_OnClick} $MaintUninstallOption PageMaintenanceUpdateSelection

    ${NSD_CreateRadioButton} 30u 100u -30u 8u "$(maintPortable)"
    Pop $MaintPortableOption
    ${NSD_OnClick} $MaintPortableOption PageMaintenanceUpdateSelection

    ${If} $MaintNoPrevious = 1
      EnableWindow $MaintRepairOption 0
      EnableWindow $MaintUninstallOption 0
    ${EndIf}

    ${NSD_CreateCheckBox} 30u 122u -30u 8u "$(maintDeleteData)"
    Pop $MaintDeleteDataCheck
    EnableWindow $MaintDeleteDataCheck 0

    !if "${ALLOWDOWNGRADES}" == "false"
      ${IfThen} $VersionCompareResult = -1 ${|}
        EnableWindow $MaintUpdateOption 0
        EnableWindow $MaintRepairOption 0
        EnableWindow $MaintPortableOption 0
        StrCpy $MaintPageCheck 3
      ${|}
    !endif

    ${If} $MaintPageCheck = 3
      SendMessage $MaintUninstallOption ${BM_SETCHECK} ${BST_CHECKED} 0
      EnableWindow $MaintDeleteDataCheck 1
    ${ElseIf} $MaintPageCheck = 4
      SendMessage $MaintPortableOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${ElseIf} $MaintPageCheck = 2
      SendMessage $MaintRepairOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${Else}
      SendMessage $MaintUpdateOption ${BM_SETCHECK} ${BST_CHECKED} 0
    ${EndIf}

    ${If} $DarkMode = 1
      SetCtlColors $MaintDialog ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
      SetCtlColors $MaintLabel ${DARK_FGCOLOR} ${DARK_BGCOLOR_0}
      SetCtlColors $MaintUpdateOption ${DARK_FGCOLOR} transparent
      SetCtlColors $MaintRepairOption ${DARK_FGCOLOR} transparent
      SetCtlColors $MaintUninstallOption ${DARK_FGCOLOR} transparent
      SetCtlColors $MaintPortableOption ${DARK_FGCOLOR} transparent
      SetCtlColors $MaintDeleteDataCheck ${DARK_FGCOLOR} transparent
      System::Call 'uxtheme::SetWindowTheme(p$MaintUpdateOption, w" ", w" ")'
      System::Call 'uxtheme::SetWindowTheme(p$MaintRepairOption, w" ", w" ")'
      System::Call 'uxtheme::SetWindowTheme(p$MaintUninstallOption, w" ", w" ")'
      System::Call 'uxtheme::SetWindowTheme(p$MaintPortableOption, w" ", w" ")'
      System::Call 'uxtheme::SetWindowTheme(p$MaintDeleteDataCheck, w" ", w" ")'
    ${EndIf}

    ${NSD_SetFocus} $MaintUpdateOption
    nsDialogs::Show
  ${EndIf}
FunctionEnd

Function PageLeaveMaintenance
  ; Updater-driven runs never uninstall first and never show choices.
  ${If} $UpdateMode = 1
    StrCpy $MaintenanceMode "update"
    Goto maint_done
  ${EndIf}

  ${If} $PassiveMode = 1
    ${If} $WixUninstallKey != ""
      StrCpy $MaintenanceMode "repair"
      Goto maint_do_uninstall
    ${EndIf}
    StrCpy $MaintenanceMode "update"
    Goto maint_done
  ${EndIf}

  ${NSD_GetState} $MaintUpdateOption $MaintSelection
  ${If} $MaintSelection == ${BST_CHECKED}
    StrCpy $MaintenanceMode "update"
    Goto maint_done
  ${EndIf}
  ${NSD_GetState} $MaintRepairOption $MaintSelection
  ${If} $MaintSelection == ${BST_CHECKED}
    StrCpy $MaintenanceMode "repair"
    Goto maint_do_uninstall
  ${EndIf}
  ${NSD_GetState} $MaintPortableOption $MaintSelection
  ${If} $MaintSelection == ${BST_CHECKED}
    StrCpy $MaintenanceMode "portable"
    StrCpy $PortableMode 1
    Goto maint_done
  ${EndIf}

  ; Uninstall is the remaining option.
  StrCpy $MaintenanceMode "uninstall"
  ${NSD_GetState} $MaintDeleteDataCheck $MaintSelection
  ${If} $MaintSelection == ${BST_CHECKED}
    StrCpy $DeleteAllData 1
  ${EndIf}

  maint_do_uninstall:
    HideWindow
    ClearErrors

    ${If} $WixUninstallKey != ""
      ReadRegStr $UninstallCommand HKLM "$WixUninstallKey" "UninstallString"
      ExecWait '$UninstallCommand' $UninstallExitCode
    ${Else}
      Call GetPreviousInstallLocation
      ReadRegStr $UninstallCommand SHCTX "${UNINSTKEY}" "UninstallString"
      ${IfThen} $PassiveMode = 1 ${|} StrCpy $UninstallCommand "$UninstallCommand /P" ${|}
      StrCpy $UninstallCommand "$UninstallCommand _?=$PreviousInstallDir"
      ExecWait '$UninstallCommand' $UninstallExitCode
    ${EndIf}

    BringToFront

    ${IfThen} ${Errors} ${|} StrCpy $UninstallExitCode 2 ${|}

    ${If} $UninstallExitCode <> 0
    ${OrIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $WixUninstallKey != ""
      ${AndIf} $UninstallExitCode = 1602
        Abort
      ${EndIf}
      ${If} $UninstallExitCode = 1
        Abort
      ${EndIf}
      MessageBox MB_ICONEXCLAMATION "$(unableToUninstall)"
      Abort
    ${EndIf}

    ${If} $WixUninstallKey == ""
    ${AndIf} $PreviousInstallDir != ""
      Delete "$PreviousInstallDir\uninstall.exe"
      RMDir "$PreviousInstallDir"
    ${EndIf}

    ${If} $MaintenanceMode == "uninstall"
      ${If} $DeleteAllData = 1
        RMDir /r "$APPDATA\${BUNDLEID}"
        RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
      ${EndIf}
      Quit
    ${EndIf}

  maint_done:
FunctionEnd

Function RunMainBinary
  nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
FunctionEnd

; Uninstaller Pages
; 1. Confirm uninstall page
!include "pages\uninstall-confirm.nsh"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW un.ConfirmShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE un.ConfirmLeave
!define MUI_PAGE_CUSTOMFUNCTION_PRE un.SkipIfPassive
!insertmacro MUI_UNPAGE_CONFIRM

; 2. Uninstalling Page
!insertmacro MUI_UNPAGE_INSTFILES

;Languages
; PageReinstall reads the misspelled `choowHowToInstall` as a fallback, and makensis warns
; about a language string that is read but never set, so default it to an empty string for
; every language. This runs before the language files are included, so a custom language
; file that only defines the old spelling overrides the default and the fallback shows its
; text. `0` as the language id means the language inserted right above.
; TODO: remove the `choowHowToInstall` fallback in a future major version
{{#each languages}}
!insertmacro MUI_LANGUAGE "{{this}}"
LangString choowHowToInstall 0 ""
LangString maintUpdate 0 "Update / Upgrade - install this version over the existing installation"
LangString maintRepair 0 "Repair / Reinstall - uninstall the existing version, then install fresh"
LangString maintUninstall 0 "Uninstall - remove $(^Name) from this computer"
LangString maintPortable 0 "Portable - install into a folder you choose, without shortcuts or registry entries"
LangString maintDeleteData 0 "Also delete all app data (settings, library and downloads metadata)"
LangString maintInstallNormal 0 "Install - install $(^Name) normally (shortcuts and registry entries)"
LangString maintFreshTitle 0 "Install $(^Name)"
LangString maintFreshSub 0 "Choose how to install"
{{/each}}
!insertmacro MUI_RESERVEFILE_LANGDLL
{{#each language_files}}
  !include "{{this}}"
{{/each}}

Function .onInit
  StrCpy $MaintenanceMode "update"
  StrCpy $PortableMode 0
  StrCpy $DeleteAllData 0
  StrCpy $MaintPageCheck 1
  StrCpy $MaintNoPrevious 0

  ; HELIX dark-mode detection: high-contrast wins (stay light), else
  ; uxtheme ShouldAppsUseDarkMode (#132) with registry fallback.
  StrCpy $DarkMode 0
  ${If} ${IsHighContrastModeActive}
  ${Else}
    ClearErrors
    System::Call 'uxtheme::#132() i.r0'
    ${If} ${Errors}
      ReadRegDWORD $DarkMode HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" AppsUseLightTheme
      ${If} $DarkMode = 0
        StrCpy $DarkMode 1
      ${Else}
        StrCpy $DarkMode 0
      ${EndIf}
    ${Else}
      StrCpy $DarkMode $0
    ${EndIf}
  ${EndIf}
  ${GetParameters} $InstallerArgs
  ${GetOptions} $InstallerArgs "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $InstallerArgs "/NS" $NoShortcutMode
  ${IfNot} ${Errors}
    StrCpy $NoShortcutMode 1
  ${EndIf}

  ${GetOptions} $InstallerArgs "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  !if "${DISPLAYLANGUAGESELECTOR}" == "true"
    !insertmacro MUI_LANGDLL_DISPLAY
  !endif

  !insertmacro SetContext

  ${If} $INSTDIR != "${PLACEHOLDER_INSTALL_DIR}"
    ; Remember the install dir passed with `/D=`,
    ; `MULTIUSER_INIT` overwrites $INSTDIR when install mode is `both`
    StrCpy $CmdLineInstallDir $INSTDIR
  ${Else}
    ; Set default install location
    !if "${INSTALLMODE}" == "perMachine"
      ${If} ${RunningX64}
        !if "${ARCH}" == "x64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else if "${ARCH}" == "arm64"
          StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
        !else
          StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
        !endif
      ${Else}
        StrCpy $INSTDIR "$PROGRAMFILES\${PRODUCTNAME}"
      ${EndIf}
    !else if "${INSTALLMODE}" == "currentUser"
      StrCpy $INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
    !endif

    Call RestorePreviousInstallLocation
  ${EndIf}


  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_INIT
  !endif

  ; Abort downgrades if they are disabled, in the modes that skip the reinstall page choice:
  ; silent, passive and update
  !if "${ALLOWDOWNGRADES}" == "false"
  ${If} ${Silent}
  ${OrIf} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    ; Compare with the same installation the reinstall page would: a WiX one first
    Call FindWixInstall
    ${If} $WixSearchResult != ""
      ReadRegStr $ExistingVersion HKLM "$WixSearchResult" "DisplayVersion"
    ${Else}
      ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${EndIf}
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    ; If downgrading
    ${If} $VersionCompareResult = -1
      ${If} ${Silent}
        !insertmacro WriteErrorToConsole "$(silentDowngrades)"
      ${Else}
        MessageBox MB_ICONSTOP "$(silentDowngrades)"
      ${EndIf}
      Abort
    ${EndIf}
  ${EndIf}
  !endif
FunctionEnd

; Sections run in the order they are declared,
; so this has to stay above `Section Install`
!include "webview2.nsh"

; Size of the installation in KB and the amount of files and directories
; it contains, only the size is used but `${GetSize}` needs all three
Var InstalledSize
Var InstalledFileCount
Var InstalledDirCount

Section Install
  SetOutPath $INSTDIR

  !ifmacrodef NSIS_HOOK_PREINSTALL
    !insertmacro NSIS_HOOK_PREINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Copy main executable
  File "${MAINBINARYSRCPATH}"

  ; Copy resources
  {{#each resources_dirs}}
    CreateDirectory "$INSTDIR\\{{this}}"
  {{/each}}
  {{#each resources}}
    File /a "/oname={{this.[1]}}" "{{no-escape @key}}"
  {{/each}}

  ; Copy external binaries
  {{#each binaries}}
    File /a "/oname={{this}}" "{{no-escape @key}}"
  {{/each}}

  ${If} $PortableMode != 1
  ; Create file associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      {{#with (association-description association.description ext) as |description| ~}}
         !insertmacro APP_ASSOCIATE "{{ext}}" "{{or association.name ext}}" "{{description}}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0" "Open with ${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
      {{/with}}
    {{/each}}
  {{/each}}

  ; Register deep links
  {{#each deep_link_protocols as |protocol| ~}}
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "URL Protocol" ""
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}" "" "URL:${BUNDLEID} protocol"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
    WriteRegStr SHCTX "Software\Classes\\{{protocol}}\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  {{/each}}

  ${EndIf}

  ; Create uninstaller
  WriteUninstaller "$INSTDIR\uninstall.exe"

  ${If} $PortableMode != 1
  ; Save $INSTDIR in registry for future installations
  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR

  !if "${INSTALLMODE}" == "both"
    ; Save install mode to be selected by default for the next installation such as updating
    ; or when uninstalling
    WriteRegStr SHCTX "${UNINSTKEY}" $MultiUser.InstallMode 1
  !endif

  ; Remove old main binary if it doesn't match new main binary name
  ReadRegStr $OldMainBinaryName SHCTX "${UNINSTKEY}" "MainBinaryName"
  ${If} $OldMainBinaryName != ""
  ${AndIf} $OldMainBinaryName != "${MAINBINARYNAME}.exe"
    Delete "$INSTDIR\$OldMainBinaryName"
  ${EndIf}

  ; Save current MAINBINARYNAME for future updates
  WriteRegStr SHCTX "${UNINSTKEY}" "MainBinaryName" "${MAINBINARYNAME}.exe"

  ; Registry information for add/remove programs
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$\"$INSTDIR$\""
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" "1"
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" "1"

  ${GetSize} "$INSTDIR" "/M=uninstall.exe /S=0K /G=0" $InstalledSize $InstalledFileCount $InstalledDirCount
  IntOp $InstalledSize $InstalledSize + ${ESTIMATEDSIZE}
  IntFmt $InstalledSize "0x%08X" $InstalledSize
  WriteRegDWORD SHCTX "${UNINSTKEY}" "EstimatedSize" "$InstalledSize"

  !if "${HOMEPAGE}" != ""
    WriteRegStr SHCTX "${UNINSTKEY}" "URLInfoAbout" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "URLUpdateInfo" "${HOMEPAGE}"
    WriteRegStr SHCTX "${UNINSTKEY}" "HelpLink" "${HOMEPAGE}"
  !endif

  ${EndIf}

  ; Create start menu shortcut (not in portable mode)
  ${If} $PortableMode != 1
    !insertmacro MUI_STARTMENU_WRITE_BEGIN Application
      Call CreateOrUpdateStartMenuShortcut
    !insertmacro MUI_STARTMENU_WRITE_END
  ${EndIf}

  ; Create desktop shortcut for silent and passive installers
  ; because finish page will be skipped
  ${If} $PortableMode != 1
    ${If} $PassiveMode = 1
    ${OrIf} ${Silent}
      Call CreateOrUpdateDesktopShortcut
    ${EndIf}
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTINSTALL
    !insertmacro NSIS_HOOK_POSTINSTALL
  !endif

  ; Auto close this page for passive mode
  ${If} $PassiveMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

; Arguments passed with the `/ARGS` flag,
; forwarded to the app when it is started by the installer
Var LaunchArgs

Function .onInstSuccess
  ; Check for `/R` flag only in silent and passive installers because
  ; GUI installer has a toggle for the user to (re)start the app
  ${If} $PassiveMode = 1
  ${OrIf} ${Silent}
    ${GetParameters} $InstallerArgs
    ${GetOptions} $InstallerArgs "/R" $LaunchArgs
    ${IfNot} ${Errors}
      ${GetOptions} $InstallerArgs "/ARGS" $LaunchArgs
      nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" "$LaunchArgs"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro SetContext

  !if "${INSTALLMODE}" == "both"
    !insertmacro MULTIUSER_UNINIT
  !endif

  !insertmacro MUI_UNGETLANGUAGE

  ${un.GetParameters} $InstallerArgs
  ${GetOptions} $InstallerArgs "/P" $PassiveMode
  ${IfNot} ${Errors}
    StrCpy $PassiveMode 1
  ${EndIf}

  ${GetOptions} $InstallerArgs "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}

  ; Delete app data without user interaction (e.g. in silent or passive mode),
  ; also pre-checks the `Delete app data` check box in interactive mode
  ${GetOptions} $InstallerArgs "/DELETEAPPDATA" $DeleteAppDataCheckboxState
  ${IfNot} ${Errors}
    StrCpy $DeleteAppDataCheckboxState 1
  ${EndIf}
FunctionEnd

{{#if deep_link_protocols}}
; Command a deep link protocol is registered to open,
; used to check whether the protocol belongs to this app
Var DeepLinkCommand
{{/if}}

Section Uninstall

  !ifmacrodef NSIS_HOOK_PREUNINSTALL
    !insertmacro NSIS_HOOK_PREUNINSTALL
  !endif

  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Delete the app directory and its content from disk
  ; Copy main executable
  Delete "$INSTDIR\${MAINBINARYNAME}.exe"

  ; Delete resources
  {{#each resources}}
    Delete "$INSTDIR\\{{this.[1]}}"
  {{/each}}

  ; Delete external binaries
  {{#each binaries}}
    Delete "$INSTDIR\\{{this}}"
  {{/each}}

  ; Delete app associations
  {{#each file_associations as |association| ~}}
    {{#each association.ext as |ext| ~}}
      !insertmacro APP_UNASSOCIATE "{{ext}}" "{{or association.name ext}}"
    {{/each}}
  {{/each}}

  ; Delete deep links
  {{#each deep_link_protocols as |protocol| ~}}
    ReadRegStr $DeepLinkCommand SHCTX "Software\Classes\\{{protocol}}\shell\open\command" ""
    ${If} $DeepLinkCommand == "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
      DeleteRegKey SHCTX "Software\Classes\\{{protocol}}"
    ${EndIf}
  {{/each}}


  ; Delete uninstaller
  Delete "$INSTDIR\uninstall.exe"

  {{#each resources_ancestors}}
  RMDir /REBOOTOK "$INSTDIR\\{{this}}"
  {{/each}}
  RMDir "$INSTDIR"

  ; Remove shortcuts if not updating
  ${If} $UpdateMode <> 1
    !insertmacro DeleteAppUserModelId

    ; Remove start menu shortcut
    !insertmacro MUI_STARTMENU_GETFOLDER Application $AppStartMenuFolder
    !insertmacro IsShortcutTarget "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      RMDir "$SMPROGRAMS\$AppStartMenuFolder"
    ${EndIf}
    !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}

    ; Remove desktop shortcuts
    !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      !insertmacro UnpinShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
      Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}

  ; Remove registry information for add/remove programs
  !if "${INSTALLMODE}" == "both"
    DeleteRegKey SHCTX "${UNINSTKEY}"
  !else if "${INSTALLMODE}" == "perMachine"
    DeleteRegKey HKLM "${UNINSTKEY}"
  !else
    DeleteRegKey HKCU "${UNINSTKEY}"
  !endif

  ; Removes the Autostart entry for ${PRODUCTNAME} from the HKCU Run key if it exists.
  ; This ensures the program does not launch automatically after uninstallation if it exists.
  ; If it doesn't exist, it does nothing.
  ; We do this when not updating (to preserve the registry value on updates)
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${EndIf}

  ; Delete app data if the checkbox is selected
  ; and if not updating
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; Clear the install location $INSTDIR from registry
    DeleteRegKey SHCTX "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty SHCTX "${MANUKEY}"

    ; Clear the install language from registry
    DeleteRegValue HKCU "${MANUPRODUCTKEY}" "Installer Language"
    DeleteRegKey /ifempty HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"

    SetShellVarContext current
    RmDir /r "$APPDATA\${BUNDLEID}"
    RmDir /r "$LOCALAPPDATA\${BUNDLEID}"
  ${EndIf}

  !ifmacrodef NSIS_HOOK_POSTUNINSTALL
    !insertmacro NSIS_HOOK_POSTUNINSTALL
  !endif

  ; Auto close if passive mode or updating
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    SetAutoClose true
  ${EndIf}
SectionEnd

!if "${INSTALLMODE}" == "both"
Function SetMultiUserInstallLocation
  ; MultiUser defaults to the installer's Program Files folder. Use the app's
  ; architecture when a native x64 installer contains a 32-bit application.
  !if "${ARCH}" == "x86"
    ${If} $MultiUser.InstallMode == "AllUsers"
      StrCpy $INSTDIR "$PROGRAMFILES32\${PRODUCTNAME}"
    ${EndIf}
  !endif

  Call RestorePreviousInstallLocation
FunctionEnd
!endif

Function RestorePreviousInstallLocation
  ; Install dir passed with `/D=` takes precedence
  ${If} $CmdLineInstallDir != ""
    StrCpy $INSTDIR $CmdLineInstallDir
    Return
  ${EndIf}

  Call GetPreviousInstallLocation
  StrCmp $PreviousInstallDir "" +2 0
    StrCpy $INSTDIR $PreviousInstallDir
FunctionEnd

Function GetPreviousInstallLocation
  ; The registered uninstaller path does not depend on the publisher, which may
  ; have changed since the previous installation. Strip its surrounding quotes.
  ReadRegStr $PreviousInstallDir SHCTX "${UNINSTKEY}" "UninstallString"
  StrCpy $PreviousInstallDir $PreviousInstallDir -1 1
  ${GetParent} $PreviousInstallDir $PreviousInstallDir
FunctionEnd

Function Skip
  Abort
FunctionEnd

Function SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
Function un.SkipIfPassive
  ${IfThen} $PassiveMode = 1  ${|} Abort ${|}
FunctionEnd
