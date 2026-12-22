---
title: "Game Library, Saves & Mods"
description: "Game Library, Saves & Mods"
slug: "user/library-and-saves"
category: "User"
weight: 4
---

# Game Library & Saves

The **Library** is your unified launcher for every game downloaded through LZ Launcher or imported locally from your disk.

---

## Launching Games Across All Platforms

When a game finishes installing, the launcher automatically inspects the extracted folder and detects the best launch target for your OS and engine:

| Game Type | Behavior When Clicking **Play** |
| --- | --- |
| **Windows (`.exe`)** | Spawns the detected game binary (filtering out crash handlers, uninstallers, and redistributables) and tracks playtime. |
| **macOS (`.app` / `.dmg`)** | Launches `.app` bundles via `open -W -a` for accurate playtime tracking, or opens `.dmg` images cleanly. |
| **Linux (ELF / `.AppImage` / `.sh`)** | Applies `chmod 0755` automatically and launches directly with playtime tracking. |
| **HTML / Twine / Web** | Opens in an isolated, ad-blocked in-app game window with playtime tracking. |
| **Android (`.apk`) on Desktop** | Opens the APK's folder in your file manager. Direct ADB sideloading arrives in a later release. |
| **CG Packs** | Opens the extracted artwork folder directly in your system file manager. |

> **Manual Override**: If a game ships multiple executables, click **Properties** on the game card and use **Set Executable** to pick the exact binary or script.

---

## Custom Collections & Shelves

Organize large libraries with user-defined shelves:

- Starter collections (**Playing**, **Backlog**, **Completed**) are ready immediately.
- Create custom color-coded collections directly from the **Library** filter bar.
- Assign each title to one or more collections inside **Game Properties** (the save-properties button on the card), or use the bookmark picker on any card/game page to manage Favorite + collections together. Favorites sync with your LewdZone account from Settings (see [Storefront & Discovery](/user/storefront-and-discovery/)).
- Toggle between **Grid** and **Compact List** layouts to suit your library size.

---

## Importing Existing Local Games

Already have games downloaded outside the launcher?

1. Open **Library → Import Local Game**.
2. Pick the game's folder and executable (or HTML entry file).
3. Enter the title and engine—the game now appears alongside downloaded titles with playtime tracking and collections.

---

## Saves

The built-in save manager backs up and restores savegames per title, from **Game Properties**:

- **Engine-aware detection**: save locations are located automatically per engine (including Ren'Py `options.rpy` and the standard per-platform Ren'Py/Unity roots) — or point at a **Custom Save Folder** in Game Properties for non-standard titles.
- **Versioned snapshots**: each backup is a timestamped snapshot kept under the app-data `Backups` folder — restore any of them when a build breaks your saves or you want an earlier state.
- **Update-safe**: in-place updates stash your saves first and put them back afterwards, so updating a game doesn't erase progress that lives inside the install folder.

---

## Game Updates

- **Update All** (Library header) checks every game against LewdZone, then queues latest-version installs over titles with updates (and converts site-matched local copies to launcher-managed) — saves preserved via the save manager.
- The **Updates** center (Library header) lists flagged updates individually — **Update Now** via Smart Install, or **Schedule** a time: scheduled entries only *notify* when due, **nothing ever installs automatically**.
- To update one game manually: open its page and use **Reinstall / Update** (Smart Install). Stop the game first if it is running.

---

## Walkthroughs, Mods & RPG Maker RTP

Extras on a game page (walkthroughs, mods, patches, CG packs) install in one click, placed into the game folder by type-aware rules. RPG Maker titles get a diagnostic note when the required RTP runtime isn't detected, so a silent launch failure doesn't leave you guessing.
