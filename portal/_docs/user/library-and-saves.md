---
title: "Game Library, Saves & Mods"
description: "﻿ Game Library, Saves & Mods"
slug: "user/library-and-saves"
category: "User"
weight: 4
---

﻿# Game Library & Saves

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
- Assign each title to one or more collections inside **Game Properties** (the save-properties button on the card). Hearting a game marks it as a local favorite, shown on the **Profile** page.
- Toggle between **Grid** and **Compact List** layouts to suit your library size.

---

## Importing Existing Local Games

Already have games downloaded outside the launcher?

1. Open **Library → Import Local Game**.
2. Pick the game's folder and executable (or HTML entry file).
3. Enter the title and engine—the game now appears alongside downloaded titles with playtime tracking and collections.

---

## Saves

> **Coming in a later release:** automated save-game backup/restore (engine-aware save-path detection, versioned snapshots, pre-update save preservation) is not part of this build yet. What ships today:

- **Custom Save Folder**: In **Game Properties** you can assign a custom save directory per game for titles with non-standard save locations. It is recorded with the library entry for the save manager's arrival.
- **In-place updates** extract over the existing install folder; back up anything irreplaceable yourself before updating a title whose saves live inside its install folder.

---

## Game Updates

- **Check Updates** (My Library header) compares installed versions against LewdZone and flags titles with newer builds (badges on the card and the Dashboard stat). The optional launch-time check in Settings only refreshes those flags — **nothing installs automatically**.
- To update: open the game page and use **Reinstall / Update** (Smart Install) — it re-downloads the latest build and extracts in place. Stop the game first if it is running.

---

## Walkthroughs, Mods & RPG Maker RTP

> **Coming in a later release:** 1-click extra installation (placing walkthroughs/mods/patches into the game folder) and RPG Maker RTP diagnostics are not in this build. Extras listed on a game page open their external download page; install them manually for now.
