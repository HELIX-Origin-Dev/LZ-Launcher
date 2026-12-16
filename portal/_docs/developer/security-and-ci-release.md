---
title: "Cross-OS Security, Signing & Release CI"
description: "Cross-OS Security, Signing & Release CI"
slug: "developer/security-and-ci-release"
category: "Developer"
weight: 12
---

# Cross-OS Security, Signing & Release CI

LZ Launcher enforces platform-appropriate security baselines across **Windows**, **macOS**, and **Linux**, backed by the org test gate (helix-test-lab), Authenticode signing, and once-per-release packaging.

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

---

## GitHub Actions

### CI (`ci.yml`) — validation on branches, packaging only at tag scope

`ci.yml` is a thin caller into the org test gate (`helix-test-lab`):

- **Push/PR** (path-scoped to scanned files): validation only — install, global suite, typecheck, lint — on Windows/macOS/Linux. No packaging cost on branch pushes.
- **Tag dispatch**: when a `v*` tag ships, the release workflow dispatches `ci.yml` with the tag as ref; that run executes the full `electron-package` profile (gate + build + package + signed Windows installer) and uploads per-OS artifacts. The release then **reuses those exact artifacts** (matched by SHA) instead of rebuilding.

### Releases

Releases are packaged **exactly once**, at tag scope, through the dispatch above:

- **Windows**: signed single-file Setup installer (`LZ-Launcher-setup.exe`) — org Authenticode cert, engine signed before embedding, final exe signed after compiling.
- **Linux**: `.deb`, AppImage, and portable tarball (unsigned).
- **macOS**: source-build only — no prebuilt download (hosted macOS runners proved unreliable; build on your own Mac instead).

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
| `PAT_TOKEN` | Releases / Pages | Elevated permissions where the default token is insufficient (falls back to `GITHUB_TOKEN`) |

Local signed builds use a gitignored per-repo `signing/` copy of the same certificate.

---

## Release Checklist

1. `node scripts/check/typecheck.mjs`, `node scripts/check/lint.mjs`, `npm run check:cdp`, and `node scripts/check/parser-fixtures.mjs` pass locally.
2. Promote `CHANGELOG.md` entries from `[Unreleased]` to the new version header **at actual release time**; bump root `VERSION` (mirrored in `package.json`).
3. Push the `vX.Y.Z` tag — the release workflow dispatches packaging at that ref, waits for the CI run, verifies artifacts, and publishes with notes rendered from the changelog.
