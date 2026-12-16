---
title: "Download Engine & Host Resolvers"
description: "The desktop download subsystem ( electron/services/ ) orchestrates transfer resolution, smart mirror failover, concurrent scheduling, live bandwidth throttling, pause/resume"
slug: "developer/download-engine-and-hosts"
category: "Developer"
weight: 10
---

The desktop download subsystem (`src/main/services/`) orchestrates transfer resolution, smart mirror failover, concurrent scheduling, live bandwidth throttling, pause/resume persistence, integrity verification, and anti Zip-Slip archive extraction.

---

## End-to-End Download Pipeline

```mermaid
flowchart LR
    Queue["Concurrent Queue Scheduler (1-4 slots)"] --> Transfer["transferResolver.ts (/go/api.php)"]
    Transfer --> Rank["Smart Mirror Ranker + mirrorHealth.ts"]
    Rank --> Host{"hostResolvers.ts"}
    Host -->|"Tier 1 Native"| Stream["HTTP Range / megajs Stream"]
    Host -->|"Tier 2 Interactive"| SafeWin["interactiveDownload.ts (will-download)"]
    Stream --> Throttle["BandwidthThrottleStream"]
    Throttle --> Part[".part File + SHA-256 / MD5 Check"]
    SafeWin --> Part
    Part --> Extract["extractor.ts (7-Zip + post-extract Zip-Slip verification)"]
    Extract --> Target["gameLauncher.ts Target Discovery -> Library"]
```

---

## Host Registry & Adding a New Cloud Host

All host metadata lives in one canonical map in `src/shared/hosts.ts`:

```ts
export interface HostMeta {
  slug: string;
  label: string;
  tier: 'native' | 'interactive' | 'dead';
  priority: number;
  allowedDomains?: string[];
  notes?: string;
}
```

### Adding a New Tier 1 Native Host
1. Register the host with `tier: 'native'` in `src/shared/hosts.ts`.
2. Add a resolver function in `src/main/services/hostResolvers.ts` returning a `ResolvedStreamTarget` (`kind: 'http' | 'mega' | 'interactive'`, `url`, optional `headers`/`fileName`/`totalBytes`, optional `expectedHash`).
3. If the host supports optional user tokens/cookies, add the key to `VaultCredentialKey` in `src/main/services/credentialsVault.ts` and read it via `getVaultCredential()`.

### Adding a New Tier 2 Interactive Host
1. Register the host with `tier: 'interactive'` and its legitimate download/CDN hostnames in `allowedDomains` inside `src/shared/hosts.ts`.
2. `interactiveDownload.ts` automatically loads it inside the `persist:download-sandbox` session with AdShield, popup blocking, navigation domain guards, and `will-download` interception.

---

## Concurrent Queue, Throttling & Resume

- **Queue Scheduler (`downloadManager.ts`)**: Maintains `queueOrder`, honors `settings.maxConcurrentDownloads` (`1..4`), cleans stale IDs on remove/clear, and restricts priority reordering to active/queued items.
- **Pause & Resume**:
  - HTTP downloads retain `.part` files and resume via `Range: bytes=<offset>-` (gracefully restarting if a server returns `200` instead of `206`).
  - MEGA downloads resume using `megajs` byte `start` offsets.
  - Persisted queue state survives app restarts so interrupted downloads can be resumed cleanly.
- **Live Bandwidth Limiter (`throttle.ts`)**: Token-bucket `Transform` stream (`BandwidthThrottleStream`) dynamically reads `settings.speedLimitKBps` on every chunk, applying speed changes immediately without restarting transfers.
- **Mirror Health Cache (`mirrorHealth.ts`)**: Tracks session outcomes (`ok`, `quota`, `dead`, `failed`) per `host:mirrorId` and penalizes unhealthy candidates in Smart Install failover.

---

## Artifact Screening & Anti Zip-Slip Extraction

1. **Pre-Download Screening (`httpUtils.ts`)**: `assertSafeDownloadArtifact()` blocks unexpected standalone dangerous extensions (`.msi`, `.scr`, `.vbs`, `.bat`, `.ps1`, `.iso`, `.lnk`) and rejects suspiciously tiny `.exe` decoys when the game's expected size indicates a full archive.
2. **Archive Extraction (`extractor.ts`)**:
   - Uses the bundled official 7-Zip set (SHA-256-pinned release staged into `resources/bin/` at packaging time; `7z.exe`+`7z.dll` on Windows, `7zz` on Linux/macOS) for the full format range including RAR. Nothing is probed on the user's machine and nothing is downloaded at runtime; the OS `tar` handler is only a floor if the bundled binary is missing from a broken install. The tool used is logged on every install.
   - After extraction, `fsTasks.postProcessExtract` verifies the tree stayed inside the destination (Anti Zip-Slip), removes symlinks, flattens a single wrapper folder, and fixes Unix exec bits.
   - Preserves `.apk`, `.dmg`, and `.AppImage` files intact rather than unpacking them.
   - Applies `chmod 0755` to extracted Linux/macOS executables automatically.
