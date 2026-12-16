---
title: "Privacy, AdShield & Customization"
description: "﻿ Privacy, AdShield & Customization"
slug: "user/privacy-and-security"
category: "User"
weight: 5
---

﻿# Privacy, AdShield & Customization

LZ Launcher is designed from the ground up for privacy, safety against malicious file-host ads, and clean personalization.

---

## Built-In AdShield

Every network session in the desktop app is protected by **AdShield**:

- **Network-Level Filtering**: Powered by EasyList & EasyPrivacy rules (`@ghostery/adblocker-electron`) combined with custom rules targeting LewdZone ad scripts, Clickadu rotating domains, JuicyAds, ExoClick, PopAds, and file-host ad overlays.
- **Popup Killer**: Blocks `window.open` pop-unders and stealth tab-spawning scripts automatically.
- **Navigation Domain Guard**: Prevents top-level redirect hijacking inside Safe Download Views so clicking a host download button cannot bounce you to scam sites.
- **Live Telemetry Counter**: Blocked-request, popup, and redirect counts are shown under **Settings → Built-In AdShield & Popup Blocker** and update live.

---

## Privacy Controls

### SFW Cover Blur
Enable **SFW Cover Blur** in **Settings → Appearance, Tray & Privacy** to blur all cover images and screenshots across Dashboard, Catalog, Detail, and Library until hovered — ideal for shared spaces or screen sharing.

### Launch Privacy PIN Lock
1. Open **Settings → Appearance, Tray & Privacy → Launch Privacy PIN**.
2. Enter a PIN of at least 4 characters. It is stored locally as a **salted PBKDF2 hash** (never in plaintext).
3. On subsequent launches—or whenever you click **Lock** in the title bar or tray menu—the launcher displays a full-screen lock overlay until your PIN is entered.

### Global Boss Key (`Ctrl+Shift+B`)
Press **`Ctrl+Shift+B`** (`Cmd+Shift+B` on macOS) from anywhere on your desktop to instantly:
- Enable **SFW Cover Blur**.
- Hide the window to the **System Tray** (or minimize it if tray mode is off).

---

## System Tray & Background Downloads

On desktop, LZ Launcher installs a System Tray icon with quick controls (**Show Launcher**, **Active Downloads**, **Toggle Cover Blur**, **Lock Now**, **Boss Key**, **Quit**):

- Enable **Minimize to Tray** in Settings to keep the launcher running quietly in the background.
- If downloads are actively running when you close the main window, the launcher automatically hides to the tray instead of interrupting your downloads.
- Receive native OS desktop notifications when a game finishes extracting and is ready to play.

---

## Theme Accent Presets & Layout

Customize the interface live with zero reload in **Settings → Appearance**:

- **5 Accent Presets**: `Crimson`, `LZ Cyan`, `Violet`, `Emerald`, and `Amber`—all buttons, active tabs, borders, badges, and progress bars update instantaneously via CSS custom properties.
- **View Modes**: Switch between **Grid View** and **Compact List View** in both **Catalog** and **Library**.

---

## LewdZone Account Sign-In

Signing in is optional and unlocks community mirrors. It happens on the **Profile** page with **username/email + password** only:

- Credentials are sent directly to LewdZone's own Auth.js credentials endpoint. The launcher **never stores your password** — there is no session-token import either.
- The resulting session cookie lives in the launcher's encrypted `persist:lz` partition (OS-backed encryption), never in plaintext config files or logs.
- Optional username hint is kept in the OS keystore (`safeStorage`) so the sign-in form can remember who you are — the password is never written anywhere.
- Signing out clears the LewdZone session cookie.

---

## Download & Archive Safety Guarantees

- **High-Risk Artifact Screening**: Blocks unexpected standalone `.msi`, `.scr`, `.vbs`, `.bat`, `.ps1`, `.iso`, and `.lnk` payloads and flags suspiciously tiny `.exe` decoys when a large game archive is expected.
- **Anti Zip-Slip Extraction**: Every archive entry extracted by the 7-Zip extractor (full `7z` preferred, bundled `7za` fallback) is verified to stay strictly inside the target game directory, and unsafe archive symlinks are rejected.
- **No Auto-Execution**: Games are never executed automatically after download or extraction.
