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

> **Coming in a later release:** in-app Community pages (Developers, Member Lists, Blog & News, A–Z Index, Leaderboard) are not part of this build yet. LewdZone's community pages remain available in your browser; everything below covers the storefront that ships today.

---

## Dashboard Home

The **Dashboard** (the app's home view, formerly split across Dashboard + Discover) surfaces curated shelves updated live from LewdZone alongside your library stats, Continue Playing, and active downloads:

- **Featured Showcase**: Highlighted games with cover art, version badge, engine tag, and quick open.
- **Popular**: Most-played and highest-traffic releases.
- **Recently Updated**: Active titles with freshly pushed builds.
- **New Releases**: Newly listed games added to the catalog.

Results are cached in memory and persisted (encrypted) to disk so switching back to the **Dashboard** is instantaneous, including after a restart; use the refresh button whenever you want fresh data immediately.

---

## Browse Catalog & Advanced Filtering

The **Browse Catalog** view gives you full server-backed search and filtering across the entire catalog:

- **Instant Search**: Use the Catalog search input to query by title or keyword.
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
- **Screenshot Lightbox**: Click any gallery screenshot to open a full-resolution lightbox viewer (click anywhere to close).
- **Synopsis, Install Notes & Changelog**: Cleanly formatted overview and developer changelog (strictly HTML-sanitized for safety), plus per-version **What's New** notes when you switch versions in the Game Info rail.
- **Walkthroughs & Extras**: Lists companion guides, mods, patches, and save archives with decoded filenames and category labels. Extras open their external download page in your browser from this build — **1-click auto-installation into the game folder arrives in a later release**.
- **Related Games**: Jump straight to similar titles from the rail at the bottom of the page.
