<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/HELIX-Origin-Dev/LZ-Launcher/main/.github/branding/banners/readme-banner-1280x320-light.stamped.png">
    <img src="https://raw.githubusercontent.com/HELIX-Origin-Dev/LZ-Launcher/main/.github/branding/banners/readme-banner-1280x320-dark.stamped.png" alt="LZ Launcher Banner" width="100%">
  </picture>
</p>

# LZ Launcher

<p>
  <a href="https://github.com/HELIX-Origin-Dev/LZ-Launcher/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/LZ-Launcher/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://lz-launcher.helix-origin.club/"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/LZ-Launcher/pages.yml?branch=main&amp;label=Docs&amp;style=plastic&amp;labelColor=090b12" alt="Docs" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/LZ-Launcher/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-38bdf8?style=plastic&amp;labelColor=090b12" alt="License: MIT" height="22" /></a>
</p>

Cross-platform desktop storefront, multi-host download manager, and game library for [LewdZone.com](https://lewdzone.com/), built with [Taurifier](https://github.com/HELIX-Origin-Dev/Taurifier) (Tauri v2 native webviews + React).

LZ Launcher replaces ad-heavy transfer interstitials and fragmented cloud host workflows with a clean desktop interface: browse the LewdZone catalog, sign in optionally (username/password; remembered credentials are AES-GCM encrypted at rest with an OS-keystore device key) to unlock community mirrors, and install games through Smart Install's ranked mirrors with automatic failover. Downloads resolve fully in-process (per-host plugins for Pixeldrain, Gofile, FileKnot, Transfaze, Anonzip, Catbox) plus MEGA via megajs streaming — no popup or child windows anywhere in the download flow.

## Highlights

- **Own-site UI** — the React storefront (Dashboard, Catalog, Game Detail, Library, Downloads, Settings) runs natively in the platform webview; the login/account card sits at the top of Settings, and the Dashboard carries library health, Continue Playing, active downloads, and an Updates Available panel.
- **Age gate** — signed-out sessions are always SFW-blurred; any click outside Settings goes straight to the login section. Signing in lifts the blur (the boss key `Ctrl+Shift+B` still forces it instantly).
- **Durable persistence** — settings/library/API cache persist in the SQLite store; interrupted downloads restore from per-game sidecars and resume after relaunch; installed games are rediscovered by scanning the library/downloads folders.
- **Steam bulk-add** — Settings → Storage & Extraction adds every installed game to Steam as a shortcut in the "LewdZone" collection, with grid artwork.
- **Two-way sync** — favorites sync both ways with your LewdZone account from Settings (removals included, via a last-synced baseline), and item grids (Dashboard rails, Catalog) size smartly from the actual viewport so they fill complete rows at any resolution.

## Platforms & installers

Windows (NSIS setup + MSI), macOS (DMG), Linux (deb / AppImage / rpm), Android (APK / AAB), for x64 and arm64 where supported. Releases are publish-first: notes publish with per-platform slots, then Tauri bundle jobs attach assets as each platform finishes. Asset filenames are version-free (e.g. `lz-launcher-windows-x64-setup.exe`).

## Development

Prerequisites: Node LTS, npm, and Rust (for standalone Tauri builds; the Taurifier CLI bootstraps its own managed toolchain in its shared cache).

### Install with a token (maintainers & CI)

The `@helix-origin-dev/taurifier` devDependency resolves from GitHub Packages (see `.npmrc`), which requires an access token with `read:packages` — GitHub Packages requires authentication for npm installs even for public packages. Create your own GitHub token with the `read:packages` scope and provide it as the `NODE_AUTH_TOKEN` environment variable (the placeholder in `.npmrc` expands from it; org maintainers and CI use the org secret of the same name).

```bash
npm ci                # all dependencies incl. Taurifier (devDependency)
npm run typecheck     # tsc --noEmit
npm run build         # Vite production frontend -> dist/
npm run tauri dev     # Tauri dev shell (src-tauri)
```

### Install without a token (normal users)

Frontend work only — `--omit=dev` skips the Taurifier devDependency entirely:

```bash
npm ci --omit=dev
npm run typecheck
npm run build
```

Full app build, token-free via the release tarball (download `taurifier.tgz` from the [latest Taurifier GitHub Release](https://github.com/HELIX-Origin-Dev/Taurifier/releases/latest) first):

```bash
npm install -g ./taurifier.tgz
npm run build:app       # falls back to the global install
                        # (or set TAURIFIER_CLI to any Taurifier lib/cli.js)
```

### Package a release build

- **Standalone Tauri:** `npx tauri build --bundles nsis,msi` (from the repo root; release packaging itself runs through the org lab's Test Matrix — see the developer docs).
- **Via Taurifier:** `npm run build:app` (uses the local Taurifier dependency, or a global tarball install as described above; forwards `-p <platform> -a <arch> --bundle-targets <list>` for release legs; see `taurifier-options.json` defaults baked into `src-tauri/`).

Layout: React renderer + `window.desktop` bridge in `src/renderer/` (`platform/desktopBridge.ts` implements the contract from `src/shared/ipc.ts` over the Taurifier store and Rust commands in `src-tauri/src/commands.rs`), shared types/parsers in `src/shared/`, host plugins in `src/renderer/hosts/`, docs site in `portal/`.

Documentation: <https://lz-launcher.helix-origin.club/> — source in `portal/_docs/` and `portal/_pages/`.

## Disclaimer

LZ Launcher is an independent third-party project and is **not associated with LewdZone**. For launcher issues, use [GitHub Issues](https://github.com/HELIX-Origin-Dev/LZ-Launcher/issues).
