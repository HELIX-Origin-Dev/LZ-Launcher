---
title: "Local Setup & Modular Scripts"
description: ""
slug: "developer/setup-and-scripts"
category: "Developer"
weight: 8
---

---

## Prerequisites

- **Node.js 20+** (tested through Node 26; CI runs Node 26 LTS)
- **npm** (use `npm.cmd` in Windows PowerShell if script execution policy restricts `npm.ps1`)

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Verify or repair the Electron runtime binary (handles Node 26 / postinstall quirks)
npm run setup::electron

# 3. Start Vite HMR + Electron dev stack
npm run dev::start
```

---

## Modular `scripts/` Architecture

Every `package.json` command delegates to a focused ESM module under `scripts/` sharing unified colored banners, timestamps, timing metrics, and binary resolution in `scripts/_common.mjs`:

```text
scripts/
├── _common.mjs                # Shared logger, banners, direct Node bin resolver, 7za Electron repair
├── assets/
│   └── generate-icons.mjs     # Generates 11 PNG sizes + multi-frame Windows icon.ico from site favicon
├── build/
│   ├── all.mjs                # Electron TypeScript + Vite Modular SCSS production build
│   ├── electron.mjs           # Compile electron/ + shared/ -> dist-electron/
│   ├── renderer.mjs           # Bundle src/ -> dist/ via Vite
│   └── package.mjs            # electron-builder packaging (--target=win|mac|linux|all)
├── check/
│   ├── typecheck.mjs          # Dual tsconfig verification (renderer + Electron)
│   └── live-smoke.mjs         # Live end-to-end parser, transfer sanitizer & Pixeldrain API smoke test
├── clean/
│   ├── dist.mjs               # Clean dist/, dist-electron/, release/
│   ├── cache.mjs              # Clean .cache/
│   └── all.mjs                # Clean all build & cache artifacts
├── dev/
│   ├── start.mjs              # Orchestrates dev::renderer + wait-on + dev::electron
│   ├── renderer.mjs           # Vite dev server (localhost:5173)
│   └── electron.mjs           # Compiles Electron and launches (--prod for production build)
└── setup/
    └── ensure-electron.mjs    # Verifies Electron binary & extracts cached zip via 7za if missing
```

> **Direct Node Execution**: `scripts/_common.mjs` resolves JS CLI binaries (`tsc`, `vite`, `wait-on`, `electron`, `electron-builder`) directly via `process.execPath` with `shell: false`, avoiding Node 24/26 `DEP0190` shell warnings and Windows `.cmd` quoting bugs.

---

## `primary::secondary::trinary` Command Reference

| Command | Script Target | Purpose |
| --- | --- | --- |
| `npm run dev::start` | `scripts/dev/start.mjs` | Full live dev stack (Vite HMR + Electron) |
| `npm run dev::renderer` | `scripts/dev/renderer.mjs` | Vite dev server only |
| `npm run dev::electron` | `scripts/dev/electron.mjs` | Build & launch Electron against dev server |
| `npm run start::prod` | `scripts/dev/electron.mjs --prod` | Launch compiled production desktop app |
| `npm run build::all` | `scripts/build/all.mjs` | Compile Electron (`dist-electron/`) + Renderer (`dist/`) |
| `npm run build::electron` | `scripts/build/electron.mjs` | Compile Electron backend only |
| `npm run build::renderer` | `scripts/build/renderer.mjs` | Bundle Vite + Modular SCSS renderer only |
| `npm run build::package::win` | `scripts/build/package.mjs --target=win` | Build Windows NSIS + Portable |
| `npm run build::package::mac` | `scripts/build/package.mjs --target=mac` | Build macOS DMG + ZIP |
| `npm run build::package::linux` | `scripts/build/package.mjs --target=linux` | Build Linux AppImage + DEB |
| `npm run build::package::all` | `scripts/build/package.mjs --target=all` | Build all desktop targets |
| `npm run check::type` | `scripts/check/typecheck.mjs` | Typecheck both `tsconfig.json` and `tsconfig.electron.json` |
| `npm run check::live` | `scripts/check/live-smoke.mjs` | Live integration smoke test against LewdZone & Pixeldrain |
| `npm run setup::electron` | `scripts/setup/ensure-electron.mjs` | Ensure Electron binary is intact |
| `npm run assets::icons` | `scripts/assets/generate-icons.mjs` | Regenerate desktop & web branding icons |
| `npm run clean::all` | `scripts/clean/all.mjs` | Remove all build outputs and `.cache/` |
