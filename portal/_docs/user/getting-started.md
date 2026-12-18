---
title: "Getting Started"
description: "Getting Started & Installation"
slug: "user/getting-started"
category: "User"
weight: 1
---

# Getting Started & Installation

LZ Launcher works out of the box with **no account or sign-in required**. All storefront data is fetched directly from [LewdZone.com](https://lewdzone.com/), while your library, collections, and settings stay strictly on your own device.

---

## System Requirements

| Platform | Minimum OS Version | Notes |
| --- | --- | --- |
| **Windows** | Windows 10 (64-bit) or Windows 11 | Per-user installer (no Administrator UAC required) |
| **macOS** | macOS 12 Monterey or newer | Source-build only (no prebuilt download — see below) |
| **Linux** | Modern 64-bit distro (Ubuntu 22.04+, Fedora, Arch) | AppImage or `.deb` package |
| **Android** | Android 8.0 (API 26)+ | Standalone Capacitor APK (sideloads game `.apk`/`.apks`/`.xapk` bundles natively; no iOS build) |

---

## Installing the App

Download the latest release package for your platform from the [GitHub Releases](https://github.com/HELIX-Origin-Dev/lz-launcher/releases) page.

### Windows
- **Setup Installer (Recommended)**: Run `LZ-Launcher-setup.exe` (x64) or `LZ-Launcher-setup-arm64.exe` (arm64). It installs cleanly into your per-user local directory without requiring Administrator elevation and creates Start Menu and optional Desktop shortcuts. Updates install in place over the existing copy; your settings, library, and downloads are preserved.

### macOS
- **Source-build only**: there is no prebuilt macOS download. Clone the repository, run `npm install`, then `npm run build` and `npm start` (or package locally with `npm run package`). The app is built from source on your own machine and runs unsigned/ad-hoc.

### Linux
- **AppImage**: Mark executable (`chmod +x lz-launcher-x86_64.AppImage` or `lz-launcher-aarch64.AppImage`) and run directly.
- **Debian / Ubuntu (`.deb`)**: Install with `sudo apt install ./lz-launcher_amd64.deb` (or `lz-launcher_arm64.deb`).
- **Portable tarball**: extract `lz-launcher-linux-x64.tar.gz` (or `lz-launcher-linux-arm64.tar.gz`) anywhere and run the `lz-launcher` binary.

### Android
- **Universal APK**: Install `lz-launcher-android.apk` from GitHub Releases (grant unknown-source install permission when installing games from the launcher).
- **App Drawer Integration (Opt-In)**: On the Settings tab under **Android App Drawer & Hidden Apps**, you can inspect your active Home Launcher (including Smart Launcher, Nova Launcher, Lawnchair, Niagara Launcher, Microsoft Launcher, Action Launcher, Samsung One UI Home, and stock Android launchers) and opt in to automatically open the launcher's Hidden Apps settings after each game APK install so installed games can be launched cleanly from inside LZ Launcher without cluttering your app drawer.
- **Mobile Scope**: Mobile builds target **Android only** (no iOS release is produced because storefront games do not ship iOS builds).

---

## Where Your Files Are Stored

LZ Launcher strictly follows each operating system's standard application data layout and **never clutters your `Documents` folder**.

| Operating System | Roaming Config & Metadata | Games, Downloads, Cache & Logs |
| --- | --- | --- |
| **Windows** | `%APPDATA%\HELIX Origin\LZ Launcher\` | `%LOCALAPPDATA%\HELIX Origin\LZ Launcher\{Games,Downloads,Cache,Logs}` |
| **macOS** | `~/Library/Application Support/HELIX Origin/LZ Launcher/` | same tree (`Games`, `Downloads`, `Cache`) under Application Support |
| **Linux (XDG)** | `$XDG_CONFIG_HOME/HELIX Origin/LZ Launcher/` | `$XDG_DATA_HOME/HELIX Origin/LZ Launcher/` & cache under the same app tree |

> **Tip**: You can customize both the **Library Directory** and **Downloads Directory** at any time from **Settings → Storage & Extraction**.

---

## First Launch Checklist

1. **Default Platform**: The launcher automatically detects your OS (`Windows`, `Mac`, or `Linux`) and prioritizes matching mirrors for **Smart Install**. You can change your preferred platform filter anytime in **Settings**.
2. **AdShield Verification**: AdShield is active immediately — check the blocked-request counters under **Settings → Built-In AdShield & Popup Blocker** to confirm it is filtering trackers and pop-unders.
3. **Optional Privacy Controls**: If you share your device or stream, open **Settings → Appearance, Tray & Privacy** to enable **SFW Cover Blur** or set a **Launch Privacy PIN**.
