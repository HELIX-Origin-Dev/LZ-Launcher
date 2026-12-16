# Changelog

All notable changes to **LZ Launcher** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Ground-up rebuild of LZ Launcher on the HELIX Electron standard (Windows/macOS/Linux): custom packager (no electron-builder), org-standard Setup installer (custom shell + NSIS engine), full storefront/download/library surface, and native packaging — signed Windows installer, Linux deb/AppImage/tarball; macOS is source-build only.

### Added

- **Foundation:** modular `scripts/` tooling over a shared kernel, `VERSION` as the version source of truth, both TypeScript projects, per-OS platform adapters, sandboxed preload with a typed `window.desktop` bridge, and the thin lab-gate CI caller.
- **LewdZone storefront:** parser-verified home rails, catalog with keyword/platform/engine/state/tag filters, game detail with version switching and per-version notes, community-mirror unlock for signed-in users, and dynamic tag catalog.
- **Download engine:** transfer-token resolution, native-tier host resolvers (Pixeldrain, Gofile, Anonzip, Catbox, FileKnot, Transfaze) plus MEGA streaming via megajs, smart-install mirror failover with health tracking, split-archive groups, pause/resume with HTTP Range, bandwidth throttling, SHA-256/MD5 verification, and the ad-blocked Safe Download View for interactive hosts.
- **Extraction:** three-tier 7-Zip (app-managed full build → system `7z` → bundled `7za`), post-extract Zip-Slip verification, wrapper flattening, and Unix exec-bit fixing.
- **Library & launcher:** engine-aware launch-target detection, play/pause tracking, collections, local imports, update checks, and in-place updates.
- **Account & privacy:** password-only LewdZone sign-in (password never stored; no session-token import), PBKDF2 privacy PIN lock, boss key, deny-all session permissions, OS-encrypted host credential vault, and AdShield (EasyList/EasyPrivacy + custom LewdZone/file-host rules).
- **UI:** frameless shell with floating bottom dock, Dashboard/Catalog/GameDetail/Library/Downloads/Settings/Profile pages, accent presets, and SFW cover blur.
- **Distribution:** signed Windows Setup installer (custom wizard over the embedded NSIS engine), Linux `.deb`/AppImage/tarball, docs portal at lz-launcher.helix-origin.club, and hub catalog entry.
