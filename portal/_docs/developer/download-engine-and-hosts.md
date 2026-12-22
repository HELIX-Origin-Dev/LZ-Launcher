---
title: "Download Engine & Host Resolvers"
description: "The desktop download subsystem (bridge + Rust streaming transport) orchestrates transfer resolution, smart mirror failover, concurrent scheduling, live bandwidth throttling, pause/resume persistence, and per-game sidecar records"
slug: "developer/download-engine-and-hosts"
category: "Developer"
weight: 10
---

The desktop download subsystem lives in the renderer bridge (`src/renderer/platform/desktopBridge.ts`) for orchestration and in Rust (`src-tauri/src/commands.rs`) for streaming transport. It handles transfer resolution, smart mirror failover, concurrent scheduling, bandwidth throttling, pause/resume persistence via per-game sidecar records, and library registration.

---

## End-to-End Download Pipeline

```mermaid
flowchart LR
    Queue["Concurrent Queue Scheduler (bridge)"] --> Transfer["transfer.ts (/go/api.php + token decode)"]
    Transfer --> Rank["Smart Mirror Ranker + mirror health"]
    Rank --> Host{"hosts/*.ts resolver plugins"}
    Host -->|"Direct URL result"| Stream["Rust streaming downloader (reqwest)"]
    Stream --> Throttle["Bandwidth throttle (bridge)"]
    Throttle --> Part[".part file + sidecar ZIP record"]
    Part --> Library["Library registration + lz-metadata.cbz sidecar"]
```

---

## Host Registry & Supported Providers

All host metadata lives in one canonical map in `src/shared/hosts.ts`, and each provider's resolver lives in its own plugin file under `src/renderer/hosts/` (`pixeldrain.ts`, `gofile.ts`, `fileknot.ts`, `transfaze.ts`, `anonzip.ts`, `catbox.ts`, `mega.ts`) with a shared registry in `hosts/index.ts`:

```ts
export interface HostMeta {
  slug: string;
  label: string;
  tier: ResolverTier; // 'native' | 'dead' (popup/child-window providers excluded)
  allowedDomains?: string[];
  notes?: string;
}
```

Third-party providers that require child popup windows or interactive human-verification modals are intentionally excluded (`isSupportedHost()` returns `false`), keeping every download automated in-app. Resolvers run real token flows in-process (e.g. Gofile's obfuscated token script, FileKnot's JSON-decoded `nextLink`, Transfaze's `tfz_cd` token + page countdown). MEGA cannot be resolved with plain HTTP (encrypted payloads), so its plugin streams in-process via megajs: file attributes, largest-file pick for folders, `.part` + byte-range resume, throttled writes, and size verification.

### Adding a New Native Host

1. Register the host with `tier: 'native'` in `src/shared/hosts.ts` and include it in `DEFAULT_MIRROR_PRIORITY`.
2. Add a resolver plugin file in `src/renderer/hosts/<provider>.ts` implementing the registry interface, returning a direct stream target (`url`, optional `headers`/`fileName`/`totalBytes`, optional `expectedHash`).
3. If the host supports optional user tokens/cookies, add the key to the vault field list in `src/renderer/pages/SettingsPage.tsx` (`VAULT_FIELDS`) — credentials live in the local SQLite store, never in plaintext config.

---

## Concurrent Queue, Throttling & Resume

- **Queue Scheduler (bridge)**: Maintains `queueOrder`, honors `settings.maxConcurrentDownloads` (`1..4`), cleans stale IDs on remove/clear, and restricts priority reordering to active/queued items.
- **Pause & Resume**:
  - HTTP downloads write `.part` files and resume via `Range: bytes=<offset>-` (gracefully restarting if a server returns `200` instead of `206`).
  - Every download persists a sidecar ZIP (`lz-download.zip` in `<downloadsDir>/<slug>/` with `download.json`, the resume spec, and cover art), synced debounced while active. On startup the bridge restores sidecars: interrupted downloads requeue and resume, paused downloads stay paused.
- **Live Bandwidth Limiter**: The bridge reads `settings.speedLimitKBps` on every chunk and applies speed changes immediately without restarting transfers.
- **Mirror Health Cache**: Tracks session outcomes (`ok`, `quota`, `dead`, `failed`) per `host:mirrorId` in the SQLite store and penalizes unhealthy candidates in Smart Install failover.

---

## Artifact Screening & Library Registration

1. **Pre-Download Screening**: Unexpected standalone dangerous extensions (`.msi`, `.scr`, `.vbs`, `.bat`, `.ps1`, `.iso`, `.lnk`) are blocked, and suspiciously tiny `.exe` decoys are rejected when the game's expected size indicates a full archive.
2. **Library registration**: Completed downloads register in the library with install metadata written to an `lz-metadata.cbz` sidecar next to the payload. At startup the bridge scans the library and downloads directories and re-registers anything matching a sidecar (never overwriting existing entries), so libraries survive reinstalls and manual folder moves.
3. **No Auto-Execution**: Games are never executed automatically after download. Launch targets (real executables vs. archives) are detected per library entry, and entries pointing at archives are treated as not-yet-installed by integrations such as Add-all-to-Steam.
