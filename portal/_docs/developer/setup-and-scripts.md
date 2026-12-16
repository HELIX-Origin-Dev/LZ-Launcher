---
title: "Local Setup & Modular Scripts"
description: "Local Setup & Modular Scripts"
slug: "developer/setup-and-scripts"
category: "Developer"
weight: 8
---

## Prerequisites

- **Node.js LTS** (CI runs `lts/*`; local dev on any current LTS works)
- **npm** (use `npm.cmd` in Windows PowerShell if script execution policy restricts `npm.ps1`)

---

## Quick Start

```bash
# 1. Install dependencies (executes the committed lockfile)
npm install

# 2. Electron 45+ no longer downloads its binary on install:
npx install-electron

# 3. Start the dev stack (Vite renderer + Electron, HMR)
npm run dev
```

On an already-open shell where stale npm env vars break per-project caches, prefix npm commands with `set NPM_CONFIG_CACHE= && set NPM_CONFIG_PREFIX= &&` (cmd) or the PowerShell equivalent.

---

## Modular `scripts/` Architecture

Every `package.json` command is a thin alias over a focused ESM module under `scripts/`, sharing scoped logging, timing, and direct JS-bin resolution in `scripts/_common.mjs` (never `shell: true`):

```text
scripts/
├── _common.mjs                 # Logger, phase banners, dry-run, bin resolution, runPhaseScript
├── build/
│   ├── all.mjs                 # renderer → electron → package → installer (guarded order)
│   ├── renderer.mjs            # Vite production renderer bundle → dist/
│   ├── electron.mjs            # esbuild bundle main+preload → dist-electron/
│   ├── package.mjs             # Custom packager (asar + Electron binary, resedit icon stamp, fuses)
│   └── installer.mjs           # NSIS engine + Setup shell + single-file launcher exe
├── check/
│   ├── typecheck.mjs           # Both tsconfigs (renderer+shared, electron+shared)
│   ├── lint.mjs                # ESLint over src + scripts, --max-warnings=0
│   ├── parser-fixtures.mjs     # Manual lane: parser vs gzipped live-site captures
│   └── cdp-smoke.mjs           # Local CDP lane: boots the app, walks all pages (npm run check:cdp)
├── dev/
│   ├── start.mjs               # Dev stack orchestration
│   └── electron.mjs            # Launch Electron (dev server or --prod)
└── clean/
    └── dist.mjs                # Remove generated output only (dist/, dist-electron/, build/app, build/installer)
```

---

## Command Reference

| Command | Script Target | Purpose |
| --- | --- | --- |
| `npm run dev` | `scripts/dev/start.mjs` | Full dev stack (Vite HMR + Electron) |
| `npm run build` | `scripts/build/all.mjs --no-package` | Renderer + Electron bundles only |
| `npm run start` | `scripts/dev/electron.mjs --prod` | Launch the built (unpacked) app |
| `npm run package` | `scripts/build/all.mjs` | Full pipeline: build → package → signed-capable Windows installer |
| `npm run clean` | `scripts/clean/dist.mjs` | Remove generated outputs |
| `npm run check:cdp` | `scripts/check/cdp-smoke.mjs` | Boot + walk every page over CDP (local only, needs a display) |

Direct lanes: `node scripts/check/typecheck.mjs`, `node scripts/check/lint.mjs`, `node scripts/build/package.mjs --target=win|mac|linux`, `node scripts/build/installer.mjs [--sign]`.

Packaging is **host-native only** (no cross-packaging): Windows builds produce the unpacked payload + Setup installer; Linux builds add `.deb`/AppImage/tarball; macOS builds produce the `.app` bundle + DMG when run on a Mac (releases are source-build only there). Pass `--dry-run` to any build script to print its plan without changing anything.
