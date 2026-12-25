# 🗺️ LZ Launcher — Repo Roadmap

Current-state milestones for this repository.

## 📊 Current State (`0.11.1`, shipped)

| Area | State |
| --- | --- |
| **Engine** | ✅ Taurifier (Tauri v2 native webviews, stock platform UA); React storefront on Taurifier runtime methods (`src/renderer/platform/desktopBridge.ts` over the Taurifier store + Rust commands in `src-tauri/src/commands.rs`). No Electron, no hidden-browser extraction, no CDP |
| **Downloads** | ✅ Programmatic per-host resolvers only (`src/renderer/hosts/` plugins); no popup/child windows. `.part` streaming with HTTP Range resume, size + SHA-256/MD5 verification, HTML error rejection, speed throttle, bundled 7-Zip extraction (all platforms/arches as Tauri resources) with launch-target discovery. MEGA streams in-process via megajs (largest-file folder pick, `.part` resume, size verification) |
| **Persistence** | ✅ SQLite store (write-through + hydrate), per-download sidecar ZIPs with resume restore, `lz-metadata.cbz` library scan. Credentials vault AES-GCM at rest with OS-keystore device key (legacy plaintext read-through) |
| **Age gate** | ✅ SFW blur is login-gated (no toggle); signed-out clicks outside Settings redirect to the login section |
| **Sync** | ✅ Two-way favorites sync via last-synced baseline (removals propagate; conflicts local-wins, counted/reported) |
| **Release** | ✅ Publish-first workflows (`release.yml` + hourly `release-scan.yml`); packaging via a single lab Test Matrix call (one runner per platform, only missing arches built/attached, warnings as errors); Windows NSIS+MSI, macOS DMG, Linux deb/AppImage/rpm, Android APK+AAB; x64 + arm64 |
| **CI** | ✅ Lab `tauri` gate profile (install, audit, typecheck, frontend build). Validation only — packaging happens in the release workflows |

```mermaid
flowchart LR
    UI["React storefront<br/>Dashboard · Catalog · Library"] --> Bridge["window.desktop bridge<br/>desktopBridge.ts"]
    Bridge --> Rust["Rust commands + SQLite store"]
    Bridge --> Hosts["Per-host resolver plugins<br/>Pixeldrain · Gofile · FileKnot · Transfaze · Anonzip · Catbox · MEGA"]
    Rust --> Lib["Library scan<br/>lz-metadata.cbz sidecars"]
```

## 🚫 Deliberately Absent

- **Comments & written reviews** — removed from the game page (no launcher value); star ratings stay, score-only.
- **Community page & Requests page** — removed entirely (site features, not launcher features); Dashboard rails already surface latest activity.
- **Social sign-in buttons** — Google/Discord intentionally dropped; username+password only (see Next).

## 📋 Next

- [ ] **OAuth provider modules (future)** — reintroduce Google/Discord as proper dedicated login provider modules (child-window pass-back against each provider's bot checks), not buttons tied into the password flow
- [ ] **Split-archive joining beyond the first volume** — extraction uses the bundled 7-Zip set, which handles multi-volume sets when all parts are present
- [ ] **Android device verification** — native operations (installed-check, launch, uninstall, APK install intents, launcher/hidden-apps queries) are implemented cfg-android in Rust and wired to the bridge; compile-verified by the CI Android leg, pending a real device
- [ ] **Full update (in progress)**: lab-mediated release workflows (done), device/system theme + dimmed light mode, global padding/alignment methods, installer aligned on the proven stock-scheme NSI maintenance template, Android Gradle warning fixes, regenerated icon sets from the new master (`src-tauri/icons/source.png`), hard-wrap fixer script (`scripts/format-md.mjs`) + markdown unwrap
- [ ] **Follows + notifications**: follow buttons for games/creators; notifications store (SQLite) + in-app bell button on the dashboard opening a popout panel (unread state, recent events); Settings toggle (off unless enabled) gates desktop notifications; a background checker (Rust, chunked — never blocking startup/interaction) raises notifications only for followed games/creators (e.g. new/updated games) plus app updates (GitHub release-check state file written by the Windows daily task; shown in-app in the bell and desktop-gated by the same toggle via an enabled-marker the daily task reads). Desktop delivery via the notification plugin while the app runs; in-app bell records everything regardless of the toggle. Dashboard feeds stay general/unfiltered — follow-based events surface only through the bell popout, never merged into dashboard feeds
