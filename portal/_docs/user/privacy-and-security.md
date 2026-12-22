---
title: "Privacy, Adblocking & Customization"
description: "Privacy, Adblocking & Customization"
slug: "user/privacy-and-security"
category: "User"
weight: 5
---

# Privacy, Adblocking & Customization

LZ Launcher is designed from the ground up for privacy, safety against malicious file-host ads, and clean personalization.

---

## Built-In Adblocking

Every webview session in the desktop app is protected by the bundled adblock engine (the `taurifier-adblock` crate, compiled into the app by Taurifier):

- **Network-Level Filtering**: EasyList & EasyPrivacy rules plus the HELIX supplement target LewdZone ad scripts, Clickadu rotating domains, JuicyAds, ExoClick, PopAds, and file-host ad overlays.
- **Popup Killer**: Pop-under windows never spawn interactive download flows — downloads resolve programmatically in-process, so there is no popup surface to abuse.
- **External Navigation Blocked**: External URLs never open in your system browser from inside the app; only LewdZone, its auth domains, and the supported download hosts navigate in-app. Everything else is blocked.

---

## Privacy Controls

### SFW Age Gate (no toggle)

There is no SFW toggle. Cover blur is an **age/login gate**:

- While you are signed out, covers and screenshots are **always blurred**, and clicking any element outside the Settings page takes you straight to the login section at the top of Settings.
- Signing in lifts the blur. Signing out re-enables it immediately.
- The boss key (`Ctrl+Shift+B`) forces blur instantly regardless of sign-in state.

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

- **5 Accent Presets**: `Crimson`, `LZ Cyan`, `Violet`, `Emerald`, and `Amber` — flat swatches in the exact preset color; all buttons, active tabs, borders, badges, and progress bars update instantaneously via CSS custom properties.
- **View Modes**: Switch between **Grid View** and **Compact List View** in both **Catalog** and **Library**.

---

## LewdZone Account Sign-In

Signing in is optional and unlocks community mirrors (and lifts the SFW age gate). It lives at the top of the **Settings** page with **username/email + password** only:

- Credentials are sent directly to LewdZone's own Auth.js credentials endpoint. The persisted credential/session material is AES-GCM encrypted at rest with an OS-keystore device key — never plaintext, never logged — and there is no session-token import.
- The resulting session state lives in the app's local SQLite store under your per-user app-data directory, never in plaintext config files or logs.
- Optional username hint is kept locally so the sign-in form can remember who you are; the password itself only ever persists inside that encrypted vault.
- Google/Discord OAuth buttons are not offered: sign-in happens in-app with username/password (with a visible in-app sign-in window as fallback) until browser-session sync is available.
- Signing out clears the LewdZone session and immediately re-enables the SFW age gate.

---

## Download & Archive Safety Guarantees

- **High-Risk Artifact Screening**: Blocks unexpected standalone `.msi`, `.scr`, `.vbs`, `.bat`, `.ps1`, `.iso`, and `.lnk` payloads and flags suspiciously tiny `.exe` decoys when a large game archive is expected.
- **No Popup Downloads**: Every supported host resolves programmatically in-process. Hosts that need popup windows or interactive verification are excluded from the mirror list entirely.
- **No Auto-Execution**: Games are never executed automatically after download.
