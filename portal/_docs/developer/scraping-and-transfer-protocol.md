---
title: "Scraping & Transfer Protocol"
description: "﻿ Scraping & Transfer Protocol"
slug: "developer/scraping-and-transfer-protocol"
category: "Developer"
weight: 9
---

﻿# Scraping & Transfer Protocol

LewdZone runs a WordPress custom post type (`lz_games`, 24,200+ titles) served as LiteSpeed-cached HTML (`HTTP 200`). Because `/wp-json/wp/v2/posts` only exposes a handful of blog posts, the launcher parses structured storefront HTML directly through `src/shared/lewdzoneParser.ts`.

---

## Storefront Parsing (`src/shared/lewdzoneParser.ts`)

| Function | Source Endpoint | Extracted Data |
| --- | --- | --- |
| `parseHomeFeaturedHtml` | `GET /` | Up to 6 featured showcase cards (with Popular catalog fallback) |
| `parseCatalogHtml` | `GET /games/` & `/games/page/{n}/?...` | Detailed or compact cards, preview images, tags, engine, platforms, pagination |
| `parseGameDetailHtml` | `GET /game/{slug}/` | `postId`, title, cover, full-res gallery, ratings, metadata, sanitized changelog, Official & Community mirrors, split groups, Walkthroughs & Extras, Web play URLs, related games |
| `parseCatalogTagsHtml` | `GET /games/` | All 118+ live catalog filter tags (`input[name="tags[]"]`) |

### Strict Changelog XSS Sanitization
Scraped `changelogHtml` is sanitized before reaching React:
- Strips `<script>`, `<style>`, `<ins>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<input>`, `<meta>`, `<link>`.
- Strips every attribute starting with `on*`, plus `style` and `srcdoc`.
- Removes `href` and `src` attributes using `javascript:`, `vbscript:`, or `data:` schemes.

### Walkthroughs & Extras Naming & Classification
Game pages often render generic link text like `FILEKNOT`, `MEDIAFIRE`, or `here` under a shared section heading. `parseGameDetailHtml` resolves clean labels and accurate categories in priority order:

1. **Filter noise**: Ignores non-downloadable prompts such as `how-to-whitelist` / adblock-whitelist links.
2. **Display Label (`deriveExtraDisplayLabel`)**: Uses non-generic anchor text → decoded filename from URL path (including MediaFire `/file/<id>/<filename>/file` double-decoding) → readable slug title for web guide domains (`lzmods.com`, `savelocation.net`, `rentry.org`) → surrounding container context → section heading fallback.
3. **Item-First Category (`classifyExtraCategory`)**: Evaluates the individual item before the parent section heading:
   - Guide domains / `/how-to-` → `guide`
   - `.rpy`/`.rpa`/`.rpyc` or mod/patch/cheat/sound-patch tokens → `mod`
   - Save / persistent tokens → `save`
   - Walkthrough / `.pdf`/`.txt`/`.md` → `walkthrough`
   - Parent section heading fallback only when the item itself carries no specific signal.

---

## Automated `/go/` Transfer Protocol (`src/shared/transfer.ts`)

Every download mirror on LewdZone points to a transfer URL shaped like:

```text
https://lewdzone.com/go/#t=v1.<base64url-json>.<hmac-signature>
```

### 1. Client-Side Token Inspection (`decodeTransferToken`)
The middle `<base64url-json>` segment is unencrypted JSON metadata (`h` host, `p` platform, `r` release, `g` post ID). Decoding it client-side lets the Mirror Picker display accurate host, platform, and release metadata immediately without issuing any network requests.

### 2. Server-Side Reveal State Machine

```mermaid
sequenceDiagram
    participant App as LZ Launcher
    participant API as POST lewdzone.com/go/api.php
    App->>API: {"action": "start", "token": "v1..."}
    API-->>App: {"ok": true, "ticket": "...", "wait": 3 or 9, "own": 1|0, "captcha": 0|1}
    alt captcha == 1
        App->>App: Open AdShield Safe Download View (never bypass CAPTCHA)
    else captcha == 0
        Note over App: Honor exact server countdown timer (wait + 1s)
        App->>API: {"action": "reveal", "token": "v1...", "ticket": "..."}
        API-->>App: {"ok": true, "url": "https://host/..."}
        App->>App: sanitizeRevealedUrl() (strip CR & MEGA /aff/<id>)
    end
```

### Known Site Quirks Handled by `sanitizeRevealedUrl`
1. **Trailing `\r` / `\n`**: Many revealed URLs include trailing carriage returns or line fragments that break HTTP clients.
2. **Corrupted MEGA Affiliate Suffix**: Revealed `mega.nz` links occasionally append `\r/aff/<id>` directly onto the decryption key fragment—stripping it restores valid MEGA downloads cleanly.

---

## Caching Strategy

- **Home**: 5-minute in-memory TTL.
- **Catalog queries**: 3-minute in-memory TTL keyed by canonical URL.
- **Game Details**: 10-minute in-memory TTL per slug (bypassed on explicit refresh or update checks).
- **Dynamic Catalog Tags**: 24-hour disk/localStorage cache with 30-minute in-memory TTL and `CURATED_TAGS` offline fallback.
