---
title: "Downloads, Mirrors & Cloud Hosts"
description: "Downloads, Mirrors & Cloud Hosts"
slug: "user/downloads-and-mirrors"
category: "User"
weight: 3
---

# Downloads, Mirrors & Cloud Hosts

LewdZone hosts all game archives on external cloud storage providers behind a `/go/` transfer interstitial. LZ Launcher automates transfer resolution, eliminates pop-under ads, ranks mirrors intelligently, and extracts archives straight into your library.

---

## How Automated Download Resolution Works

```mermaid
flowchart TD
    Click["Click Smart Install or Pick Mirror"] --> Transfer["Decode /go/#t=v1 & Resolve via /go/api.php"]
    Transfer --> Sanitize["Sanitize Revealed URL (CR & MEGA /aff/ fix)"]
    Sanitize --> Resolve["Native API / Direct Stream Resolver"]
    Resolve --> Stream["Download Stream + Checksum + Resume"]
    Stream --> Extract["7-Zip Extract (Desktop) / PackageInstaller (Android)"]
    Extract --> Library["Add to Library & Ready to Launch"]
```

---

## Supported Automated Cloud Hosts

All supported hosts resolve and stream **directly inside the launcher** with zero child popup windows or browser redirects. Browser-only hosts that forced manual popup windows are excluded from the mirror list.

| Host | Integrity Check | Pause / Resume | Platform Support | Optional Vault Credential |
| --- | --- | --- | --- | --- |
| **Pixeldrain** | SHA-256 verified | HTTP Range | Desktop & Android | API Key |
| **Gofile** | MD5 verified | HTTP Range | Desktop & Android | Account Token |
| **MEGA** | End-to-end encrypted | Byte-offset resume | Desktop | — |
| **Anonzip** | SHA-256 verified | HTTP Range | Desktop & Android | — |
| **Catbox** | Content-Length | HTTP Range | Desktop & Android | — |
| **FileKnot** *(Official)* | Content-Length | HTTP Range | Desktop & Android | Session Cookie |
| **Transfaze** *(Official)* | Content-Length | HTTP Range | Desktop & Android | Session Cookie |

---

## Smart Install & Split-Part Archives

- **Smart Install Failover**: Ranks available mirrors for your platform using your **Mirror Priority** order, prefers Tier 1 native hosts, skips mirrors flagged as `quota` or `dead` in the current session, and automatically fails over to the next candidate if a download fails.
- **Multi-Part Split Archives**: Large games split across `Part 1`, `Part 2`, ... are automatically grouped in the **Mirror Picker**. Clicking **Install All Parts** downloads every part sequentially and extracts the complete multi-volume archive using the fullest available 7-Zip (Settings can download the official portable build for RAR/full-format support; bundled `7za` is the fallback).

---

## Choosing Mirrors Manually

Open **Choose Mirror** on any game page to:
- Switch platform tabs (`Windows`, `macOS`, `Linux`, `Android`, `CG`, `Web`).
- Filter between **Official** and **Community** mirrors.
- Inspect **Live Mirror Health Badges** (`OK`, `Quota`, `Dead`, `Failed`) recorded during your current session.

---

## Queue Management, Pause/Resume & Throttling

Inside the **Downloads** view you can:
- **Pause & Resume**: Pause active HTTP (`Range`) and MEGA downloads at any time. Partial `.part` files and your queue state persist cleanly across app restarts.
- **Concurrent Downloads**: Set `Max Concurrent Downloads` from **1 to 4** in **Settings → Storage & Extraction**.
- **Queue Priority Reordering**: Use the **Move Up / Move Down** controls to prioritize queued titles.
- **Bandwidth Speed Limiter**: Apply a live speed cap (Unlimited, or `1`, `2.5`, `5`, `10`, `25`, `50 MB/s` in Settings) without restarting active downloads — changes take effect mid-download.

---

## Optional Host Credentials Vault

If you own a premium or supporter key/cookie for **Pixeldrain**, **Gofile**, **FileKnot**, or **Transfaze**, you can optionally store it in **Settings → Host Credentials Vault**:

- Encrypted locally using your OS keyring (**Windows DPAPI**, **macOS Keychain**, or **Linux Secret Service** via Electron `safeStorage`; on Linux the plain-text fallback backend refuses to persist).
- Stored exclusively on your device with owner-only (`0600`) file permissions on Unix systems.
- Never transmitted anywhere except the corresponding host's official download request.
