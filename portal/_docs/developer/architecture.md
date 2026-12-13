---
title: "System Architecture"
description: "﻿ System Architecture"
slug: "developer/architecture"
category: "Developer"
weight: 7
---

﻿# System Architecture

LZ Launcher is structured around **strict modularity** and **single-source-of-truth shared logic** so the React renderer and Electron main process reuse the exact same types, host metadata, HTML parsers, and transfer token utilities without duplication.

---

## Repository Layout

```text
lz-launcher/
├── shared/                      # Runtime-agnostic TypeScript modules (Electron main + renderer)
│   ├── types.ts                 # Canonical domain types + LewdZoneAPI contract
│   ├── lewdzoneParser.ts        # Cheerio HTML parsers (Home, Catalog, GameDetail, Tags, XSS sanitization)
│   ├── transfer.ts              # /go/#t=v1 base64url decoder & revealed URL sanitizer
│   ├── hosts.ts                 # Cloud host registry (Tier 1 / Tier 2 metadata, allowed domains)
│   ├── tags.ts                  # Curated fallback catalog tags
│   ├── format.ts                # Bytes, ETA, playtime, slug & date formatters
│   └── platform.ts              # HostOS detection & platform filter mapping
├── electron/                    # Desktop Main & Preload processes (TypeScript -> dist-electron/)
│   ├── main.ts                  # Window lifecycle, System Tray, Boss Key, IPC handlers
│   ├── preload.ts               # Sandboxed contextBridge exposing window.lz
│   └── services/                # Modular backend services (downloads, adblock, saves, security, etc.)
├── src/                         # React 19 + Modular SCSS frontend (Vite -> dist/)
│   ├── main.tsx                 # App entry (ReactDOM render)
│   ├── context/                 # LauncherContext global state & IPC subscriptions
│   ├── styles/                  # _tokens.scss, _mixins.scss, _reset.scss, global.scss
│   ├── components/              # Shared UI primitives (ui/*) + layout/feature components
│   └── pages/                   # Dashboard, Catalog, GameDetail, Library, Downloads, Settings
├── build/                       # Tracked app icons (build/icons/) & macOS entitlements.mac.plist
├── scripts/                     # Modular ESM automation scripts (.mjs) + scripts/_common.mjs
├── docs/                        # mdBook documentation (user/*, developer/*, css/custom.css)
└── .github/workflows/           # CI (ci.yml), Multi-OS Signed Release (release.yml), Docs Pages (pages.yml)
```

---

## Layered Architecture & IPC Boundary

```mermaid
flowchart TB
    subgraph Renderer["Renderer Layer (src/)"]
        Pages["Pages & Components (*.tsx + *.module.scss)"]
        Ctx["LauncherContext (Global State + Toasts)"]
        Pages --> Ctx
    end

    Ctx -->|"window.lz (LewdZoneAPI)"| Runtime{"Runtime Detection"}

    subgraph Desktop["Electron Main Process (electron/)"]
        Preload["preload.ts (contextBridge, sandbox: true)"]
        IPC["ipcMain Handlers (main.ts)"]
        Services["Services: lewdzoneClient, transferResolver, hostResolvers, downloadManager, adblocker, extractor, saveManager, gameLauncher, security"]
        Preload --> IPC --> Services
    end

    Runtime -->|"Electron"| Preload

    SharedCore["shared/ (types, lewdzoneParser, transfer, hosts, format, platform)"]
    Services --> SharedCore
```

---

## The `window.lz` (`LewdZoneAPI`) Contract

All renderer-to-native interactions pass through the strongly typed `LewdZoneAPI` interface defined in `shared/types.ts` and exposed on `window.lz`:

| Namespace | Responsibilities |
| --- | --- |
| `window.lz.window` | Frameless window controls, safe external URL opening, web game windows, directory/executable pickers |
| `window.lz.store` | `getHome`, `getCatalog`, `getGameDetail`, `getTags`, `clearCache` |
| `window.lz.downloads` | Smart/Mirror/Split installs, Extra 1-click installs, Pause/Resume/Reorder/Cancel/Remove, live `onUpdate` push stream, Mirror Health |
| `window.lz.library` | Game list, running state, launch/stop, favorites, collections, save backup/restore, RPG Maker RTP check, local import, update check |
| `window.lz.settings` | Persistent OS-standard settings (`AppSettings`) |
| `window.lz.privacy` | Salted SHA-256 PIN management, Boss Key trigger & listeners |
| `window.lz.vault` | OS-encrypted (`safeStorage`) Host Credentials Vault summary/set/clear |
| `window.lz.system` | Host OS identification (`win32`, `darwin`, `linux`, `android`, `other`) |
| `window.lz.android` | Desktop ADB device discovery & APK sideloading for Android games |
| `window.lz.adblock` | Live AdShield counters & recent blocked telemetry stream |

---

## Key Architectural Principles

1. **Single Parser**: Renderer and Electron main both import `shared/lewdzoneParser.ts`; HTML selectors, extra-link classification, and changelog XSS sanitization are never duplicated.
2. **Desktop-Only Runtime**: `window.lz` is always provided by the Electron preload bridge; there is no mobile/Capacitor runtime.
3. **Fail-Safe Persistence**: All Electron JSON stores write atomically and live in OS-standard roaming/local app data directories (`electron/services/store.ts`), never polluting user `Documents`.
