---
title: "Cross-OS Security, Signing & Release CI"
description: "Cross-OS Security, Signing & Release CI"
slug: "developer/security-and-ci-release"
category: "Developer"
weight: 12
---

# Cross-OS Security, Signing & Release CI

LZ Launcher enforces platform-appropriate security baselines across **Windows**, **macOS**, **Linux**, and **Android** (an iOS platform module and config fragment exist for structural parity; there is no iOS release leg yet), backed by the org test gate, optional Authenticode signing, and publish-first per-platform Tauri releases.

---

## Security Matrix

| Layer | Enforcement | Source |
| --- | --- | --- |
| **Native webview** | Tauri v2 platform webviews (WebView2 / WKWebView / WebKitGTK) with stock platform user agents — no UA spoofing, no CDP, no hidden-browser surfaces anywhere | `src-tauri/` (Taurifier template core) |
| **Capabilities** | Tauri permission scopes are explicit and minimal: fs scoped to `$HOME`, scoped `http`/`sql` plugins, dialog/opener/notification as declared | `src-tauri/capabilities/default.json` |
| **Navigation & external URLs** | External URLs never open in the system browser (`--block-external-urls`); only the provider/auth domains in the baked internal-URL regex (LewdZone, Google, Discord, Cloudflare, and the download hosts) navigate in-app; everything else is blocked | `src-tauri/taurifier-options.json`, builder stamps |
| **Bridge** | The renderer reaches the OS only through `window.desktop` (`src/renderer/platform/desktopBridge.ts`) over capability-scoped Tauri commands; there is no arbitrary shell/IPC surface | `src/shared/ipc.ts`, `src-tauri/src/commands.rs` |
| **Windows** | Stock Tauri NSIS/MSI installers (per-user capable via `bundle.windows.nsis.installMode`); optional org Authenticode signing of built artifacts when the signing secrets are configured | `.github/workflows/release*.yml` |
| **macOS** | Stock Tauri DMG bundles; signing identity is applied when `bundle.macOS.signingIdentity` is configured | `src-tauri/tauri.conf.json`, release workflows |
| **Linux** | Bundles built on Linux runners; state lives under XDG app directories; secrets never persist in plaintext | `src/renderer/platform/desktopBridge.ts` |
| **Android** | Tauri Android host (`src-tauri/gen/android`, initialized by CI when absent); release signing only when the `ANDROID_KEYSTORE_*` org secrets are present; no iOS build exists | Release workflows |

---

## GitHub Actions

### CI (`ci.yml`) — validation-only on branches and PRs

`ci.yml` is a thin caller into the org test lab's reusable `test-matrix.yml` with `profile: tauri` (path-scoped to `src/`, `src-tauri/`, and root config files — docs/portal-only pushes skip app CI):

- **Validation only** on `windows-latest` and `ubuntu-latest`: dependency install, the global org-standards audit (including the tauri audit module: graduated conf/Cargo identity, no Electron remnants, native-webview rule), frontend typecheck, and frontend build. Branch/PR CI never compiles Rust or packages distributables.
- **Scoped package auth**: the `@helix-origin-dev/taurifier` devDependency resolves from GitHub Packages, so every `npm ci` (lab gate install lane and release jobs) runs with `NODE_AUTH_TOKEN` from the org secret (ALL repos); manual installs need your own `read:packages` token in that variable (see the README).

### Releases (`release.yml` + `release-scan.yml`)

Releases use the publish-first combined workflow, remade for Tauri v2 (stock Tauri bundle installers only — no custom installer shell):

- **Publish first (`release.yml`)**: pushing a `v*` tag immediately creates and publishes the GitHub release with changelog-rendered notes and preset per-arch platform slots. A single lab Test Matrix call (the org lab's reusable `test-matrix.yml` in `skip_tests` release mode) then builds only the platforms/arches missing from the release — one runner per platform, cross-building just its needed arches with warnings as errors — and per-platform attach jobs stage version-free canonical asset names from the lab artifacts, filling only their own slots and recomputing `SHA256SUMS.txt`. A leg that fails or never gets a runner leaves its arch slot showing the manual build command instead of a filename, and the hourly scan below backfills it:
  - **Windows (x64 & arm64)**: `lz-launcher-windows-<arch>-setup.exe` (NSIS) and `lz-launcher-windows-<arch>.msi`.
  - **Linux (x64 & arm64)**: `lz-launcher-linux-<arch>.deb`, `.AppImage`, and `.rpm`.
  - **macOS (x64 & arm64)**: `lz-launcher-macos-<arch>.dmg`.
  - **Android**: `lz-launcher-android.apk` and `lz-launcher-android.aab`; unsigned by default or release-signed when `ANDROID_KEYSTORE_*` org secrets are present. No iOS builds are produced.
- **Hourly backfill (`release-scan.yml`)**: schedule-only backup that checks the latest release per-arch for missing assets and runs the same lab build + attach flow for only the absent arches. It never creates a release of its own.

### Docs site (`pages.yml`)

Builds `portal/` with `scripts/build-pages.mjs` and deploys to GitHub Pages at `https://lz-launcher.helix-origin.club/` on pushes that touch `portal/` (plus manual dispatch).

---

## Secrets

Never commit secrets or `.env` files. CI receives the org signing material from **org-level GitHub secrets** (staged into runner temp only, deleted afterwards):

| Secret | Used By | Purpose |
| --- | --- | --- |
| `WINDOWS_CERTIFICATE` | Release packaging (Windows) | Base64 PKCS#12 org signing certificate |
| `WINDOWS_CERTIFICATE_PASSWORD` | Release packaging (Windows) | Password for the `.pfx` |
| `WINDOWS_CODESIGN_CERT_THUMBPRINT` | Release packaging (Windows) | Expected signer thumbprint validated after signing |
| `ANDROID_KEYSTORE_BASE64` | Release packaging (Android) | Optional Base64 Android release keystore + credentials (`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) |
| `PAT_TOKEN` | Releases / Pages | Elevated permissions where the default token is insufficient (falls back to `GITHUB_TOKEN`) |

---

## Release Checklist

1. `npm run typecheck` and `npm run build` pass locally; run the lab audit (`node tests/shared/core/audit.mjs --root . --ecosystem node` from helix-test-lab) clean.
2. Write the `CHANGELOG.md` section for the new version (`## [x.y.z] - YYYY-MM-DD` with `### Added/Changed/...` bodies) and bump the version in `VERSION`, `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` together.
3. Push the `vX.Y.Z` tag — `release.yml` publishes the GitHub release with changelog-rendered notes and preset slots immediately, then the lab Test Matrix call builds only the missing platforms/arches and the attach jobs stage canonical assets per arch; `release-scan.yml` backfills any missing arches hourly.
