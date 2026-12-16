# ROADMAP — lz-launcher

> Current state (2026-12-16). Read `HANDOFF.md` first for decisions and
> gotchas. This file is the plan forward only.

---

## Where things are

LZ Launcher is being rebuilt on the org Electron standard on branch
`rebuild/lz-launcher` (`main` untouched until merge is approved).
Phases 1–6 of the rebuild are complete on that branch:

| Phase | Status |
|---|---|
| 1 — Foundation (tooling kernel, layout, platform adapters, IPC skeleton) | ✅ done |
| 2 — Main services (storefront client, transfer/host resolvers, downloads, extractor, AdShield, launcher, IPC wiring) | ✅ done |
| 3 — Renderer (Dashboard, Catalog, GameDetail, Library, Downloads, Settings, Profile) | ✅ done |
| 4 — Packaging + installer (custom packager, Setup shell + NSIS engine) | ✅ done |
| 5 — Portal + hub catalog + branding kit | ✅ done |
| 6 — Release wiring (dispatch-model release.yml, changelog) | ✅ done — first tag pending approval |

Verification per phase: typecheck + lint clean, `build --no-package`
green, CDP smoke PASS (all six pages, live catalog/detail), parser
fixture lane PASS against live-site captures, packaged-exe CDP PASS,
silent installer cycle PASS, branch CI dispatch PASS via the lab gate.

---

## Next

1. **Merge `rebuild/lz-launcher` → `main`** (explicit approval), then
   cut the first `v0.1.0` tag: release workflow dispatches packaging
   at the tag, waits for the CI run, reuses its artifacts, signs the
   Windows installer, and publishes with changelog-rendered notes.
2. **First-run watch**: confirm the Pages deploy for
   `lz-launcher.helix-origin.club` and the hub catalog card after merge.

---

## Deferred sections (approved scope, in rough priority order)

These were deliberately excluded from the rebuild base. Each lands as
its own section with channels/services added then — no dead stubs
beyond the honest seams already in place:

- **Save manager** — engine-aware save-path detection, versioned
  snapshot backup/restore, pre-update preservation (the download
  manager's save seams currently no-op).
- **Mod installer** — 1-click extra installation into the game folder
  (extras currently open externally), RPG Maker RTP diagnostics.
- **Remote profile** — favorites/history/lists sync, game ratings &
  reviews, comment posting, game requests, notifications,
  broken-link reporting (sign-in itself already works).
- **Community pages** — Developers, Lists, Blog, A–Z, Leaderboard
  in-app (client fetchers already exist; pages do not).
- **Android ADB** — APK sideloading (currently reveals the APK folder).
- **Update Center** — scheduled, notify-only update prompts
  (`Check Updates` already flags available updates inline).
- **CG Pack page** and **extractor tier revisit** — bundled `7z.dll`
  route from the original plan (current: managed/system `7z` →
  bundled `7za`).

---

## Standing rules

1. **Verify, don't assume.** Plausible-sounding claims in docs and
   tests have been wrong before.
2. **`npm install` rewrites `package.json` with CRLF.** Repo
   convention is LF.
3. **`HANDOFF.md` and `ROADMAP.md` describe this project.** Keep them
   about the work as it stands — not a log of abandoned approaches.
4. **External reference material stays external.** Consult it, never
   integrate it. No path in the project may point at it, and it must
   never appear in the tree, the build, or the documentation as
   though it were part of this work.
5. **Branch discipline:** `main` stays untouched until merge is
   explicitly approved; no tags/releases without explicit approval.
