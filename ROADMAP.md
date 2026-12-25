# 🗺️ LZ Launcher — Project Roadmap

Cross-platform native storefront and launcher built on Tauri v2 (Rust backend + native platform webviews) and React + TypeScript.

## 📊 Status At A Glance

| Area | Current State | Notes |
| --- | --- | --- |
| Latest Release | `v0.11.2` (shipped) / `v0.11.3-rc.1` (preparing) | 16/16 assets on `v0.11.2`; `v0.11.3-rc.1` adds Games+Internet categories |
| Engine & Runtime | ✅ Live | Tauri v2 native webviews with stock UA; React UI over `desktopBridge.ts` + Rust commands |
| Persistence | ✅ Live | In-memory state + dedicated SQLite worker, sidecar ZIPs, AES-GCM vault |
| Theme & UI | ✅ Live | Cross-OS device theme (incl. multi-DE Linux), login-gated SFW blur, holiday icons |
| Two-Way Sync | ✅ Live | Last-synced baseline with removal propagation and conflict reporting |
| Release & CI | ✅ Live | Hourly staggered `pre-release.yml` (`:17`) + `release.yml` (`:47`) and CI validation gate |

## 🧱 Application Architecture

```mermaid
flowchart LR
  UI["React Storefront (Dashboard / Catalog / Library)"] --> Bridge["desktopBridge.ts"]
  Bridge --> Rust["Rust Commands & SQLite Worker"]
  Bridge --> Hosts["Host Resolver Plugins (7-Zip / MEGA / HTTP Range)"]
  Rust --> Lib["Library Scan (lz-metadata.cbz Sidecars)"]
  Hosts --> Store["Local Downloads & Vault"]
```

## ✅ Current State

- **Engine, Downloads & Library:**
  - Programmatic per-host resolvers only (`src/renderer/hosts/` — Pixeldrain, Gofile, FileKnot, Transfaze, Anonzip, Catbox, MEGA) with `.part` HTTP Range resume, size + SHA-256/MD5 verification, HTML error rejection, and speed throttling.
  - Bundled cross-platform 7-Zip extraction with launch-target discovery and in-process MEGA streaming (largest-file folder pick, resume, size checks).
  - In-memory state hydrated from an on-device SQLite store with write-through serialization, per-download sidecar ZIPs, `lz-metadata.cbz` library scanning, and an OS-keystore AES-GCM credential vault.
- **Auth, Theme & Sync:**
  - Non-toggleable login-gated SFW blur redirecting signed-out clicks outside Settings to the login card.
  - Two-way favorites sync using a last-synced baseline so removed items stay removed on resync instead of resurrecting.
  - System-derived palette and accent colors across Windows, macOS, multi-DE Linux, Android, and iOS, plus holiday icon sets.
- **Release & CI Automation:**
  - `v0.11.2` shipped with complete Windows (`x64`/`arm64` NSIS + MSI), Linux (`x64`/`arm64` deb/AppImage/rpm), macOS (`x64`/`arm64` DMG), and Android (APK + AAB) assets.
  - Automated hourly staggered `pre-release.yml` (`:17`) and `release.yml` (`:47`) with bounded `SHA256SUMS.txt` upload retry loops.

## 🚫 Deliberately Absent

- **Comments & Written Reviews:** Removed from game pages; score-only star ratings remain.
- **Community & Requests Pages:** Dropped in favor of focused Dashboard activity rails.
- **Social Sign-In Buttons Inside Password Flow:** Username/password only until dedicated OAuth provider modules land.

## 🚀 Planned Milestones & Features

| Milestone | Status | Scope |
| --- | --- | --- |
| OAuth Provider Modules | Planned | Reintroduce Google/Discord as dedicated login provider modules |
| Follows & Notifications | Planned | Follow games/creators with SQLite notifications store and Dashboard bell popout |
| Real-Device Android Testing | Pending | Validate cfg-android install/launch/uninstall/query paths on hardware |
| Split-Archive UX Polish | Planned | Improve multi-volume archive handling beyond first-volume selection |

- **Account & Discovery Features:**
  - Add dedicated OAuth login provider modules (child-window pass-back decoupled from the password form).
  - Add Follows for games and creators backed by a chunked background Rust checker, an in-app bell popout recording all followed/app-update events, and a Settings toggle gating desktop notifications while keeping Dashboard feeds general.
- **Platform Verification & Storage:**
  - Run live hardware verification for Android package queries, install intents, launch, and uninstall paths.
  - Streamline multi-volume archive joining UX using the bundled 7-Zip engine.
