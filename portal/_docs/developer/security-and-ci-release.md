---
title: "Cross-OS Security, Signing & Release CI"
description: "﻿ Cross-OS Security, Signing & Release CI"
slug: "developer/security-and-ci-release"
category: "Developer"
weight: 12
---

﻿# Cross-OS Security, Signing & Release CI

LZ Launcher enforces platform-appropriate security baselines across **Windows**, **macOS**, and **Linux**, backed by automated GitHub Actions verification, code signing, and multi-OS release packaging.

---

## Cross-OS Security Matrix

| Layer | Security Enforcement | Source |
| --- | --- | --- |
| **Electron Windows** | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false` | `electron/main.ts`, `interactiveDownload.ts`, `gameLauncher.ts` |
| **Session Permissions** | Denies all `PermissionRequest`, `PermissionCheck`, and `DevicePermission` (camera, mic, location, USB, HID, Serial, notifications, clipboard) | `electron/services/security.ts` |
| **Navigation & IPC** | Global `will-attach-webview` block, main-window `will-navigate` locked to local origins, strict HTTP(S) validation on `openExternal`, directory-only `openFolder` | `electron/services/security.ts`, `electron/main.ts` |
| **Windows** | `requestedExecutionLevel: "asInvoker"`, per-user NSIS install (`perMachine: false`), `setAppUserModelId`, DPAPI vault encryption, SHA-256 + RFC3161 Authenticode signing | `package.json`, `.github/workflows/release.yml` |
| **macOS** | Hardened Runtime (`hardenedRuntime: true`), minimal `build/entitlements.mac.plist`, `LSMinimumSystemVersion: 12.0`, HTTPS-only ATS (`NSAllowsArbitraryLoads: false`), Keychain vault | `package.json`, `build/entitlements.mac.plist` |
| **Linux** | Chromium sandbox preserved, owner-only `0700`/`0600` POSIX permissions on local vault/config files, clean `.desktop` metadata | `electron/services/credentialsVault.ts`, `package.json` |

---

## GitHub Actions Workflows (`.github/workflows/`)

### 1. Continuous Integration (`ci.yml`)
Runs on every push to `main` and every pull request:
- Multi-OS matrix (`ubuntu-latest`, `windows-latest`, `macos-latest`) on Node 26 LTS.
- Runs `npm ci`, `npm run check::type`, and `npm run build::all`.

### 2. Multi-OS Signed Release Packaging (`release.yml`)
Triggered on `v*` tag pushes or manual `workflow_dispatch`:
- **Desktop Matrix (`Windows`, `macOS`, `Linux`)**:
  - Authenticates checkout and release operations with `secrets.PAT_TOKEN` (falling back to `secrets.GITHUB_TOKEN`).
  - On **Windows**: decodes org secret `WINDOWS_CERTIFICATE` (base64 PFX) into `$RUNNER_TEMP`, verifies its thumbprint against `WINDOWS_CODESIGN_CERT_THUMBPRINT`, passes `WIN_CSC_LINK` + `WIN_CSC_KEY_PASSWORD` (`WINDOWS_CERTIFICATE_PASSWORD`) to `electron-builder`, verifies every output `.exe` via `Get-AuthenticodeSignature`, and removes the temporary `.pfx` in an `if: always()` cleanup step.
- **Draft Release (`draft-release`)**:
  - Aggregates Windows, macOS, and Linux artifacts into a Draft GitHub Release with auto-generated release notes via `softprops/action-gh-release@v3` using `PAT_TOKEN`.

### 3. Documentation Site (`pages.yml`)
Triggered on pushes touching `docs/**`, `book.toml`, or `.github/workflows/pages.yml` (plus `workflow_dispatch`):
- Caches `mdbook` and `mdbook-mermaid` binaries.
- Runs `mdbook-mermaid install .` and `mdbook build`.
- Deploys `book/` via GitHub Actions Pages (`actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5`) using `PAT_TOKEN` and OIDC permissions to `https://lz-launcher.helix-origin.club/`.

---

## Required GitHub Organization / Repository Secrets

Never commit secrets or `.env` files to the repository. Configure the following secrets in GitHub Settings:

| Secret Name | Used By | Purpose |
| --- | --- | --- |
| `PAT_TOKEN` | `release.yml`, `pages.yml` | Elevated permissions for release packaging, draft release publishing, and Pages workflow operations |
| `WINDOWS_CERTIFICATE` | `release.yml` (Windows) | Base64-encoded PKCS#12 (`.pfx`) code signing certificate |
| `WINDOWS_CERTIFICATE_PASSWORD` | `release.yml` (Windows) | Password for the Windows `.pfx` certificate |
| `WINDOWS_CODESIGN_CERT_THUMBPRINT` | `release.yml` (Windows) | Expected SHA-1 thumbprint used to validate the PFX and signed `.exe` binaries |

---

## Release Checklist

1. Verify `npm run check::type`, `npm run build::all`, `npm run build::android::sync`, and `npm run check::live` pass locally.
2. Promote entries in `CHANGELOG.md` from `[Unreleased]` to the new semantic version header at actual release time.
3. Update `version` in `package.json` and `versionCode`/`versionName` in `android/app/build.gradle` when cutting the release.
4. Create and push the matching `vX.Y.Z` Git tag to trigger `release.yml` and review the generated Draft GitHub Release before publishing.
