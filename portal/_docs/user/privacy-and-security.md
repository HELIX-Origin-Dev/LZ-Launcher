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
- **Live Telemetry Counter**: View blocked requests, popups, and redirects in the top bar pill or **Settings → AdShield**.

---

## Privacy Controls

### SFW Cover Blur
Toggle **Blur On / Off** directly from the top bar (or **Settings → Privacy**) to blur all cover images across Dashboard, Catalog, Community, Detail, Profile, and Library—ideal for shared spaces or screen sharing.

### Launch Privacy PIN Lock
1. Open **Settings → Privacy & Security → Launch Privacy PIN**.
2. Enter a 4–16 character PIN. It is stored locally as a **salted SHA-256 hash** (never in plaintext).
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

Signing in is optional and unlocks community mirrors plus favorite/profile sync. Two methods are available on **Profile** and in **Settings → LewdZone Account & Profile**:

1. **Username/email + password**: sent directly to LewdZone's own Auth.js credentials endpoint. The launcher never writes your password to disk.
2. **Browser session token** (optional, if you prefer not to type your password into the app):
   - Sign in to `lewdzone.com` in your normal browser.
   - Click **Open session.json** in the launcher to open `https://lewdzone.com/api/auth/session` and confirm you are logged in.
   - In that browser's DevTools → **Application** (Chrome/Edge) or **Storage** (Firefox) → **Cookies** → `https://lewdzone.com`, copy the **value** of `__Secure-authjs.session-token`.
   - Paste it into the session-token field and choose **Save Session**. The launcher verifies it against `/api/auth/session` before accepting it and rejects expired or incomplete tokens.

Session-token security notes:

- The token is stored only in the launcher's encrypted `persist:lz` cookie partition (OS-backed encryption), never in plaintext config files, logs, or toast messages.
- The `id` field inside the session JSON is your **account ID**, not a credential. Pasting it cannot sign you in, which is why the cookie value is required.
- Signing out of the launcher clears the imported session cookie along with the rest of the LewdZone session.

---

## Download & Archive Safety Guarantees

- **High-Risk Artifact Screening**: Blocks unexpected standalone `.msi`, `.scr`, `.vbs`, `.bat`, `.ps1`, `.iso`, and `.lnk` payloads and flags suspiciously tiny `.exe` decoys when a large game archive is expected.
- **Anti Zip-Slip Extraction**: Every archive entry extracted by the 7-Zip extractor (full `7z` preferred, bundled `7za` fallback) is verified to stay strictly inside the target game directory, and unsafe archive symlinks are rejected.
- **No Auto-Execution**: Games are never executed automatically after download or extraction.
