---
title: "Local Setup & Scripts"
description: "Local Setup & Scripts"
slug: "developer/setup-and-scripts"
category: "Developer"
weight: 8
---

## Prerequisites

- **Node.js LTS** (CI runs `lts/*`; local dev on any current LTS works) and **npm** (use `npm.cmd` in Windows PowerShell if script execution policy restricts `npm.ps1`).
- **Rust stable** (only for standalone `tauri build`/`tauri dev` runs — the Taurifier CLI bootstraps and manages its own toolchain in its shared cache, so end-user wraps never need a system Rust install).
- **Tauri v2 system prerequisites** on Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `patchelf` (plus `rpm` when building the `.rpm` bundle).

---

## Quick Start

```bash
# 1. Install frontend dependencies (executes the committed lockfile)
npm ci

# 2. Typecheck + production frontend build
npm run typecheck
npm run build

# 3. Run the Tauri shell in dev mode (Vite HMR + native window)
npm run tauri dev
```

On an already-open shell where stale npm env vars break per-project caches, prefix npm commands with `set NPM_CONFIG_CACHE= && set NPM_CONFIG_PREFIX= &&` (cmd) or the PowerShell equivalent.

The `@helix-origin-dev/taurifier` devDependency resolves from GitHub Packages (repo `.npmrc` scope mapping), and GitHub Packages requires authentication for npm installs even when packages are public: create your own GitHub token with the `read:packages` scope and provide it as `NODE_AUTH_TOKEN` (the `.npmrc` placeholder expands from that variable; org maintainers and CI use the org secret of the same name). Tokenless paths: `npm ci --omit=dev` skips the Taurifier dependency entirely (frontend dev/build only), and the full app build runs from the version-free `taurifier.tgz` release asset (`npm install -g ./taurifier.tgz` from the Taurifier v53.0.0 GitHub Release, then `npm run build:app` — the build script falls back to the global install, or set `TAURIFIER_CLI`).

---

## Command Reference

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite renderer dev server (HMR) on its own — renderer preview only, no native shell |
| `npm run build` | Vite production frontend build → `dist/` |
| `npm run preview` | Serve the production frontend build locally |
| `npm run typecheck` | `tsc --noEmit` over renderer + shared types |
| `npm run tauri dev` | Full dev stack: native Tauri window + Vite HMR |
| `npm run tauri build` | Standalone release build from the graduated `src-tauri/` app (add `--bundles nsis,msi` / `deb,appimage,rpm` / `dmg` per platform) |
| `npm run build:app` | Full template build via Taurifier (`scripts/build-app.mjs`): stamps this repo as the custom template (adguard on, external URLs blocked), forwards `-p <platform> -a <arch> --bundle-targets <list>` for release legs, and bundles installers into `LZ_BUILD_OUT` or `../profile-test/LZLauncherApp`. Release packaging runs through the org lab's Test Matrix using this entry point — see security-and-ci-release |
| `npx tauri android build --apk --aab` | Android release bundles (initializes `src-tauri/gen/android` on first run) |

There is no `scripts/` build system anymore — the Electron-era modular scripts (`scripts/build/*`, `scripts/check/*`, `scripts/dev/*`) were removed with the engine swap. Packaging is **host-native only** (no cross-packaging): Tauri builds produce the current platform's bundles on that platform's machine/runner.

To build through Taurifier instead (the template path this repo is developed with), run the Taurifier CLI with this repo as the user template:

```bash
taurifier https://lewdzone.com --template . --icon src-tauri/icons/source.png --adguard-enabled --block-external-urls --internal-urls ".*?(lewdzone\.com|google\.com|discord\.com|cloudflare\.com|gofile\.io|pixeldrain\.com|fileknot\.io|transfaze\.com|anonzip\.com|mega\.nz|mega\.co\.nz|catbox\.moe).*?"
```

The builder stamps product name/version/identifier and generates the icon set from `src-tauri/icons/source.png`; committed `src-tauri/tauri.conf.json` values are the defaults underneath those stamps.
