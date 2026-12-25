# Changelog

All notable changes to **LZ Launcher** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.11.3] - 2026-12-25

Linux desktop menu category fix placing LZ Launcher under both Games and Internet.

### Fixed

- **Linux desktop menu categories:** updated the `.desktop` template, AppStream metainfo, and fallback desktop entry to declare `Categories=Game;Network;` so LZ Launcher appears under both **Games** and **Internet** on FreeDesktop/KDE menus.

## [0.11.2] - 2026-12-25

### Added

- **Halloween seasonal icons (Oct 1–31):** new Halloween icon variant wired across all 5 platforms alongside Christmas (Dec 1–25) and New Year (Dec 31 + Jan 1).

### Fixed

- **System dark/light color mode & accent detection across all OSes and Linux DEs:** native color-mode detection now checks Windows `UISettings`, macOS `AppleInterfaceStyle`, and the full Linux chain (`GTK_THEME`, XDG Desktop Portal `org.freedesktop.appearance`, GNOME/Budgie `gsettings`, KDE `kdeglobals`, XFCE `xfconf-query`, Cinnamon/MATE, and GTK 3/4 `settings.ini`), paired with explicit CSS `color-scheme` and focus re-checks so Linux desktops (including Debian 13 KDE) match the active OS theme and accent color accurately.
- **Non-Windows compile failures:** the Windows-only holiday icon `resource_id` is now cfg-gated to Windows (it was dead code under `-D warnings` on Linux/macOS), and the mobile holiday-icon loader is cfg-gated to desktop (it referenced the desktop-only holiday module on Android/iOS). All v0.11.11 non-Windows legs failed on these; Windows was unaffected.
- **NSIS sidebar image renders:** `nsis/sidebar.bmp` was a BITMAPV4HEADER BMP, which NSIS MUI rejects at compile time (`warning 5040: Unsupported format`) and silently drops, leaving the installer welcome page blank. The BMP is rewritten with a classic BITMAPINFOHEADER (same pixels, 164x314x24); makensis now accepts and embeds it (verified locally).

### Changed

- **Holiday icons also shipped as files:** the Christmas/New Year `.ico` files now ship as bundle resources alongside the exe-embedded runtime-switching resources, so Windows users can point any shortcut at a holiday icon manually. Date-based switching itself stays in the app template (no background service).
- **Windows holiday switching via Task Scheduler:** Windows registers a per-user scheduled task (daily + at-logon, least-privilege, no elevation) on first launch; its shipped PowerShell script repoints this app's shortcuts at the holiday icon on variant dates (Christmas Dec 1–25, New Year Dec 31 + Jan 1) and back to the default afterwards — so switching happens on boundary days even when the app never launches. The NSIS uninstaller removes the task (kept across updates). The same daily task also checks the app's official GitHub repo for the latest published release and records it in an app-data state file (surfaced in-app); its desktop balloon follows the app's notification toggle (enabled-marker file) like every other notification.
- **Build invocation cleaned up:** release legs pass `-p/-a/--bundle-targets` explicitly and `--config windows-signing.conf.json` (a plain Tauri merge config) when signing is prepared, instead of generating a consolidated `build.config.json`. Taurifier's `--config` no longer conflates builder keys with the Tauri merge.
- **Release rollback:** the patch releases between v0.11.1 and this version shipped with incomplete download sets and have been withdrawn. This release resumes from v0.11.1 — the last complete release — and restores the full asset set.
- **Holiday icon switching restored (all platforms):** seasonal icons apply automatically again — Windows (Task Scheduler + shortcut repointing), Linux (systemd user timer + XDG desktop-entry shadow), macOS (Dock tile while running), Android (launcher activity-alias), and iOS (alternate app icon). The variant `.ico` files continue to ship inside the exe and as standalone files for manual shortcut use.

## [0.11.11] - 2026-12-24

### Fixed

- **Outer installer signing after inner signing:** every Windows leg built and inner-signed successfully in v0.11.10, but the staged NSIS setup exe itself was left unsigned (`NotSigned`), so signature verification failed and no Windows artifacts were uploaded. The staged setup/MSI are now signed with osslsigncode after bundling (the same inner-then-outer order as the Electron builds); the earlier skip-outer-when-inner-configured gate is gone.
- **Version-selective bundle staging:** the bundle directory can contain the previous version's deb/rpm alongside the current one, so `cp deb/*.deb <file>` failed with multiple sources. Staging now selects the files matching the current `VERSION` for every format.

### Changed

- **New default icon:** the plated master (solid black tile, bevel, inset hairline) with the current LZ Launcher art, icon sets regenerated from it.
- **Holiday icon variants at runtime:** Christmas (Dec 1-25) and New Year (Dec 31 + Jan 1) variants are embedded in the exe and selected by the app itself at startup by local date — window/tray icons swap and Windows shortcuts repoint at the matching icon resource; default icon resumes outside those windows. The installer also gains the Taurifier sidebar image.
- **Shared mobile module:** the split Android/iOS platform modules are consolidated into the single shared `mobile` module used by the template (this app ships Android only).

## [0.11.10] - 2026-12-24

### Fixed

- **Unquoted sign-script path in the signing merge config:** single quotes around the absolute `sign-windows.ps1` path were passed through doubled by the bundler (`''D:\...\sign-windows.ps1''`), so pwsh rejected the argument and every Windows leg failed at inner signing (v0.11.9). The path now goes unquoted (runner workspace paths contain no spaces).

## [0.11.9] - 2026-12-24

### Fixed

- **Absolute sign-script path in the signing merge config:** the bundler invokes the custom sign command from a working directory where the relative `scripts/sign-windows.ps1` path does not resolve, failing every Windows leg at inner signing (v0.11.8 — the app exe compiled and the foreign-arch skip logic was ready, but pwsh never found the script). The generated merge config now carries the absolute checkout path.

## [0.11.8] - 2026-12-24

### Fixed

- **Custom Windows sign command skips foreign-arch PEs:** Tauri's built-in signtool signing failed the bundle on bundled ARM64 7z.dll resources when signing from the x64 runner ("file format cannot be signed because it is not recognized" — the app exe itself signed successfully first); signing now goes through `scripts/sign-windows.ps1`, which signs only host-arch PEs and skips foreign-arch payloads.
- **Android builds retry transient Maven 429s** (3 attempts, 45s backoff — the v0.11.7 Android leg died on a Maven Central rate limit after the Rust compile succeeded), and the Android attach job fails loudly when nothing staged instead of passing with manual-build rows only.

## [0.11.7] - 2026-12-24

### Fixed

- **Bundle directory resolved after the build:** the find-based bundle resolution ran before the build invocation, where the output dir does not exist yet — `find` exited 1 under `pipefail` and killed every desktop leg before compiling (v0.11.5 release; the v0.11.3 legs had failed on the guessed path instead). Resolution now runs after each branch's build, before the copies that consume it.

## [0.11.6] - 2026-12-24

### Fixed

- **Complete PE version metadata on Windows binaries:** bundle publisher/copyright and purpose-written short/long descriptions are now set, so the app exe and installers carry CompanyName/LegalCopyright instead of the empty metadata that drew a false trojan flag on the v0.11.3 setup (Defender static analysis flags metadata-empty binaries even when signed). Note upstream Tauri derives FileDescription from the product name; the descriptions complete the remaining metadata and bundle descriptions.

## [0.11.5] - 2026-12-24

### Changed

- **Windows inner signing + consolidated build config:** release legs now sign the inner app exe during bundling (certificateThumbprint + RFC 3161 timestamp from the org codesigning secret via a CI-generated Tauri merge config) instead of only the outer installer afterwards, and desktop legs build through one consolidated `build.config.json` (platform/arch/bundleTargets + tauri merge) consumed via Taurifier's programmatic API. Taurifier lock bumped to 53.2.5.

## [0.11.4] - 2026-12-24

### Fixed

- **Builder bundle dir resolved by search:** desktop legs copied bundles from a guessed `<Product With Spaces>-tauri` path, but the builder strips spaces on Linux (`LZLauncher-tauri`), failing the copy after a successful build (v0.11.3 Linux legs). The bundle directory is now located with `find` over the builder output.
- **Assets table hidden until filled:** publish emits only the heading and invisible slot markers; the table header and each platform's rows appear only when that platform's attach fill edits its dedicated slot (previously pending rows rendered as broken raw text around the markers).

## [0.11.3] - 2026-12-24

### Changed

- **Dependencies:** chore(deps): bump @helix-origin-dev/taurifier to 53.2.4 (lockfile) (automated Dependabot patch release)

## [Unreleased]

## [0.11.2] - 2026-12-24

### Changed

- **Device-derived theme (system palette, fonts, and accent):** the app palette now derives entirely from the operating system at runtime (CSS `Canvas`/`CanvasText`/`AccentColor` system colors with `color-mix`, plus native accent reads on Windows) and always follows the system light/dark mode — the custom accent-preset picker is removed (Settings carries a System Theme & Accent row) and fonts use system generics. Light mode is dimmed slightly toward the text color for contrast.
- **Installer aligned on the stock maintenance template:** the custom dark NSIS template is replaced by the shared stock-scheme maintenance template (Update/Upgrade, Repair/Reinstall, Uninstall with optional delete-all-data, Portable), matching the other Taurifier apps; the installer uses the stock NSIS/MUI color scheme.
- **App icon and branding regenerated** from the new official master artwork (`src-tauri/icons/source.png`): full `tauri icon` sets (ICO/ICNS/PNG/Square/Android/iOS), portal favicons/logos/banners, and the branding kit regenerated and verified.
- **Release workflows are per-repo again, commands updated:** `release.yml` and the hourly `release-scan.yml` build in standalone plain-named matrix jobs per platform (Build Windows / Build Linux / Build macOS / Build Mobile, native per-arch runners, Android grouped under Build Mobile) via `scripts/build-app.mjs` Taurifier forwarding with `RUSTFLAGS=-D warnings`; release notes use the single unified Assets table with manual-build rows for missing formats, attach staging fails loudly when a needed arch stages nothing, and the publish job verifies once (typecheck + frontend build) for all legs. The lab repo carries manual-trigger DryRun copies of these workflows for testing (mutations stubbed, no releases/issues).
- **Taurifier devDependency:** bumped to `latest` (lockfile-pinned 53.2.3), picking up the builder fixes (POSIX npm resolution, workspace install, `src-tauri/target/<channel>` output) that the previous 53.0.0 pin lacked.
- **Hard-wrap formatter adopted:** `scripts/format-md.mjs` local copy + `format:md` script and a `format-fix` workflow keep repo markdown unwrapped (single-line prose/bullets).

### Fixed

- **Android Gradle warnings ported fixes:** Java 17 + Kotlin `jvmTarget` alignment and the sanctioned AGP deprecation suppressions in `scripts/android/patch-manifest.mjs`, keeping the warnings-as-errors gate green on Android.
- **Dependabot patch-release derivation:** the version derivation now takes the numeric max of `VERSION` and `package.json` (warning on disagreement) instead of trusting `VERSION` alone, so patch releases can no longer regress the version stamps.

## [0.11.1] - 2026-12-23

### Fixed

- **Installer icon:** the generated icon set was bad (gradient placeholder artwork) — regenerated every icon (ICO multi-frame, ICNS multi-size, PNG/Square/Android/iOS sets) from `src-tauri/icons/source.png`, and pinned `installerIcon`/`uninstallerIcon` explicitly in the NSIS config.
- **Custom NSIS installer template** (`src-tauri/nsis/installer.nsi`, forked from Tauri's default): adds a maintenance page when a previous installation is detected — Update/Upgrade, Repair/Reinstall (uninstalls the old version first, then installs fresh), Uninstall (with optional delete-all-app-data), and Portable (user-chosen folder, no shortcuts or registry entries) — replacing Tauri's two-option reinstall page.
- **Dark installer:** the custom NSIS template detects the system dark-mode preference (high-contrast aware) and themes the whole installer dark — immersive dark title bar, per-page dark callbacks, and a themed maintenance page.
- **Workflows:** `actions/setup-java` bumped v4 → v6 (Node 24 LTS actions runtime; v4 targeted the deprecated Node 20 runtime).
- **Dependencies (majors, verified by typecheck + production build):** TypeScript 5.9 → 7.1 and Sass 1.x → 2.2; no source changes were required.
- **Warnings cleanup:** Android-target lib warnings fixed (unused-mut allows on cfg-gated locals in commands.rs/window.rs, _window rename, dead-code allows on to_accelerator, LauncherProfile, and the Android platform hooks) — the app lib now compiles warning-free on Android and desktop.
- **Installer polish:** maintenance-page radio/checkbox text uses transparent backgrounds (fixes ghosted/doubled delete-all-data text) and the finish-page desktop-shortcut row is themed dark like the rest of the installer.
- **Portable on fresh installs:** the NSIS maintenance page no longer skips when no previous installation is detected — fresh installs offer Normal and Portable choices (Repair/Uninstall disabled).
- **macOS signing:** ad-hoc signing (`signingIdentity: "-"`) so arm64 builds launch without a paid certificate.

## [0.11.0] - 2026-12-22

### Breaking changes

- **Engine swap: Electron → Taurifier (Tauri v2 native webviews):** the app shell, IPC bridge, downloads, and packaging are rebuilt on Tauri v2 via Taurifier template methods. The React storefront UI is ported onto the Taurifier runtime (native platform webview, stock platform user agent); the Electron main process, hidden-browser extraction, and the custom Electron installer shell are removed. Release assets now use Tauri's own bundle installers (Windows NSIS + MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK/AAB; x64 + arm64 where supported). Existing installs must uninstall and reinstall once — app data carries over via the same stable identifier.
- **SFW blur is now an age/login gate:** there is no SFW toggle anymore. Unauthenticated sessions are always blurred, and any click outside Settings while signed out goes straight to the login section. Signing in lifts the blur (the boss key still forces it instantly).

### Added

- **Durable persistence:** API cache and library/settings persist in the SQLite store (write-through + hydrate on launch); in-flight downloads restore from per-game sidecar records and resume after relaunch (paused stays paused); installed games are rediscovered by scanning the library/downloads folders against `lz-metadata.cbz` sidecars.
- **Steam bulk-add (Settings → Storage & Extraction):** one action adds every installed game to Steam as a shortcut in the "LewdZone" collection with grid artwork (icon/portrait/wide/hero from the cover), deduplicated, with a timestamped `shortcuts.vdf.bak` written first.
- **Programmatic download resolvers:** per-host plugins (Pixeldrain, Gofile, FileKnot, Transfaze, Anonzip, Catbox, MEGA via megajs streaming) resolve transfer links fully in-process — no popup/child windows in the download flow.
- **Two-way favorites sync:** the Settings sync button pushes/pulls favorite changes against the last-synced baseline, so removals propagate in both directions instead of resurrecting; conflicts resolve local-wins and are reported.
- **Add-to-Library picker:** one bookmark-style picker on cards and the game page manages Favorite + collection membership (Playing/Backlog/Completed/custom) without sideloading to the site.
- **Smart grids:** dashboard rails and the catalog size from the actual viewport (CSS auto-fill + JS column slicing, the NH Reader system), so item grids fill complete rows cleanly at any window size, device, or resolution.

### Changed

- **Settings:** account/login card moved to the top; aligned card grid with wide Vault card (no empty slot); flat accent swatches in the exact preset color; default storefront platform is now derived from the user's OS.
- **Social surfaces removed:** comments, written reviews, the Community page, and the Requests page are gone (site features, not launcher features); star ratings remain, score-only. The Dashboard's remote profile panel is replaced by a fixed-size Updates Available card, and Continue Playing/Downloads are fixed-size paired cards.
- **App icon:** new no-glass bevel icon (official LewdZone artwork on a black tile) for the app bundle and in-app branding.
- **Release workflows:** `release.yml`/`release-scan.yml` remade for Tauri v2 (publish-first slots, per-platform Tauri bundle legs, hourly scan backfill); `ci.yml` now runs the lab `tauri` gate profile.

### Fixed

- **Android release build:** desktop-only surfaces (menu, tray, global-shortcut/single-instance/window-state/autostart plugins, maximized-at-start, dock counter badge) are now `cfg(desktop)`-gated so mobile targets compile, and the Android JNI helpers' lifetime signatures are corrected for jni 0.21.
- **macOS release build:** `TitleBarStyle` import corrected to the Tauri 2.13 crate-root path (`tauri::TitleBarStyle`) with the renamed Transparent/Overlay variants.

## [0.10.0] - 2026-12-18

### Added

- **Dual-Phase API Engine (`BrowserAPIEngine` + `LewdzoneFeedEngine`):** introduced an event-driven, zero-polling hidden Chromium browser-session background service (`src/main/services/browserApiEngine.ts`, `images: false`, persistent `persist:lz` session, genuine desktop Chrome UA, disposed on `before-quit`) wired into `lewdzoneClient.ts`, coupled to a main-process deterministic disjoint slug-slot engine (`src/main/services/lewdzoneFeedEngine.ts`, `store:getFeedPage`) backed by extended encrypted in-memory + disk cache TTLs (`10m` / `6h`).
- **Background worker & async archive I/O (`src/main/workers/parseWorker.ts`, `parseWorkerClient.ts`, `sidecarZip.ts`):** offloaded catalog/detail/home HTML parsing to a dedicated worker thread and switched `lzsidecar://` ZIP reads to async libuv I/O so main-thread IPC never stalls.
- **Owned Back navigation (`src/renderer/App.tsx`):** added a deterministic non-looping history stack and titlebar Back button.

### Changed

- **Strict 4×8 desktop / 1×8 mobile grid, flush covers, & DPI-scaled controls (`CatalogPage.tsx`, `CatalogPage.module.scss`, `GameCard.module.scss`, `GameCover.module.scss`, `Button.module.scss`, `Badge.module.scss`):** standardized desktop grids to strictly **4 rows × 8 cols (32 slots)** and mobile to single-column max-8, locked edge-to-edge `object-fit: cover` covers inside zero-padding stretched cards, removed card hover translate, and converted buttons/badges to DPI-aware `rem` sizing.
- **Strict packaging icon checks (`scripts/build/package.mjs`):** packaging now fails fast if required platform icons (`windows/icon.ico`, `macos/icon.icns`, Linux AppImage icon, or `build/icons/`) are missing.

### Fixed

- **Icon fallback & dev DevTools (`src/main/services/appIcon.ts`, `src/main/index.ts`):** passed native `.ico` paths to `win.setIcon()` at creation and `ready-to-show`, restricted runtime fallback strictly to the packaged app executable (never framework `electron.exe`), and enabled detached DevTools in dev mode.
- **Catalog refresh & detail hygiene (`lewdzoneClient.ts`, `GameDetailPage.tsx`):** wired real `forceRefresh` + in-flight request deduplication, stale detail state reset, and on-demand comments.

## [0.9.1] - 2026-12-18

### Changed

- **Split installer resources & Welcome prep progress (`scripts/build/installer.mjs`, `Launcher.cs`, `main.cjs`):** separated setup payload into `embedded.zip` (Electron runtime cached by `runtimeStamp`), standalone `app.asar` (refreshed in place by `appStamp`), and standalone `engine.exe` (`--extract-engine` with progress reporting), updated splash wording, and added Welcome-page engine-prep progress gating `Next` until ready (`/S` waits automatically).
- **Portal & release workflow alignment:** updated shared `portal/_sass/content.scss`, `portal/scripts/build-pages.mjs` (`ASSET_VERSION = '20261218a'`), and `.github/workflows/release*.yml` with failing-step error-log extraction and bounded autofix PR chaining.

## [0.9.0] - 2026-12-18

### Added

- **Standalone Android app (Capacitor):** builds standalone universal Android APKs via `@capacitor/android` with dedicated native plugins (`HelixSecureStorage` AndroidKeyStore AES-GCM, `HelixSafeBrowser` isolated WebView sessions, `HelixAndroidGames` Range-resuming APK/ZIP/APKS/XAPK downloader and `PackageInstaller` / `FileProvider` installer), a 5-tab mobile navigation layout (`Home`, `Store`, `Library`, `Queue`, `Account`), and automated unsigned/gated-signed APK release & hourly scan jobs (`android-apk`, no iOS builds).
- **App Drawer Hidden Apps integration (opt-in):** Settings on Android displays the detected active Home Launcher (with dedicated profiles and menu paths for Smart Launcher, Nova Launcher, Lawnchair, Niagara Launcher, Microsoft Launcher, Action Launcher, Hyperion, POCO Launcher, Total Launcher, AIO Launcher, Kvaesitso, Samsung One UI Home, Pixel, OxygenOS/ColorOS, and MIUI/HyperOS) and adds an opt-in toggle to open the launcher's Hidden Apps menu automatically after game APK installation.

### Changed

- **Direct-only in-app download providers:** removed third-party download providers that forced child browser windows / external human-verification modals (`Buzzheavier`, `MediaFire`, `Vikingfile`, `AkiraBox`, `DataNodes`, `Workupload`, `UploadHaven`, `UploadNow`, `Mixdrop`, `Google Drive`, `KrakenFiles`, `Files.fm`), standardizing on automated in-app resolvers (`Pixeldrain`, `Gofile`, `Anonzip`, `Catbox`, `MEGA` [desktop], `FileKnot`, `Transfaze`).
- **Start Menu shortcuts:** Windows Setup installs the Start Menu shortcut under the publisher folder (`HELIX Origin\LZ Launcher.lnk`) instead of a standalone per-app folder, and cleans up legacy per-app Start Menu shortcuts on upgrade and uninstall.

### Fixed

- **Packager sign logline:** the `--sign` step no longer warns "code signing is not wired yet" — it now correctly reports that the app binary is unsigned by design and installer signing runs in the installer step (log-only; no behavior change).

## [0.8.4] - 2026-12-18

### Fixed

- **Card status pills no longer stretch:** cover overlay badges (`Installed`/`Finished`/`Ongoing`) rendered as oversized blobs when the opposite corner wrapped to two rows — the overlay row now top-aligns and badges never stretch (`align-items: flex-start`, badge `flex: none`).
- **Broken thumbnails fixed (shared SafeImage handler):** every remote cover/art surface now renders through one handler — load failures after a src change reset state and degrade to the themed fallback (or a transparent pixel) instead of the browser broken-image glyph; `GameCover` refactored onto it (its failed state no longer sticks across hover-cycled previews).
- **Title-bar icon refreshed:** `src/renderer/assets/app-icon.png` was the pre-regeneration mark — re-copied from the current branding kit (256px dark) so the title bar shows the new game-controller artwork.
- **Legacy default-path migration:** persisted settings/library paths containing the old `LewdZone Launcher` segment (pre-rename installs) are remapped to `LZ Launcher` on load — affected libraries resolve again instead of pointing at dead folders; launched-game window titles and install toasts also drop the old name.
- **Exit can no longer hang on background flushes:** the quit-time store/download-queue/vault flush is bounded by a 3s deadline, so tray Quit exits on the first attempt even if a background writer stalls (previously a stalled flush left the app alive until Quit was clicked again).
- **Installer first launch:** the single-file setup stub now shows a splash while the one-time payload extraction runs and keeps the extraction cache under `%LOCALAPPDATA%\HELIX-Origin\` instead of `%TEMP%` (survives temp cleanup, so repeat launches stay instant).

## [0.8.3] - 2026-12-18

### Changed

- **Branding icons regenerated (org raster standard):** new purpose-fit game-controller app icon across the full branding kit (masters, favicons, banners, social cards, platform icon bundles); `build/icons/` refreshed as an exact mirror of `branding/icons/`.

## [0.8.2] - 2026-12-17

### Fixed

- **Packager sign logline:** the `--sign` step no longer warns "code signing is not wired yet" — it now correctly reports that the app binary is unsigned by design and installer signing runs in the installer step (log-only; no behavior change).

### Changed

- **Release workflow is now notes-only:** it creates the release with template-rendered notes and pre-appended packaging slots; it no longer searches CI packaging artifacts or builds assets in the release flow.
- **Standalone packaging workflow:** `packaging-build.yml` (daily check + manual dispatch with explicit tag) builds Windows/Linux/macOS assets in per-platform matrix legs with stagger slots, attaches them to the latest release, and fills only its own notes slots. Versions and shipped assets are unchanged by this rework.
- **CI is validation-only:** branch/PR CI runs the lab quality gate; the lab test suite never packages or consumes macOS runners (its electron-package profile is retired).
- **macOS x64 packaging fix:** ad-hoc codesigning now seals bare Mach-O helper binaries (e.g. Electron Framework's `app_shim_loader`, unsigned upstream on x64 builds) deepest-first before their frameworks — `codesign` previously rejected the framework with "code object is not signed at all". Packaging caches are also arch-scoped so x64/arm64 legs can never poison each other.

## [0.8.1] - 2026-12-17

### Fixed

- **Installer engine (NSIS plugins, org standard):** LockedList gate — an update or uninstall attempted while LZ Launcher is running now aborts before any file is touched, with the locking instance named in the install log (previously files could be half-overwritten). WinShell stamps Start Menu/Desktop shortcuts with the runtime AppUserModelId (`com.helixorigin.lzlauncher`, extracted from the main process at build time) so taskbar grouping, pinned icons, and notifications resolve to LZ Launcher.
- **Installer sidebar overlay:** corrected copy that still carried another app's tagline/features ("DESKTOP VIDEO PLAYER / True Hard Filters / Built-In AdShield / Offline Video Library") — now LZ Launcher's own ("DESKTOP GAME LAUNCHER", Multi-Host Download Manager, Save-Preserving Updates, Offline Game Library).
- **Modern-XP visual alignment (org standard):** installer gains the bevel separator between sidebar and content, 44px topbar row, and standard 38×28px captions; app primary/secondary buttons adopt the installer's gradient + deep-border + inset-bevel treatment (new `$color-accent-deep` token).
- **Modern-XP completion (apps + installer):** the full sunken-bevel/flat-plastic system now covers every element — solid darker content ground, engraved panels/buttons/bar keys (no bubbled raised keys), gloss color-blend on hover/fills, 4px key/input radii, red gloss close key, sunken inputs/progress, soft-filled dock glyphs, Tahoma UI + Trebuchet headings — in the app and the Setup installer alike, per the org palette now locked in helix-standards.
- **Release asset filenames are version-free:** Linux tarball/AppImage/deb (and macOS DMG) no longer embed the version in their filenames — like the Setup exe, the version lives in the tag and release title (internal package metadata still carries it).
- **All-arch releases:** packaging now produces arm64 assets alongside x64 on Windows and Linux (arm64 7-Zip pins where bundled; aarch64 AppImage tooling; `-arm64` Setup suffix on Windows).
- **Community opens in-app:** Developers now open a games view (shared ListGamesView with enrichment/preview, fed by a new `getDeveloperGames` store call) instead of the browser; blog posts open an in-app reader (parser-sanitized article HTML with absolutized media); leaderboard users open an in-app detail panel (external profile remains one button inside it). Lists/A–Z already opened in-app and are unchanged. List/catalog pagination is now fixed-position (pinned pager in the fixed-height column; sticky bottom bar on Catalog) so arrows never jump on short last pages.
- **Page-space audit fixes:** Settings is no longer a narrow centered column — cards now lay out in a mixed-size grid at the standard content measure (wide Storage/Tags/Disclaimer cards, paired Appearance+AdShield and Mirror+Vault panes, collapsing to one column when narrow). Community and Requests columns aligned to the same `$content-max-width` measure as every other page.

## [0.8.0] - 2026-12-16

Ground-up rebuild of LZ Launcher on the HELIX Electron standard (Windows/macOS/Linux): custom packager (no electron-builder), org-standard Setup installer (custom shell + NSIS engine), full storefront/download/library surface, and native packaging — signed Windows installer, Linux deb/AppImage/tarball; macOS source-build only.

### Added

- **Foundation:** modular `scripts/` tooling over a shared kernel, `VERSION` as the version source of truth, both TypeScript projects, per-OS platform adapters, sandboxed preload with a typed `window.desktop` bridge, and the thin lab-gate CI caller.
- **LewdZone storefront:** parser-verified home rails, catalog with keyword/platform/engine/state/tag filters, game detail with version switching and per-version notes, community-mirror unlock for signed-in users, and dynamic tag catalog.
- **Download engine:** transfer-token resolution, native-tier host resolvers (Pixeldrain, Gofile, Anonzip, Catbox, FileKnot, Transfaze) plus MEGA streaming via megajs, smart-install mirror failover with health tracking, split-archive groups, pause/resume with HTTP Range, bandwidth throttling, SHA-256/MD5 verification, and the ad-blocked Safe Download View for interactive hosts.
- **Extraction:** bundled official 7-Zip 26.06 set (SHA-256-pinned at packaging into `resources/bin`, nothing downloaded at runtime) with an OS-tar floor, post-extract Zip-Slip verification, wrapper flattening, and Unix exec-bit fixing. Game folders carry a CBZ-style `lz-metadata.cbz` sidecar (full catalog metadata + cover/screenshots) and downloads persist via per-task sidecars in the downloads folder.
- **Library & launcher:** engine-aware launch-target detection, play/pause tracking, collections, local imports, folder-scan adoption with catalog enrichment, save-game backup/restore, and in-place updates with save preservation.
- **Community & account:** remote profile collections (favorites/history/lists/notifications), game reviews and comment posting, game-request voting, broken-link reports, and the Update Center with scheduling (due items notify only — never auto-install).
- **Account & privacy:** password-only LewdZone sign-in (password never stored; no session-token import), PBKDF2 privacy PIN lock, boss key, deny-all session permissions, OS-encrypted host credential vault, and AdShield (EasyList/EasyPrivacy + custom LewdZone/file-host rules).
- **UI:** frameless shell with full-width bottom bar, Dashboard/Catalog/GameDetail/Library/Downloads/Settings/Profile/Community/Requests pages, accent presets, and SFW cover blur.
- **Distribution:** signed Windows Setup installer (custom wizard over the embedded NSIS engine), Linux `.deb`/AppImage/tarball, docs portal at lz-launcher.helix-origin.club, and hub catalog entry.

## [0.7.1] - 2026-12-12

### Fixed
- **7-Zip download (Settings → Optional Tools):** the download-page resolver matched only bare `7z…` hrefs, but 7-zip.org now links GitHub release assets (plus legacy `a/…` paths), so no archive was ever found. The resolver now matches by file basename across all hrefs and resolves relative links correctly. Extraction also now prefers the full `7z.exe` over the limited `7za.exe`, so the managed download actually provides the full format range including RAR. On Windows the managed download now fetches the official NSIS installer and unpacks it with the bundled `7za` (the portable extra archive contains only limited `7za` binaries), installing `7z.exe` together with its codec DLLs.

## [0.7.0] - 2026-12-12

### Added
- **Full 7-Zip extraction support:** Settings → Optional Tools can detect a system full `7z` or download the official portable build into the app cache. Extraction now prefers the full binary (managed download, then system install) over the bundled `7za` fallback, enabling RAR archives and the full format range. The bundled `7za` remains the automatic fallback.
- **Back Navigation Restoration:** Opening a game and pressing Back now restores the exact catalog page/sort/scroll position, and Profile/Community member lists reopen at the same list, page, sort, and selected game instead of dropping to the section root.
- **Dashboard enhancements:** Featured Spotlight hero and New Releases rail merged in from the former Discover page, plus Library Storage and Store Cache stat cards and a live Active Downloads panel with progress.

### Changed
- **Storefront cache hardening:** the in-memory cache is now LRU-capped (300 entries, access-order eviction), disk persistence (encrypted format v3) carries separate memory/disk TTLs per resource (longer-lived detail/tags/stats/A–Z entries survive restarts; signed-URL detail data stays capped at 1h on disk), and persisted entries are kept by most-recent use. Older v2 cache files are discarded and rebuilt.
- **Discover page consolidated into Dashboard:** the separate Discover view is removed from navigation (legacy `discover` navigation lands on the Dashboard, which now carries its hero spotlight, Popular, Recently Updated, and New Releases rails).

## [0.6.1] - 2026-12-11

### Changed
- **Repository renamed `lewdzone-launcher` → `lz-launcher`** (org app-naming convention; the app itself was already named LZ Launcher). Docs now live at `lz-launcher.helix-origin.club`; GitHub redirects the old repo/URL paths. User data folders are unaffected (legacy `LewdZone Launcher`/`lewdzone-launcher` folders still migrate automatically).
- **Custom-drawn LZ Launcher icon**: replaced the resized LewdZone site icon with a custom-generated geometric LZ monogram drawn in code by `scripts/assets/generate-icons.mjs` (org-standard frame with the cyan → indigo → crimson gradient blend, matching R34V Player), and regenerated the full branding kit from it — master/transparent mark, PNG/ICO/ICNS sets, public & mdBook favicons, installer art, social cards, and banners. The now-obsolete `scripts/assets/standardize-master-border.mjs` (which re-wrapped an external master) was removed; the generator draws the standard frame natively.

## [0.6.0] - 2026-12-11

### Removed
- **Remote Library tab from Profile**: the Profile view no longer carries a separate Remote Library tab.
- **Android app support**: the Capacitor Android companion app, its build/release job, and bundled platform bridges are dropped (untestable locally and a growing clutter/conflict surface as desktop features expand). Desktop support for Android *games* (`.apk` downloads and ADB sideloading to phones/emulators from Windows/macOS/Linux) is unaffected.

## [0.5.0] - 2026-12-11

### Added
- **In-app list display**: clicking a Profile or Community list now opens the list inside the app (title/author/games/views header, Rank / Most viewed / Recently updated sorting, fixed-size paged rows with navigation arrows, and a selected-item preview sidebar with cover, screenshot thumbnails, synopsis, tags, and Download/Details actions into Game Detail), backed by a session-authenticated `store:getListGames` fetch with auth-scoped caching. The source list remains available via "Open on LewdZone".
- **Offline lists parser check** (`npm run check::lists`): synthetic-fixture assertions for profile/community list parsing and list-page row extraction, with no network access.

### Fixed
- **Profile Lists parsing**: lists created on LewdZone now display reliably. The parser handles absolute and profile-prefixed list URLs, titles from headings/aria-labels/image alt/plain text (with `View`/`Edit` verb prefixes stripped), split cover/title/edit anchors merged per list, and count formats (`12 games`, `Games: 12`, `1.2k views`, `Automatic`). Edit-only rows yield the list view instead of the editor. Compact-markup text is joined with spaces so sibling-element counts/badges parse correctly.
- **My Lists / Saved Lists grouping**: Profile lists mirror the site's sections with visibility badges (System/Public) and saved-row author/save counts parsed from meta lines; summary/index cards are excluded.
- **List-page row data**: fallback game rows now carry developer, state, version, excerpt, rating/votes, views, tags, and updated stamps, and list games are enriched from canonical Game Detail for complete preview data.

### Changed
- **Profile list covers** respect the SFW Cover Blur setting, and list stats lines no longer render stray leading separators.

## [0.4.2] - 2026-12-11

### Fixed
- **Catalog/store engine badges**: the engine is back in the pill overlay and no longer prepended to game titles. The parser now reads the site's `.lz-eng` title span as the engine, parses `.gc-dot` released/updated segments correctly (previously the release date landed in the engine field), and `normalizeGameSummary` strips any engine prefix from titles as a safety net.
- **Profile Favorites cards**: uninstalled favorites now render with the same card design as installed ones. Profile collection games are enriched from their canonical Game Detail (engine, version, platforms, state, developer, rating/views, tags), so the only difference left is the Installed badge.

### Changed
- **Community Developers tab polish**: uniform 16/9 landscape cover strip (no more portrait-cropped covers or uneven card heights), hover lift/zoom with an external-link arrow, monogram fallback when a developer has no covers, SFW Cover Blur now respected on developer and member-list covers, and pluralization fixes in meta lines.

## [0.4.1] - 2026-12-11

### Changed
- Standardized the master logo border to the org-wide frame (rounded rect inset 40, radius 220, 28px gradient stroke @1024) via the new `scripts/assets/standardize-master-border.mjs`, and regenerated all icons: branding PNG sizes/ICOs, Electron `build/icons` (ico/icns/png), public web icons, mdBook favicons, and Android launcher mipmaps. `generate-icons.mjs` now also syncs the branding kit so it cannot drift from the app icons.
- Regenerated all social cards (GitHub, OpenGraph, X/Twitter) and platform banners as **brand-only assets** — no UI screenshots, version numbers, or outdated "account-free" claims — so they stay current as the interface evolves. `npm run assets::social` now emits all three social sizes, and the new `npm run assets::banners` regenerates the five banner sizes with the **LZ Launcher** wordmark.
- Refreshed the mdBook landing page with 0.4.0 highlights (Dashboard, Community, Profile sections, Update Center) and corrected sign-in documentation to credentials or browser session token.

### Removed
- Deleted the outdated Discover UI preview screenshots (`docs/images/preview-discover-*.jpg`) and their references in `README.md`, `docs/index.md`, `docs/user/storefront-and-discovery.md`, and `docs/user/privacy-and-security.md`. Social images no longer embed preview screenshots.

## [0.4.0] - 2026-12-10

### Added
- **Dashboard** command center with library/update/download/favorite stats, quick actions, Continue Playing, community shortcuts, and live storefront rails.
- **Community** view with Developers, Member Lists, Blog & News, A–Z Index (900+ titles with instant filtering and in-app game navigation), and Leaderboard tabs (ranked members plus the points rules table), backed by new parsers and cached `store:get*` IPC handlers.
- **Optional browser session-token sign-in** (`__Secure-authjs.session-token` import) alongside username/password, with an "Open session.json" helper, masked paste field, and live verification before the token is accepted.
- **Update Center**: per-game Update Now through the save-preserving Smart Install path, `datetime-local` scheduling persisted in settings, and due notifications that never install automatically or touch running games.
- **Per-user LewdZone profiles**: credentials sign-in, Favorites, Remote Library, Play History, Lists, and Notifications with Mark All Read; community comments, ratings/written reviews, broken-link reports, and game-request browsing/voting.
- **Shared game-card logic**: `shared/gameSummary.ts` normalization and a shared `GameCover` artwork block used by catalog, Dashboard, Profile, and My Library cards.
- **Persistent encrypted storefront cache** with TTL memory hydration, debounced atomic writes, a 200-entry cap, and auth-scoped cache keys.
- Downloads summary cards and All/Active/Paused/Finished filters, `autoCheckUpdatesOnLaunch` setting, single-instance lock with focus/restore on second launch, and a themed Game Detail historical version selector.

### Changed
- In-app branding is **LEWDZONE / LewdZone Launcher** while the external product identity remains **LZ Launcher**.
- Account sections (Favorites, Remote Library, History, Lists, Notifications) now live exclusively in **Profile**; **My Library** lists installed titles with collection filters only and no longer duplicates Favorites as a filter or renders uninstalled remote cards.
- **Rate & Review** panel redesigned with an average-score card (fractional star fill, rating count), hover/keyboard-preview rating stars with labels, saved-rating pill, and a review editor with approval guidance and character counter.
- Dashboard community links and update stats deep-link into the in-app Community tabs and Update Center instead of opening external pages.

### Fixed
- Image-only profile/favorite cards no longer display raw URL slugs as titles; parser label fallbacks and slug humanization keep titles readable, and missing artwork now renders a proper fallback tile.
- Sparse profile cards backfill engine, version, and platform details from the installed library entry.
- `transferResolver` posts through the authenticated LewdZone session so community-mirror downloads work for signed-in users, and repeat launches no longer open an unauthenticated duplicate window.
- Launch-time update checks now wait for the library to hydrate instead of completing before any games are known.

### Security
- The persistent storefront cache is encrypted at rest with Electron `safeStorage` (DPAPI / Keychain / libsecret), refuses to persist when real encryption is unavailable (including Linux `basic_text`), discards legacy plaintext payloads, and uses separate `auth`/`guest` cache scopes with a generation guard against resurrecting cleared data.
- Imported session tokens live only in the encrypted `persist:lz` cookie partition, are never logged or written to plaintext config, and are cleared on sign-out.

## [0.3.0] - 2026-12-09

### Added
- Added a styled **LewdZone Official Discord** button/badge (`shared/links.ts`, `src/components/ui/DiscordButton.tsx`) in the Sidebar and Settings **Community & Disclaimer** card that dynamically resolves the Discord invite link from LewdZone's site navigation (`parseSiteDiscordUrl` with strict Discord invite validation and built-in fallback `https://discord.com/invite/yWuYPHM`), plus matching Discord badges/buttons and non-affiliation disclaimers in `README.md`, `docs/index.md`, and `docs/user/troubleshooting.md`.

## [0.2.0] - 2026-12-09

### Added
- Shared `CoverOverlayBadges` component (`src/components/ui/CoverOverlayBadges.tsx`) consolidating frosted high-contrast overlay badges and top gradient scrims across `GameCard`, `LibraryPage`, `DiscoverPage`, and `GameDetailPage`.
- Persistent background `node:worker_threads` worker (`electron/workers/fsWorker.ts` & `electron/workers/workerClient.ts`, unpacked in `asarUnpack`) offloading file SHA-256/MD5 checksum verification, recursive directory sizing/copying/deletion, post-extraction Zip-Slip verification and wrapper flattening, save backups/stashes, and launch-target discovery.
- Windows NSIS existing-installation detection (`build/installer/installer.nsh`) presenting **Update**, **Repair / Reinstall**, and **Uninstall** options while preserving user data in AppData.
- Dedicated per-OS release runner scripts (`scripts/release/package-win.bat`, `package-win.ps1`, `package-mac.sh`, `package-linux.sh`, and `_runner.mjs`) with an inline progress bar and timestamped file logging under `logs/`.

### Changed
- Refactored `electron/services/store.ts`, `credentialsVault.ts`, `downloadManager.ts`, `saveManager.ts`, `extractor.ts`, `gameLauncher.ts`, `modInstaller.ts`, `lewdzoneClient.ts`, `adblocker.ts`, `androidBridge.ts`, `interactiveDownload.ts`, and `electron/main.ts` so UI startup initializes immediately in memory with serialized atomic `fs.promises` background persistence, `flushStore()`/`flushDownloadQueue()`/`flushCredentialsVault()` on quit, and async PBKDF2 privacy PIN hashing (maintaining backward compatibility with legacy SHA-256 hashes).

## [0.1.1] - 2026-12-09

### Changed
- Updated all desktop, web, Electron tray, Windows NSIS/Portable, macOS `.icns`, Linux, mdBook, and Android launcher icons plus installer artwork and `.github/social-preview.png` to use the custom **HELIX Origin** framed branding logo instead of the legacy transparent official emblem.
- Standardized repository README badges to `height="22"` `shields.io` `flat-square` HTML tags and aligned `docs/css/custom.css` tokens to the canonical **HELIX Origin** palette.

### Fixed
- Improved legibility of engine, status, and installed overlay badges on `GameCard` cover images by adding a top gradient scrim and high-contrast frosted dark pill backing so tags remain sharp over bright/light cover art.

## [0.1.0] - 2026-12-09

### Added
- Initial modular Electron + React 19 + TypeScript + Modular SCSS desktop storefront, multi-host download manager, and game library launcher for LewdZone.
- Live storefront browsing (`Discover`, `Browse Catalog`, `Game Detail`) across 24,200+ titles with TTL caching, screenshot lightbox galleries, ratings, sanitized changelogs, related games, and 118+ dynamically synced catalog tags.
- Automated `/go/#t=v1` transfer token decoder and `/go/api.php` resolver with trailing `\r` and MEGA `/aff/` URL sanitization.
- Two-Tier Download Engine supporting Tier 1 native API/direct resolvers (`Pixeldrain` with SHA-256, `Gofile` with MD5, `MEGA`, `Anonzip` with SHA-256, `Catbox`, `FileKnot`, `Transfaze`) and Tier 2 ad-blocked Safe Download View (`Buzzheavier`, `MediaFire`, `Vikingfile`, `AkiraBox`, `DataNodes`, `Workupload`, `UploadHaven`, `UploadNow`, `Mixdrop`).
- Concurrent download queue scheduler (`maxConcurrentDownloads` 1–4), queue priority reordering, HTTP `Range` & MEGA byte-offset pause/resume with `.part` persistence, live token-bucket bandwidth speed limiter, Smart Install failover, split-part archive group installs, and session-scoped Live Mirror Health indicators.
- Automated `7za` archive extraction (`.zip`, `.7z`, `.rar`, multi-part split archives) with anti Zip-Slip validation and Unix permission restoration.
- Cross-platform Game Library with engine-aware executable discovery (Windows, macOS, Linux, Android ADB sideloading, HTML/Web, CG Packs), playtime tracking, custom Collections & Shelves, local game imports, update checks, and 1-click Walkthrough & Mod installation with RPG Maker `Game.ini` RTP diagnostics.
- Engine-aware Save-Game Backup & Restore (`Ren'Py`, `RPG Maker`, `Unity`, `Wolf RPG`, custom folders) with automatic pre-update snapshots and in-place local save preservation.
- Privacy & UX controls: System Tray with minimize-to-tray background downloads, native completion notifications, SFW Cover Blur toggle, salted SHA-256 Launch Privacy PIN Lock, global `Ctrl+Shift+B` Boss Key, 5 live CSS-variable Theme Accent Presets (`Crimson`, `LZ Cyan`, `Violet`, `Emerald`, `Amber`), and Grid / Compact List view modes.
- OS-encrypted local Host Credentials Vault (`safeStorage` DPAPI / Keychain / Secret Service) for optional Pixeldrain, Gofile, FileKnot, and Transfaze credentials.
- Native Android Companion App (`capacitor.config.ts`, `android/`, `src/platform/`) reusing the shared React + Modular SCSS UI and shared HTML/transfer parsers, with responsive bottom navigation, `CapacitorHttp`, custom `LewdZoneNativePlugin` streaming downloader, modern `PackageInstaller.Session` APK installer, and mobile AdShield `SafeDownloadActivity`.
- Branded desktop installers: Windows NSIS Setup + Portable (with custom `sidebar.bmp`/`header.bmp`, `installer.nsh`, and Defender-safe retry signing hook `win-sign.cjs`), macOS DMG + ZIP (with custom drag-to-Applications backdrop and Hardened Runtime), and Linux AppImage + DEB.
- Modular `scripts/` (`.mjs` + `_common.mjs`) with `primary::secondary::trinary` commands, multi-OS GitHub Actions CI & signed Release workflows, and full modular mdBook User & Developer documentation published to `https://lz-launcher.helix-origin.club/`.

### Security
- Multi-layer **AdShield** combining EasyList/EasyPrivacy (`@ghostery/adblocker-electron`), custom LewdZone/file-host blocklists, hard pop-under kill, and navigation domain guards.
- Full Electron window sandboxing (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, `webviewTag: false`), global `<webview>` block, session permission & device-permission denials, main-window navigation lock, directory-only `openFolder`, and strict XSS sanitization for scraped `changelogHtml`.
- Platform compliance across Windows (`asInvoker` least-privilege NSIS + SHA-256 RFC3161 Authenticode signing), macOS (Hardened Runtime + minimal `entitlements.mac.plist` + HTTPS-only ATS), Linux (`0700`/`0600` POSIX vault permissions), and Android 11–16+ (Scoped Storage, `PackageInstaller.Session` with explicit non-exported `ApkInstallReceiver`, HTTPS-only `network_security_config.xml`, cloud/device backup exclusion, Edge-to-Edge hardened WebView, and R8 ProGuard keep rules).

### Fixed
- Walkthroughs & Extras extract decoded filenames / content labels with item-first category classification (`Walkthrough`, `Guide`, `Mod`, `Save`, `Extra`), lowercase host sub-labels, and filtering of non-downloadable adblock-whitelist prompts.
- Broadened renderer CSP `img-src` to `'self' https: data: blob:` so external HTTPS CDN cover artwork renders reliably.
- Propagated optional Credentials Vault cookies across multi-step FileKnot and Transfaze resolution requests.
- Cleaned stale queue IDs on download removal/clear and unified all UI accent styles onto live `--lz-accent*` CSS custom properties.

[Unreleased]: https://github.com/HELIX-Origin-Dev/LZ-Launcher/compare/v0.3.0...HEAD [0.3.0]: https://github.com/HELIX-Origin-Dev/LZ-Launcher/compare/v0.2.0...v0.3.0 [0.2.0]: https://github.com/HELIX-Origin-Dev/LZ-Launcher/compare/v0.1.1...v0.2.0 [0.1.1]: https://github.com/HELIX-Origin-Dev/LZ-Launcher/compare/v0.1.0...v0.1.1 [0.1.0]: https://github.com/HELIX-Origin-Dev/LZ-Launcher/releases/tag/v0.1.0
