---
title: "LZ Launcher Documentation"
description: "Comprehensive user and developer documentation for LZ Launcher — cross-platform desktop storefront, multi-host download manager, and game library."
permalink: /
layout: docs
book: docs
modal: false
hero:
  eyebrow: HELIX Origin • Documentation
  title: "LZ Launcher"
  lead: "LZ Launcher (formerly LewdZone Launcher) is an open-source, cross-platform game storefront, multi-host download manager, and game library launcher built for LewdZone.com."
  actions:
    - label: "Getting Started & Installation"
      url: /user/getting-started/
      style: primary
    - label: GitHub Repository
      url: https://github.com/HELIX-Origin-Dev/lz-launcher
---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/assets/img/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="/assets/img/readme-banner-1280x320-light.png" />
    <img alt="LZ Launcher Banner" src="/assets/img/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

**LZ Launcher** is an open-source, cross-platform game storefront, multi-host download manager, and game library launcher built for [LewdZone.com](https://lewdzone.com/). It replaces ad-heavy transfer interstitials and fragmented cloud host workflows with a clean desktop interface — with optional LewdZone sign-in (username/password only; the password is never stored) to unlock community mirrors.

> **Live Documentation**: [https://lz-launcher.helix-origin.club/](https://lz-launcher.helix-origin.club/)  
> **Source Repository**: [HELIX-Origin-Dev/lz-launcher](https://github.com/HELIX-Origin-Dev/lz-launcher)

---

## Highlights

- **Dashboard**: library health, updates, downloads, and favorites at a glance, with quick actions, Continue Playing, and live storefront rails.
- **Smart Install**: ranked mirrors with automatic failover, live mirror health, checksum verification, and pause/resume that survives restarts.
- **Programmatic downloads**: every supported host resolves in-process (per-host plugins, token flows included) — no popup or child windows in the download flow, ever.
- **Library**: engine-aware launch-target detection, playtime tracking, collections, and local favorites.
- **Polished Game Detail**: historical version selector with per-version notes, screenshot gallery, read-only community comments, and related games.
- **Community & Requests**: browse LewdZone developer spotlights, blog posts, member profiles, and community game requests in-app.

---

## High-Level Architecture

```mermaid
flowchart LR
    UI["React 19 + Modular SCSS UI"] -->|"window.desktop API"| Bridge{"Taurifier Bridge (Tauri v2)"}
    Bridge -->|"Desktop (Win / macOS / Linux / Android)"| Rust["Rust Commands + SQLite Store (native webviews)"]
    Rust --> Shared["Shared Core (lewdzoneParser, transfer, hosts, tags)"]
    Rust --> Adblock["Bundled Adblock (EasyList + EasyPrivacy + HELIX rules)"]
    Rust --> DL["Two-Tier Download Engine + 7-Zip"]
    Shared --> LZ["LewdZone.com Catalog & /go/api.php"]
    DL --> Hosts["External Cloud Hosts (Tier 1 & Tier 2)"]
```

---

## Supported Platforms

| Platform | Package Formats | Game Execution & Key Capabilities |
| --- | --- | --- |
| **Windows** | NSIS Setup + MSI installers (x64 &amp; arm64) | Native `.exe` launch, HTML/Web games, CG folders, credentials vault, System Tray |
| **macOS** | DMG (x64 &amp; arm64) | Native `.app` launch via `open -W`, HTML/Web games, credentials vault |
| **Linux** | `.deb`, `.AppImage`, `.rpm` (x64 &amp; arm64) | Native ELF / `.sh` / `.AppImage` (`chmod +x`), HTML/Web games, XDG directories |
| **Android** | APK + AAB | Mobile storefront/library; sideloads game `.apk`/`.apks`/`.xapk` bundles (no iOS build) |

---

## Documentation Map

### User Guide

- **[Getting Started & Installation](/user/getting-started/)** — Installing on Windows, macOS, and Linux; OS data directories.
- **[Storefront & Discovery](/user/storefront-and-discovery/)** — Browsing 24,200+ titles, filters, include/exclude tags, screenshots, and Walkthroughs & Extras.
- **[Downloads, Mirrors & Cloud Hosts](/user/downloads-and-mirrors/)** — Smart Install failover, Tier 1 vs Tier 2 hosts, split archives, pause/resume, bandwidth limits, and Credentials Vault.
- **[Game Library & Saves](/user/library-and-saves/)** — Custom collections, playtime tracking, local imports, and in-place updates.
- **[Privacy, AdShield & Customization](/user/privacy-and-security/)** — Built-in adblocking, the SFW age gate, Launch PIN Lock, Boss Key, System Tray, live accent themes, and password-only account sign-in.
- **[Troubleshooting & FAQ](/user/troubleshooting/)** — Solutions for mirror limits, host resolver issues, RPG Maker RTP, and launch issues.

### Developer Guide

- **[System Architecture](/developer/architecture/)** — Module boundaries, `src/shared/` core, the `window.desktop` IPC contract, and shell-owned state.
- **[Local Setup & Modular Scripts](/developer/setup-and-scripts/)** — Environment setup and the `dev`/`build`/`tauri` commands.
- **[Scraping & Transfer Protocol](/developer/scraping-and-transfer-protocol/)** — `lewdzoneParser.ts`, `/go/#t=v1` decoding, `/go/api.php` state machine, and XSS sanitization.
- **[Download Engine & Host Resolvers](/developer/download-engine-and-hosts/)** — Extending Tier 1 & Tier 2 resolvers, throttling, queue scheduling, and 7-Zip extraction.
- **[UI Architecture & Modular SCSS](/developer/ui-and-modular-scss/)** — SCSS partials, live CSS variable theming, shared UI primitives, and responsive breakpoints.
- **[Cross-OS Security, Signing & Release CI](/developer/security-and-ci-release/)** — Tauri capability scoping, macOS signing, Windows Authenticode signing, and GitHub Actions workflows.

---

## Community & Disclaimer

<p>
  <a class="lz-discord-btn" href="https://discord.com/invite/yWuYPHM" target="_blank" rel="noopener noreferrer">
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z"/></svg>
    <span>Join Official LewdZone Discord</span>
  </a>
</p>

> **Non-Affiliation & Support Notice:** **LZ Launcher** is an independent third-party project and is **not associated with LewdZone at all**. The Discord link above is provided solely because this project provides a launcher for their service—**no support for LZ Launcher will be provided in the official LewdZone Discord without their direct consent**. For launcher issues or questions, please use [GitHub Issues](https://github.com/HELIX-Origin-Dev/lz-launcher/issues/new/choose).
