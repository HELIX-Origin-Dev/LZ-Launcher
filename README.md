<p align="center">
  <img src=".github/branding/banners/readme-banner-1280x320.png" alt="LZ Launcher Banner" width="100%" />
</p>

# LZ Launcher

<p>
  <a href="https://github.com/HELIX-Origin-Dev/lz-launcher/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/lz-launcher/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://lz-launcher.helix-origin.club/"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/lz-launcher/pages.yml?branch=main&amp;label=Docs&amp;style=plastic&amp;labelColor=090b12" alt="Docs" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/lz-launcher/releases"><img src="https://img.shields.io/github/v/release/HELIX-Origin-Dev/lz-launcher?display_name=tag&amp;label=Release&amp;style=plastic&amp;labelColor=090b12&amp;color=f43f5e" alt="Release" height="22" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-38bdf8?style=plastic&amp;labelColor=090b12" alt="License: MIT" height="22" /></a>
  <a href="https://discord.com/invite/yWuYPHM"><img src="https://img.shields.io/badge/LewdZone%20Discord-Community-5865F2?style=plastic&amp;labelColor=090b12&amp;logo=discord&amp;logoColor=white" alt="LewdZone Official Discord" height="22" /></a>
</p>

A clean, modern desktop game storefront, multi-host download manager, and game library launcher powered by [LewdZone.com](https://lewdzone.com/) — with zero accounts required, automated transfer link handling, built-in AdShield protection, automatic archive extraction, and engine-aware launching.

## Features

- **Dashboard Command Center**: Library health, available updates, active downloads, favorites, library storage, and store-cache stats at a glance, with a Featured Spotlight hero, quick actions, Continue Playing, live downloads, community shortcuts, and Popular / Recently Updated / New Releases rails (the former Discover page is merged in here). Back from any game restores your exact list page, sort, and scroll position.
- **Community Discovery**: In-app Developers, Member Lists, Blog & News, a filterable A–Z Index, and the LewdZone Leaderboard with the full points rules table.
- **LewdZone Profiles & Session Login**: Optional sign-in with username/password **or** an imported browser session token, unlocking community mirrors plus Favorites, History, Lists, and Notifications in the Profile view.
- **Update Center**: Review available updates, install now through save-preserving Smart Install, or schedule for later — due updates only notify, never install silently, and never touch a running game.
- **Clean Desktop Storefront**: Browse LewdZone's 24,000+ game catalog with a polished dark storefront UI, full-res screenshot lightbox galleries, ratings, changelogs, and 1-click SFW cover blur. Game archives extract with the fullest available 7-Zip (Settings can download the official portable build for RAR/full-format support; bundled `7za` remains the fallback).
- **Full Catalog Filtering**: Search by keyword, Platform (`Windows`, `macOS`, `Linux`, `Android`), Engine (`Ren'Py`, `RPG Maker`, `Unity`, `Unreal Engine`, `HTML`, `Wolf RPG`, `Godot`, `Flash`), Status (`Finished`, `Ongoing`, `Demo`, `Onhold`, `Abandoned`), Sort order, and Include/Exclude Tags.
- **Automated Transfer Resolution**: Decodes LewdZone `/go/#t=v1...` tokens and resolves destination URLs directly via `POST /go/api.php` — avoiding dodgy pop-under interstitial pages entirely and automatically sanitizing malformed `\r` / MEGA `/aff/...` URL artifacts.
- **Two-Tier Multi-Host Download Engine**:
  - **Tier 1 (Native Automated Streaming)**: Direct Node.js streaming downloads with speed/ETA tracking, automatic mirror failover, and cryptographic integrity verification for **Pixeldrain** (REST API + SHA-256), **Gofile** (REST API + MD5), **MEGA** (`megajs`), **Anonzip** (SHA-256), **Catbox**, **FileKnot**, and **Transfaze**.
  - **Tier 2 (Ad-Blocked Safe Download View)**: Hosts gated by Cloudflare Turnstile or human checks (**Buzzheavier**, **MediaFire**, **Vikingfile**, **AkiraBox**, **DataNodes**, **Workupload**, **UploadHaven**, **UploadNow**, **Mixdrop**) open inside a strictly ad-blocked, popup-killed Electron modal whose `will-download` stream feeds straight into the native Download Manager.
- **Built-In AdShield**: Multi-layer Electron ad & popup blocker combining `@ghostery/adblocker-electron` (EasyList + EasyPrivacy), custom LewdZone & file-host blocklists, hard pop-under kill (`setWindowOpenHandler -> deny`), and top-level navigation domain guards.
- **Full Cross-Platform Desktop Support (Windows, macOS, Linux & Web)**:
  - Native desktop builds for **Windows** (`.exe`/`.bat`), **macOS** (`.app`/`.dmg`/`.sh` with native `hiddenInset` titlebar chrome), and **Linux** (`.AppImage`/`.sh`/`.x86_64`/ELF binaries with automatic `chmod +x` permission restoration).
  - First-class **Android game (`.apk`)** download management & **1-click ADB sideloading** (`electron/services/androidBridge.ts`) to connected phones, tablets, or emulators (Waydroid, BlueStacks, WSA) — plus **CG Pack** and ad-blocked **Web/HTML** game launching!
  - Multi-platform **Smart Install selector** on every game page so you can download builds for your current OS or any other LewdZone platform cleanly.

## Architecture

Built with a **fully modular** codebase and **Modular SCSS** (`*.module.scss` + shared `_tokens.scss` / `_mixins.scss`):

```text
lz-launcher/
├── scripts/                  # Modular ESM (.mjs) build, dev, check, setup & clean scripts (+ _common.mjs)
├── shared/                   # Shared TypeScript models, host registry, tags, formatters
├── electron/
│   ├── main.ts               # Frameless window lifecycle & typed IPC handlers
│   ├── preload.ts            # Typed contextBridge API (window.lz)
│   └── services/
│       ├── lewdzoneClient.ts # HTML catalog/detail fetcher & Cheerio parsers with TTL cache
│       ├── transferResolver.ts # /go/#t=v1 token decoder & /go/api.php client
│       ├── hostResolvers.ts  # Tier 1 native cloud-host resolvers & mirror ranker
│       ├── interactiveDownload.ts # Tier 2 ad-blocked Safe Download View modal
│       ├── adblocker.ts      # Multi-layer EasyList + custom blocklist + popup killer
│       ├── downloadManager.ts # Queue, streaming, failover, SHA-256/MD5 & install pipeline
│       ├── extractor.ts      # 7-Zip extraction (full 7z preferred, bundled 7za fallback) + anti Zip-Slip verification
│       ├── gameLauncher.ts   # Engine-aware executable discovery, launch & playtime tracker
│       ├── httpUtils.ts      # Shared HTTP/cookie/filename/security utilities
│       └── store.ts          # Persistent local Library & Settings JSON store
└── src/
    ├── styles/               # Modular SCSS design tokens, mixins, reset
    ├── context/              # Centralized LauncherContext state & IPC subscriptions
    ├── components/           # Reusable UI primitives (ui/) & storefront components
    └── pages/                # Dashboard, Catalog, GameDetail, Library, Downloads, Settings
```

## Getting Started

### Prerequisites
- Node.js 20+ (`npm`)
- Windows 10/11 (primary target; macOS/Linux compatible for browsing & downloads)

### Install & Run

```bash
npm install
npm run setup::electron
npm run dev::start
```

### Build, Check & Packaging Commands

All `package.json` commands follow `primary::secondary::trinary` naming and delegate to modular `.mjs` scripts in `scripts/` (sharing logging, timing, and binary checks via `scripts/_common.mjs`):

```bash
npm run check::type            # Typecheck renderer + Electron
npm run check::live            # Live integration smoke test against LewdZone & Pixeldrain
npm run build::all             # Compile Electron (dist-electron/) + Vite Modular SCSS (dist/)
npm run start::prod            # Launch compiled production build
npm run build::package::win    # Build Windows NSIS + Portable via electron-builder
npm run build::package::mac    # Build macOS DMG + ZIP via electron-builder
npm run build::package::linux  # Build Linux AppImage + DEB via electron-builder
npm run build::package::all     # Build all desktop targets
npm run clean::dist             # Clean dist/, dist-electron/, release/
```

## Documentation

Full modular **User Guide** and **Developer Guide** documentation lives in [`portal/_docs/`](./portal/_docs/) (Obsidian-theme site in `portal/`) and publishes to **[lz-launcher.helix-origin.club](https://lz-launcher.helix-origin.club/)**.

## Community & Disclaimer

This is an independent, open-source third-party desktop client built to provide a clean, ad-safe interface for browsing public pages on LewdZone.com. It is **not associated with or endorsed by LewdZone**. Please support indie game developers directly via their official links (Patreon, Itch.io, Steam, etc.) shown on every game page.

<p>
  <a href="https://discord.com/invite/yWuYPHM"><img src="https://img.shields.io/badge/Join%20LewdZone%20Discord-Official%20Server-5865F2?style=plastic&amp;labelColor=090b12&amp;logo=discord&amp;logoColor=white" alt="Join Official LewdZone Discord" height="22" /></a>
</p>

> **Support Notice:** We are not associated with LewdZone at all, and **no support for LZ Launcher will be provided in the official LewdZone Discord without their direct consent**. The invite link above is included solely because this project provides a launcher for their service. For launcher bugs, questions, or feature requests, please use [GitHub Issues](https://github.com/HELIX-Origin-Dev/lz-launcher/issues/new/choose).
