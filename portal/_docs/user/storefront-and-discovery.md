---
title: "Storefront & Discovery"
description: "﻿ Storefront & Discovery"
slug: "user/storefront-and-discovery"
category: "User"
weight: 2
---

﻿# Storefront & Discovery

LZ Launcher transforms LewdZone's 24,200+ title catalog into a fast, native storefront with instant filtering, high-resolution screenshot galleries, and zero site ads.

---

## Community Discovery Feeds

The **Community** view (sidebar, or the Dashboard community panel) brings LewdZone's public ecosystem into the launcher:

- **Developers**: studio cards with cover strips, game counts, and total plays from `/developers/`.
- **Member Lists**: curated and auto-updated collections from `/lists/`.
- **Blog & News**: dated posts with excerpts from `/blog/`.
- **A–Z Index**: the full `/a-z-games/` catalog (900+ titles) with instant client-side filtering. Clicking a title opens its Game Detail page in-app.
- **Leaderboard**: ranked members with tier flairs plus the complete "how points are earned" rules table from `/leaderboard/`.

Feeds are cached (10–60 minutes depending on volatility) and can be refreshed manually. Developer, list, blog, and member-profile cards open the matching LewdZone page in your browser; A–Z titles stay inside the app.

---

## Dashboard Home

The **Dashboard** (the app's home view, formerly split across Dashboard + Discover) surfaces curated shelves updated live from LewdZone alongside your library stats, Continue Playing, and active downloads:

- **Featured Showcase**: Highlighted games with cover art, version badge, engine tag, and quick open.
- **Popular**: Most-played and highest-traffic releases.
- **Recently Updated**: Active titles with freshly pushed builds.
- **New Releases**: Newly listed games added to the catalog.

Results are cached in memory and persisted (encrypted) to disk so switching back to the **Dashboard** is instantaneous, including after a restart; use the refresh button whenever you want fresh data immediately. Pressing Back from a game restores your exact catalog page, sort, and scroll position.

---

## Browse Catalog & Advanced Filtering

The **Browse Catalog** view gives you full server-backed search and filtering across the entire catalog:

- **Instant Search**: Use either the top title bar search box or the Catalog search input to query by title or keyword.
- **Platform Filter**: Filter by `All`, `PC` (Windows), `Mac`, `Linux`, or `Android`.
- **Engine Filter**: Narrow by `RenPy`, `RPG Maker`, `Unity`, `Unreal Engine`, `HTML`, `Flash`, `Wolf RPG`, `Godot`, or `Other`.
- **Release State**: Filter by `Finished`, `Ongoing`, `Demo`, `Onhold`, or `Abandoned`.
- **Sort Modes**: `Last Update`, `Popularity`, `Rating`, `New to Old`, `Old to New`.
- **Include & Exclude Tags**: Select any number of tags to **include** or **exclude**. Global excluded tags configured in **Settings** are automatically applied to catalog queries.
- **Dynamic Tag Sync**: All **118+ live catalog tags** are automatically synced from LewdZone and cached for 24 hours (with a manual **Resync Tags** button in Settings).
- **View Modes**: Toggle between **Grid View** (rich cover cards) and **Compact List View** (high-density rows) from the catalog toolbar or Settings.

---

## Game Detail View

Clicking any game card opens its dedicated **Game Detail** page:

- **Header & Quick Actions**: Displays title, developer link, release state, current version, file size, engine, censorship status, view count, and star rating with vote totals.
  - **Smart Install**: One-click installation that automatically picks the fastest, healthiest mirror for your platform and fails over automatically if a mirror hits a quota limit.
  - **Choose Mirror**: Opens the [Mirror Picker](/user/downloads-and-mirrors/#choosing-mirrors-manually) grouped by platform, release variant, split-part archive sets, and live mirror health badges.
  - **Launch / Update**: If the title is already in your library, the primary action switches automatically to **Play** (or **Update Available** when a newer version is detected).
- **Screenshot Lightbox**: Click any gallery screenshot to open a full-resolution lightbox viewer with keyboard navigation (`←` / `→` / `Esc`).
- **Synopsis, Install Notes & Changelog**: Cleanly formatted overview and developer changelog (strictly HTML-sanitized for safety).
- **Walkthroughs & Extras**: Lists companion guides, `.rpy`/`.rpa` mods, patches, and save archives with their decoded filenames and accurate category labels (`Walkthrough`, `Guide`, `Mod`, `Save`). On desktop, downloadable extras support **1-click auto-installation** directly into the game's folder.
- **Related Games**: Jump straight to similar titles without losing your back-navigation history.
