---
title: "Cross-OS Security, Signing & Release CI"
description: "Cross-OS Security, Signing & Release CI"
slug: "developer/security-and-ci-release"
category: "Developer"
weight: 12
---

# Cross-OS Security, Signing & Release CI

LZ Launcher enforces platform-appropriate security baselines across **Windows**, **macOS**, and **Linux**, backed by the org test gate, Authenticode signing, and publish-first per-platform releases.

---

## Security Matrix

| Layer | Enforcement | Source |
| --- | --- | --- |
| **Electron windows** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, no application menu | `src/main/index.ts`, `src/main/services/security.ts` |
| **Session permissions** | All permission requests denied (camera, mic, location, USB, HID, serial, notifications, clipboard) on the app's sessions | `src/main/services/security.ts` (`hardenSessionPermissions`) |
| **Navigation & IPC** | Main window locked to local app origins (dev server or packaged `file://` renderer), external links gated to http(s), sandboxed preload exposes only the typed `window.desktop` bridge | `src/main/index.ts`, `src/shared/ipc.ts`, `src/preload/index.ts` |
| **Windows** | Per-user (non-elevated) install, DPAPI-backed `safeStorage` vault (memory-only fallback), org Authenticode signing of the Setup installer (engine + final exe) | `src/installer/nsis/engine.nsi`, `scripts/build/installer.mjs` |
| **macOS** | Ad-hoc signing of locally built bundles, Keychain-backed `safeStorage` | `scripts/build/package.mjs` (source builds only — no hosted macOS releases) |
| **Linux** | Chromium sandbox preserved, owner-only `0700`/`0600` on vault files, `basic_text` safeStorage backend never persists secrets | `src/main/services/credentialsVault.ts`, `src/main/services/authService.ts` |
| **Android** | `allowBackup="false"`, `usesCleartextTraffic="false"`, `network_security_config.xml`, AndroidKeyStore AES-GCM `HelixSecureStorage`, Zip-Slip-safe archive extraction, scoped `FileProvider` APK install handoff | `android/app/src/main/AndroidManifest.xml`, `HelixSecureStoragePlugin.java`, `HelixAndroidGamesPlugin.java` |

---

## GitHub Actions

### CI (`ci.yml`) — validation-only on branches and PRs

`ci.yml` is a thin caller into the org test lab's reusable `test-matrix.yml` with `profile: electron` (path-scoped to scanned source, script, and root config files — docs/portal-only pushes skip app CI):

- **Validation only** on `windows-latest` and `ubuntu-latest`: dependency install, Electron binary install, global org-standards suite, typecheck, and lint. Branch/PR CI never builds or packages distributables.

### Releases (`release.yml` + `release-scan.yml`)

Releases use the publish-first combined workflow:

- **Publish first (`release.yml`)**: pushing a `v*` tag immediately creates and publishes the GitHub release with changelog-rendered notes and preset platform slots. Parallel per-platform packaging jobs then build and attach version-free assets as each leg completes, followed by `SHA256SUMS.txt`:
  - **Windows (x64 & arm64)**: signed single-file Setup installers (`LZ-Launcher-setup.exe`, `LZ-Launcher-setup-arm64.exe`) — org Authenticode cert, engine signed before embedding, final exe signed after compiling.
  - **Linux (x64 & arm64)**: `.deb`, AppImage, and portable tarball (unsigned).
  - **macOS**: source-build only — no prebuilt download (build locally on macOS with `npm run package`).
  - **Android**: universal Capacitor APK (`lz-launcher-android.apk`); unsigned by default or release-signed when `ANDROID_KEYSTORE_*` org secrets are present. No iOS builds are produced.
- **Hourly backfill (`release-scan.yml`)**: schedule-only backup that checks the latest release for any missing assets and builds/attaches only absent legs.

### Docs site (`pages.yml`)

Builds `portal/` with `scripts/build-pages.mjs` and deploys to GitHub Pages at `https://lz-launcher.helix-origin.club/` on pushes that touch `portal/` (plus manual dispatch).

---

## Secrets

Never commit secrets or `.env` files. CI receives the org signing material from **org-level GitHub secrets** (staged into runner temp only, deleted afterwards):

| Secret | Used By | Purpose |
| --- | --- | --- |
| `WINDOWS_CERTIFICATE` | Release packaging (Windows) | Base64 PKCS#12 org signing certificate |
| `WINDOWS_CERTIFICATE_PASSWORD` | Release packaging (Windows) | Password for the `.pfx` (passed via `-readpass` file only) |
| `WINDOWS_CODESIGN_CERT_THUMBPRINT` | Release packaging (Windows) | Expected signer thumbprint validated after signing |
| `ANDROID_KEYSTORE_BASE64` | Release packaging (Android) | Optional Base64 Android release keystore + credentials (`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) |
| `PAT_TOKEN` | Releases / Pages | Elevated permissions where the default token is insufficient (falls back to `GITHUB_TOKEN`) |

Local signed builds use a gitignored per-repo `signing/` copy of the same certificate.

---

## Release Checklist

1. `node scripts/check/typecheck.mjs`, `node scripts/check/lint.mjs`, `npm run check:cdp`, and `node scripts/check/parser-fixtures.mjs` pass locally.
2. Promote `CHANGELOG.md` entries from `[Unreleased]` to the new version header **at actual release time**; bump root `VERSION` (mirrored in `package.json`).
3. Push the `vX.Y.Z` tag — `release.yml` publishes the GitHub release with changelog-rendered notes and preset slots immediately, then parallel Windows and Linux packaging jobs build and attach assets as each leg completes.
