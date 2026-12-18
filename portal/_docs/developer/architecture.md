---
title: "Architecture"
description: "System Architecture"
slug: "developer/architecture"
category: "Developer"
weight: 7
---

# System Architecture

LZ Launcher is structured around **strict modularity** and **single-source-of-truth shared logic** so the React renderer and Electron main process reuse the exact same types, host metadata, HTML parsers, and transfer token utilities without duplication.

---

## Repository Layout

```text
lz-launcher/
├── src/
│   ├── shared/                    # Isomorphic TypeScript (main + renderer)
│   │   ├── types.ts               # Canonical domain types
│   │   ├── ipc.ts                 # Channel registry + `window.desktop` bridge contract
│   │   ├── lewdzoneParser.ts      # Cheerio HTML parsers (Home, Catalog, GameDetail, Tags, XSS sanitization)
│   │   ├── transfer.ts            # /go/#t=v1 base64url decoder & revealed URL sanitizer
│   │   ├── hosts.ts               # Cloud host registry (direct native resolvers; popup hosts excluded)
│   │   ├── gameSummary.ts         # GameSummary normalization boundary
│   │   ├── tags.ts                # Curated fallback catalog tags
│   │   ├── format.ts              # Bytes, ETA, playtime, slug & date formatters
│   │   ├── links.ts               # Community/discord link constants
│   │   └── platform.ts            # HostOS detection & platform filter mapping
│   ├── main/
│   │   ├── index.ts               # Lifecycle, tray, boss key, composition root
│   │   ├── platform/              # Per-OS adapters (windows/macos/linux + types/common)
│   │   └── services/              # store, auth, client, downloads, extractor, vault, adblocker, …
│   ├── preload/index.ts           # Sandboxed contextBridge (inlined channel constants)
│   └── renderer/                  # React 19 + Modular SCSS (Vite → dist/)
│       ├── App.tsx                # Shell: titlebar, desktop dock / 5-tab mobile dock, routing, lock screen
│       ├── platform/              # Capacitor native plugins + Android DesktopBridge implementation
│       ├── components/            # GameCard/GameCover + ui primitives (Button/Badge/Modal/EmptyState)
│       ├── pages/                 # Dashboard, Catalog, GameDetail, Library, Downloads, Settings, Profile
│       └── styles/                # _tokens.scss + global.scss
├── android/                       # Capacitor Android host (`HelixSecureStorage`, `HelixSafeBrowser`, `HelixAndroidGames`)
├── scripts/                       # Modular ESM build/check/dev scripts + _common.mjs kernel
├── portal/                        # Documentation site (this site's source)
└── build/icons/                   # Tracked branding-kit icons stamped at packaging
```

Main and preload are **bundled to single files** with esbuild (`scripts/build/electron.mjs`) for cold-start speed; typechecking stays with `tsc`. Platform-specific behavior lives only in `src/main/platform/` adapters — services call `getPlatform()`, never `process.platform`.

---

## Layered Architecture & IPC Boundary

```mermaid
flowchart TB
    subgraph Renderer["Renderer (src/renderer)"]
        Pages["Pages & Components (*.tsx + *.module.scss)"]
        App["App shell (route state, live subscriptions)"]
        Pages --> App
    end

    App -->|"window.desktop (DesktopBridge)"| Preload["preload (contextBridge, sandbox: true)"]

    subgraph Desktop["Electron Main (src/main)"]
        IPC["ipcHandlers (services/ipcHandlers.ts)"]
        Services["Services: lewdzoneClient, transferResolver, hostResolvers, downloadManager, extractor, adblocker, gameLauncher, store, authService, credentialsVault"]
        IPC --> Services
    end

    Preload --> IPC

    SharedCore["src/shared/ (types, ipc, lewdzoneParser, transfer, hosts, format, platform)"]
    Services --> SharedCore
    Pages --> SharedCore
```

App state lives in the shell (`App.tsx`): it owns the route, settings, library, downloads, auth, and running-games state, subscribes to the main-process push feeds, and passes narrow props to pages. There is no context provider and no router dependency — the route is a typed value.

---

## The `window.desktop` (`DesktopBridge`) Contract

All renderer-to-native interactions pass through the typed `DesktopBridge` interface in `src/shared/ipc.ts`, exposed on `window.desktop`. Channel names live in one registry (`IpcChannel`); the preload inlines a mirror of the constants (a sandboxed preload cannot require `../shared`). Every method is a promise; `on*` methods are subscriptions returning an unsubscribe.

| Namespace | Responsibilities |
| --- | --- |
| `app` | App info, safe external open, quit |
| `window` | Caption controls, maximized state, ad-blocked web games, open folder, directory/executable pickers |
| `store` | `getHome`, `getCatalog`, `getGameDetail`, `getTags`, quick search, version notes, game stats/comments, community fetchers, cache clear/stats |
| `sevenzip` | Managed full-7-Zip status/download + progress feed |
| `auth` | Password sign-in state, session refresh, credentials login, logout, state-change feed |
| `downloads` | Smart/mirror/split installs, pause/resume/reorder/cancel/remove, clear finished, mirror health, live update feed |
| `library` | List/running state, launch/stop, favorites, collections CRUD, uninstall, local import, update check, update/collections/running feeds |
| `system` | Host OS identification |
| `settings` | Persistent settings get/update (AdShield toggle + queue pump side-effects in main) |
| `privacy` | PIN set/verify/clear/has, boss-key trigger, boss-key & lock-request feeds |
| `vault` | OS-encrypted host credential summary/set/clear |
| `adblock` | Live AdShield stats, reset, stats feed |

Deferred sections (save manager, mod installer, Android ADB, remote profile collections/comments/reviews) have **no bridge channels yet** — they land with their sections.

---

## Key Architectural Principles

1. **Single Parser**: Renderer and Electron main both import `src/shared/lewdzoneParser.ts`; HTML selectors, extra-link classification, and changelog XSS sanitization are never duplicated. Regression-checked against gzipped live captures (`scripts/check/parser-fixtures.mjs`).
2. **Desktop-Only Runtime**: `window.desktop` is provided by the Electron preload bridge; the renderer also renders in a plain browser (bridge calls no-op) for preview, but all native features require Electron.
3. **Fail-Safe Persistence**: JSON stores write atomically (tmp + rename) into per-OS adapter directories (roaming config vs local data on Windows), never polluting user `Documents`. Secrets live in the OS keystore via async `safeStorage` or memory-only when encryption is unavailable.
4. **Deferred Heavy Init**: The window appears from in-memory defaults; store/vault/cache/AdShield-engine hydration happens in the background and broadcasts completion. Cold-start budget is measured by the CDP smoke lane.
