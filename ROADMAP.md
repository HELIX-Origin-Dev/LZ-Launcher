# ROADMAP — lz-launcher

> Written 2026-12-14 alongside `HANDOFF.md`. Read that first — it has the
> current state, decisions and gotchas. This is the plan forward.
>
> Rule for this roadmap: **a phase is not "done" until its verification step
> passes.** Every phase below names one.

---

## Where things are

Nothing is built yet. The repository is initialised and otherwise empty.

| Phase | Status |
|---|---|
| 1 — Foundation (tooling, config, shared domain) | ⬜ not started |
| 2 — Main-process services | ⬜ not started |
| 3 — Renderer | ⬜ not started |
| 4 — Asset generation (`@imagemagick/magick-wasm`) | ⬜ not started |
| 5 — Test suite | ⬜ not started |
| 6 — Packaging + .NET installer | ⬜ not started |
| 7 — Docs alignment | ⬜ not started |

---

## Phase 1 — Foundation

- [ ] `scripts/` tooling — `_common.mjs` kernel plus `build/`, `check/`,
      `test/`, `clean/`, `dev/` entry points
- [ ] `package.json`, `tsconfig.json`, `tsconfig.electron.json`,
      `vite.config.mts`, `vitest.config.mts`, `.gitignore`
- [ ] `src/{main,preload,renderer,shared}` skeleton with working entries
- [ ] `src/shared/types.ts` — domain model
- [ ] `src/shared/ipc.ts` — channel registry + `DesktopBridge`
- [ ] `src/shared/` pure logic: host registry, transfer resolution, formatting
- [ ] `tests/` scaffolding with `helpers/` (fixtures, tempDir, transport,
      electronMock)

**Verify:** `node scripts/check/typecheck.mjs` clean · `node scripts/build/all.mjs
--no-package` clean · `node scripts/test/unit.mjs` green · dry-run shows a fully
expanded plan.

### Notes for whoever does this
- **Port behaviour rather than re-deriving it.** Where a service already worked
  a certain way, check the **external reference material** (see the boxed note
  in `HANDOFF.md` §1) before deciding what the semantics should be. Treat it as
  a source of answers, not as code to copy — it is outside this repository and
  must never become part of the tree.
- Keep the dependency-inversion pattern: services depend on narrow interfaces,
  not each other's concrete classes.
- Add the compile-time contract assertion wherever a service implements an
  interface (`HANDOFF.md` §3.3).
- Build shared fixtures in `tests/helpers/` from the start — do not duplicate
  stub wiring across suites.

---

## Phase 2 — Main-process services

In dependency order:

- [ ] **HTTP + parsing** (`lewdzoneClient`, `lewdzoneParser`)
      The storefront is scraped, not a clean REST API — treat the parser as
      fragile and cover it with golden/fixture regression tests.
- [ ] **Host resolvers** (`hostResolvers`, `httpUtils`)
      One resolver per download host. Each needs contract tests against
      captured payloads — this is the highest-value testing in the project.
- [ ] **Transfer resolver** (`transferResolver`, `transfer`, `links`)
      Picks and falls back between mirrors; ordering and fallback behaviour
      must be tested explicitly.
- [ ] **Download manager** (`downloadManager`, `throttle`)
      Concurrency-limited queue, resume, throttle, retry/backoff, progress
      events.
- [ ] **Extraction** (`extractor` + per-archiver adapters)
      Three tiers, best available wins (`HANDOFF.md` §4.1–4.2):
      (1) **installed** archive manager — probe known install locations and
      `PATH` for archiver CLIs, **do not read file-type associations** (Windows
      11 protects those behind a machine-bound hash and a kernel driver), rank
      by capability and use the best; (2) **bundled** `7z.dll` + codec/format
      DLLs — note `7za.exe` alone is too limited, it has no plugin support;
      (3) the **OS built-in** handler as the floor. One adapter per tool behind
      a common request shape; explicit format→tool coverage matrix; silent flags
      for every tool; report which tool was used.
- [ ] **Mod installer + save manager** (`modInstaller`, `saveManager`)
- [ ] **Local store** (`store`) — library, profiles, settings
- [ ] **Auth + credentials** (`authService`, `credentialsVault`, `security`)
      Session sign-in, encrypted credential storage, PIN lock.
- [ ] **Filesystem worker** (`fsWorker`, `workerClient`)
      Off-main-thread file work.
- [ ] **Wire all IPC handlers.**

**Verify:** typecheck clean · a new suite per service green · the app starts and
the Catalog/Library/Downloads surfaces show real data.

---

## Phase 3 — Renderer

- [ ] Routing / navigation shell (sidebar, title bar)
- [ ] **Catalog** — browse, search, filtering (`FilterBar`)
- [ ] **Game detail** (`GameDetailPage`, `GameCover`, `GamePropertiesModal`)
- [ ] **Library** — installed/managed games, launch
- [ ] **Downloads** — queue, progress, retry, mirror picker
      (`MirrorPickerModal`, `ListGamesView`)
- [ ] **Settings** — downloads, extraction, privacy (`PrivacyLockOverlay`)
- [ ] **Profile** (`ProfilePage`) + session sign-in (`SessionTokenSignIn`)
- [ ] **Community** and **Requests** pages
- [ ] **Update centre** (`UpdateCenterModal`) — note: updates are manual, so
      this is a "new version available" surface, not an auto-updater
- [ ] i18n and RTL if the locale set warrants it

**Verify:** `node scripts/dev/start.mjs` runs the app; each page renders real
data; a download can be queued, paused, resumed and completed end to end.

---

## Phase 4 — Asset generation

Brand and installer imagery, generated by `scripts/assets/*.mjs` using
`@imagemagick/magick-wasm` (see `HANDOFF.md` §6.1 for the API constraints —
they are not obvious and they are all verified).

- [ ] `scripts/assets/_magick.mjs` — shared helper: one-time WASM init, font
      registration, `MagickColor`/`MagickReadSettings` helpers, the
      ellipse-via-roundRectangle helper, and the bytes-only IO boundary
- [ ] `generate-icons.mjs` — the brand mark drawn in code, PNG size set,
      multi-frame `.ico`, `.icns`, public/web icon copies
- [ ] `generate-banners.mjs` — marketing banner set
- [ ] `generate-social-preview.mjs` — OG / social cards
- [ ] `generate-installer-art.mjs` — `sidebar.bmp`, `dmg-background.png`
- [ ] `generate-installer-header.mjs` — `header.bmp` (24-bit `Bmp3`)

> **Resolve the `header.bmp` conflict.** Two generators have historically
> written the same path with different sizes. Decide one canonical size and
> make exactly one generator own that file.

**Verify:** each generator runs (`node scripts/assets/<name>.mjs`) and produces
its outputs with the expected filenames and pixel dimensions; the produced
artwork is checked visually against the brand palette.

---

## Phase 5 — Test suite

- [ ] **Unit** — transfer resolution, formatting, query building
- [ ] **Contract** — one suite per host resolver against captured payloads
- [ ] **Golden/fixture regression** — the page parser, with a shared fixture
      loader and a single "update goldens" workflow
- [ ] **Integration** — download queue concurrency/retry/throttle, store
      persistence
- [ ] **Extraction** — one suite per archiver adapter, plus a **security suite**:
      path traversal (`../`, absolute paths), symlink/reparse escape,
      decompression-bomb caps, and clean rollback when extraction fails
- [ ] **Component** — React UI with `@testing-library/react` + a DOM environment
- [ ] **Electron main-process** — extend `electronMock.ts`
- [ ] **Smoke / e2e** — decide Playwright vs `scripts/check/live-smoke.mjs`

Layout stays idiomatic Vitest, organised by test type:

```
tests/
  setup.ts
  helpers/          fixtures, tempDir, transport, electronMock, golden loader
  unit/  integration/  component/  contract/  e2e/
```

**Verify:** `node scripts/test/unit.mjs` covers every directory; adding a test
requires only a new file plus imports from `tests/helpers/`.

---

## Phase 6 — Packaging + .NET installer

Two sub-phases kept deliberately apart, so a broken build is attributable.

### 6a — Installer first (gets the design control)
- [ ] `Setup.exe` native bootstrapper — probe for
      `Microsoft.WindowsDesktop.App >= 10`, download and silently install the
      runtime if missing, then launch the installer
- [ ] WPF installer — full custom dark UI in the brand palette
- [ ] Install modes: Per-user (default) · Per-machine (UAC) · Portable
- [ ] In-place upgrade: detect existing install, close a running app, migrate
      settings, remove stale files from the previous version
- [ ] Uninstall: registry entries, shortcuts, data-vs-app separation
- [ ] Silent mode (`/S`) with exit codes for CI/winget
- [ ] Code signing — **reuse the certs in `D:\Tools\Certificates`**

**Verify:** install → run → upgrade over the top → uninstall, on a clean VM, in
all three modes.

### 6b — Replace electron-builder packaging
```
vite build → dist/ · tsc → dist-electron/ · copy prod deps → node_modules/
@electron/asar@4 → app.asar · copy Electron binary → rename · sign
```
- [ ] Rewrite `scripts/build/package.mjs` to do the above instead of delegating
- [ ] Drop `electron-builder` from `devDependencies`
- [ ] Decide the macOS `.dmg` / Linux `AppImage`+`deb` path

**Verify:** `npm audit` returns **0** vulnerabilities and `npm install` shows no
deprecation warnings, *and* the packaged app still launches.

---

## Phase 7 — Docs alignment

- [ ] Confirm every documented feature exists in code before shipping docs
- [ ] Keep platform/version claims in step with the actual build config
- [ ] Branding kit: banner/asset descriptions match what the generators produce
- [ ] Output directory and artifact names documented correctly

**Verify:** grep the repo for stale terms and find nothing that contradicts the
code.

---

## Backlog

- `electron-log` for main-process file logging — a `console.log` from main
  disappears in a packaged app
- Consider `@electron/fuses` for packaging hardening (disable `runAsNode`,
  enable embedded ASAR integrity)
- Decide whether `sharp` or `@imagemagick/magick-wasm` is wanted for image
  tooling, and if so which

### Not needed today — revisit only if the feature appears

- **FFmpeg / media processing.** This app's content is game archives; there is
  no video or audio to process, so a media library would have nothing to do.
  **The one case worth watching:** a game storefront sometimes carries video
  trailers or preview clips. If that is ever added, FFmpeg-as-packaged-libraries
  becomes genuinely useful (transcoding, thumbnail extraction, duration
  probing) and should be introduced *then* — as a designed decision, with the
  licence of the chosen FFmpeg build settled first.

---

## Standing rules

1. **Verify, don't assume.** Plausible-sounding claims in docs and tests have
   been wrong before.
2. **`npm install` rewrites `package.json` with CRLF.** Repo convention is LF.
3. **`HANDOFF.md` and `ROADMAP.md` describe this project.** Keep them about the
   work as it stands — not a log of abandoned approaches.
4. **External reference material stays external.** Consult it, never integrate
   it. No path in the project may point at it, and it must never appear in the
   tree, the build, or the documentation as though it were part of this work.
