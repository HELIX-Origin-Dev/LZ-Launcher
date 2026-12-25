---
title: "Getting Started"
description: "Getting Started & Installation"
slug: "user/getting-started"
category: "User"
weight: 1
---

# Getting Started & Installation

LZ Launcher works out of the box with **no account or sign-in required**. All storefront data is fetched directly from [LewdZone.com](https://lewdzone.com/), while your library, collections, and settings stay strictly on your own device. Signing in is optional and only unlocks community mirrors — and, as an age gate, it is also what lifts the SFW cover blur (signed-out sessions are always blurred, and clicking outside Settings while signed out takes you straight to the login section).

---

## System Requirements

| Platform | Minimum OS Version | Notes |
| --- | --- | --- |
| **Windows** | Windows 10 (64-bit) or Windows 11 | NSIS Setup or MSI installer, x64 and arm64 |
| **macOS** | macOS 15 Sequoia or newer | DMG installer, x64 and arm64 |
| **Linux** | Modern 64-bit distro (Ubuntu 22.04+, Fedora, Arch) | `.deb`, AppImage, or `.rpm` package, x64 and arm64 |
| **Android** | Android 8.0 (API 26)+ | APK or AAB from GitHub Releases (sideloads game `.apk`/`.apks`/`.xapk` bundles; no iOS build) |

---

## Installing the App

Download the latest release package for your platform from the [GitHub Releases](https://github.com/HELIX-Origin-Dev/LZ-Launcher/releases) page. Asset filenames are version-free:

### Windows

- **Setup Installer (Recommended)**: Run `lz-launcher-windows-x64-setup.exe` or `lz-launcher-windows-arm64-setup.exe`. It installs cleanly into your per-user local directory without requiring Administrator elevation and creates Start Menu and optional Desktop shortcuts.
- **MSI**: Run `lz-launcher-windows-x64.msi` (or the arm64 equivalent) for standard MSI deployment.
- Updates install in place over the existing copy; your settings, library, and downloads are preserved (the app identifier is stable across releases).

### macOS

- **DMG**: Open `lz-launcher-macos-x64.dmg` (or `lz-launcher-macos-arm64.dmg`), then drag LZ Launcher into your Applications folder.

### Linux

- **AppImage**: Mark executable (`chmod +x lz-launcher-linux-x64.AppImage` or `lz-launcher-linux-arm64.AppImage`) and run directly.
- **Debian / Ubuntu (`.deb`)**: Install with `sudo apt install ./lz-launcher-linux-x64.deb` (or the arm64 package).
- **RPM**: Install with `sudo dnf install ./lz-launcher-linux-x64.rpm` (or the arm64 package).

### Android

- **APK**: Install `lz-launcher-android.apk` from GitHub Releases (grant unknown-source install permission when installing games from the launcher). The `.aab` bundle is for Play submission.
- **Mobile Scope**: Mobile builds target **Android only** (no iOS release is produced because storefront games do not ship iOS builds).

---

## Where Your Files Are Stored

LZ Launcher stores its state in the Tauri per-user app-data directory for its stable identifier (`dev.helix.taurifier.lz-launcher-app-d2f1f6`) and **never clutters your `Documents` folder**:

| Operating System | App data (SQLite store, settings, library) | Games & Downloads (customizable) |
| --- | --- | --- |
| **Windows** | `%APPDATA%\dev.helix.taurifier.lz-launcher-app-d2f1f6\` | Your chosen downloads/library directories (defaults under `Documents` are never forced — set them in Settings) |
| **macOS** | `~/Library/Application Support/dev.helix.taurifier.lz-launcher-app-d2f1f6/` | Your chosen downloads/library directories |
| **Linux (XDG)** | `$XDG_DATA_HOME/dev.helix.taurifier.lz-launcher-app-d2f1f6/` (fallback `~/.local/share/...`) | Your chosen downloads/library directories |

> **Tip**: You can customize both the **Library Directory** and **Downloads Directory** at any time from **Settings → Storage & Extraction**. Paused and interrupted downloads persist as per-game sidecar records next to their payloads and restore after relaunch.

---

## First Launch Checklist

1. **Default Platform**: The storefront platform filter defaults to your operating system (derived automatically — PC/Mac/Linux/Android) and Smart Install prioritizes matching mirrors. You can change it anytime in **Settings → Storage & Extraction → Default Storefront Platform**.
2. **Adblocking is on by default**: The bundled adblock engine (EasyList + EasyPrivacy + HELIX rules) filters trackers and pop-unders in every webview session. There is nothing to configure.
3. **Optional sign-in**: Open **Settings** (account card at the top) to sign in with your LewdZone username/password. Signing in lifts the SFW age-gate blur and unlocks community mirrors; remembered credentials are AES-GCM encrypted at rest with an OS-keystore device key. Until you sign in, covers stay blurred and clicks outside Settings bounce you back to the login section.
4. **Optional Privacy Controls**: Set a **Launch Privacy PIN** in Settings if you share your device, and use the boss key (`Ctrl+Shift+B`) to instantly blur + hide to tray.
