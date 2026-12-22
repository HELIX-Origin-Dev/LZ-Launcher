---
title: "Troubleshooting"
description: "Troubleshooting & FAQ"
slug: "user/troubleshooting"
category: "User"
weight: 6
---

# Troubleshooting & FAQ

---

## Downloads & Mirrors

### A mirror fails with "Quota exceeded" or "Rate limited"
Cloud hosts like Pixeldrain (free daily transfer cap) and MEGA enforce IP-based download quotas.
- **Automatic Fix**: Use **Smart Install**—the launcher marks the mirror as `quota` for the current session and automatically fails over to the next healthy mirror.
- **Manual Fix**: Open **Choose Mirror** and pick an alternative host (e.g., **Gofile**, **FileKnot**, **Transfaze**, **Anonzip**, or **Catbox**).
- **Optional Vault**: If you have a Pixeldrain API key, Gofile token, or FileKnot/Transfaze session cookie, add it in **Settings → Host Credentials Vault**.

### A host is missing from the mirror list
Hosts that require popup windows or interactive human verification (Buzzheavier, MediaFire, Vikingfile, and similar) are intentionally not supported: LZ Launcher resolves every download programmatically in-process and never opens child windows for downloads. Pick one of the supported mirrors (Pixeldrain, Gofile, FileKnot, Transfaze, Anonzip, Catbox, MEGA) instead. MEGA payloads are encrypted end-to-end, so MEGA downloads stream in-process via megajs rather than plain HTTP — still fully automatic, no popup windows.

### A split-part game failed partway through
Open **Choose Mirror**, locate the split archive group (e.g., `Part 1`–`Part 4`), and click **Install All Parts**. If one host fails on a specific part, try another host offering the same split set.

---

## Launching & Library

### Clicking Play launches the wrong executable (or says "No launchable file found")
Some archives bundle helper tools or nested folders. Open **Library → Properties → Set Executable** and select the game's primary binary (`.exe`, `.app`, `.sh`, `.AppImage`, or `index.html`).

### RPG Maker game says an RTP runtime is missing
The RTP check ships in a later release. For now, install the official Enterbrain/Degica RTP runtime the game asks for (the missing-runtime message usually names it, e.g. `RPGVXAce`) once on your system.

### Game cover images or catalog pages look stale
Open **Settings → Global Excluded Tags & Cache** and click **Clear Cache** (or **Sync Live Tags** to refresh the tag list from LewdZone).

---

## Android Games

On desktop builds, **Play** (or the APK action on the card) for `.apk` titles opens the containing folder so you can transfer the APK to a device; the Tauri Android shell installs APKs in-app via package-installer intents (compile-verified in CI, pending real-device verification).

---

## Reporting Issues

- **Broken Game Links on LewdZone**: use the **Report Broken Link** action on the game's page in the launcher (sign-in required for the report to post).
- **Launcher Bugs or Feature Requests**: Open an issue on [GitHub Issues](https://github.com/HELIX-Origin-Dev/lz-launcher/issues/new/choose).
- **Security Vulnerabilities**: Follow [SECURITY.md](https://github.com/HELIX-Origin-Dev/lz-launcher/blob/main/SECURITY.md) and use GitHub Private Vulnerability Reporting.

### LewdZone Service Community

<p>
  <a class="lz-discord-btn" href="https://discord.com/invite/yWuYPHM" target="_blank" rel="noopener noreferrer">
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z"/></svg>
    <span>Join Official LewdZone Discord</span>
  </a>
</p>

> **Important:** **LZ Launcher** is an independent third-party project and is **not associated with LewdZone at all**. **No support for LZ Launcher is provided in the official LewdZone Discord without their direct consent**—use [GitHub Issues](https://github.com/HELIX-Origin-Dev/lz-launcher/issues/new/choose) for all launcher support requests.
