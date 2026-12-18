# ROADMAP — lz-launcher

> Current state (2026-12-18). Read `HANDOFF.md` first for decisions and
> gotchas. This file is the plan forward only.

---

## Where things are

LZ Launcher runs on the HELIX Electron standard (`main`, `0.9.0` ready to tag)
with standalone Android APK support via Capacitor (`@capacitor/android`).

| Phase | Status |
|---|---|
| 1 — Foundation (tooling kernel, layout, platform adapters, IPC skeleton) | ✅ done |
| 2 — Main services (storefront, direct transfer/host resolvers, downloads, extractor, AdShield, launcher, IPC wiring) | ✅ done |
| 3 — Renderer (Dashboard, Catalog, GameDetail, Library, Downloads, Settings, Profile, Community, Requests) | ✅ done |
| 4 — Packaging + installer (custom packager, Setup shell + NSIS engine, `HELIX Origin` Start Menu folder) | ✅ done |
| 5 — Portal + hub catalog + branding kit | ✅ done |
| 6 — Release workflows (publish-first `release.yml`, hourly `release-scan.yml`, thin lab-gate `ci.yml`) | ✅ done |
| 7 — Standalone Android app (Capacitor APK, native game installer, custom launcher Hidden Apps integration, 5-tab mobile UI) | ✅ complete & verified locally |

**Mobile platform policy:** mobile builds target **Android only** (`com.helixorigin.lzlauncher`). iOS builds and iOS workflows are intentionally omitted because LewdZone storefront titles do not ship iOS builds.

---

## Next

1. **Split installer extraction, Welcome prep progress & Electron runtime cache (Option 1) — ✅ complete locally (2026-12-18):** updated `scripts/build/installer.mjs`, `src/installer/launcher/Launcher.cs`, `src/installer/main.cjs`, `src/installer/preload.js`, and `src/installer/renderer/*` so `embedded.zip` caches by Electron runtime stamp across releases, `app.asar` refreshes in place, `engine.exe` extracts in the background/on demand with live progress on the Welcome page gating `Next` until ready, and splash copy reflects runtime caching.
2. **Portal table row/column wrapping fix — ✅ complete locally (2026-12-18):** updated `portal/_sass/content.scss` and `portal/scripts/build-pages.mjs` (`.prose-table-wrap`, header `nowrap`, natural word wrapping) so table rows/columns size cleanly across the portal site.
3. **Release workflow failure-issue error logs & bounded autofix PR — ✅ complete locally (2026-12-18):** updated `.github/workflows/release.yml` and `.github/workflows/release-scan.yml` to capture actual failed job/step error snippets in tracking issues and trigger bounded safe autofix PR attempts (manual maintainer approval required; auto-merge disabled; breaking fixes auto-rejected).
4. **Release cadence:** Android APK release (`0.9.0`) already shipped cleanly alongside Windows/Linux installers (`android-apk` slot, `HELIX Origin` Start Menu folder); queue the uncommitted installer/portal/workflow refinements above for the next release.

---

## Standing rules

1. **Verify, don't assume.** Run `node scripts/check/typecheck.mjs`, `node scripts/check/lint.mjs`, `node scripts/build/all.mjs --no-package`, and `node scripts/build/android.mjs --sync-only` after changes.
2. **`npm install` rewrites `package.json` with CRLF.** Repo convention is LF.
3. **`HANDOFF.md` and `ROADMAP.md` describe this project.** Never cross-reference sibling projects or embed local machine paths in `ROADMAP.md`.
4. **No popup/child-window download providers.** Only direct automated in-app resolvers (`Pixeldrain`, `Gofile`, `Anonzip`, `Catbox`, `MEGA` [desktop], `FileKnot`, `Transfaze`) belong in `HOST_REGISTRY` and `DEFAULT_MIRROR_PRIORITY`.
5. **Git discipline:** keep changes local and unstaged until explicitly approved.
