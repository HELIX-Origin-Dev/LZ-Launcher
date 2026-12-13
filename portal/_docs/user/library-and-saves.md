---
title: "Game Library, Saves & Mods"
description: "﻿ Game Library, Saves & Mods"
slug: "user/library-and-saves"
category: "User"
weight: 4
---

﻿# Game Library, Saves & Mods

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
| **Android (`.apk`) on Desktop** | Sideloads directly to a connected Android device via **ADB** if available, or opens the APK folder. |
| **CG Packs** | Opens the extracted artwork folder directly in your system file manager. |

> **Manual Override**: If a game ships multiple executables, click **Properties** on the game card and use **Set Executable** to pick the exact binary or script.

---

## Custom Collections & Shelves

Organize large libraries with user-defined shelves:

- Starter collections (**Playing**, **Backlog**, **Completed**) are ready immediately.
- Create custom color-coded collections directly from the **Library** filter bar.
- Assign each title to one or more collections inside **Game Properties**, or heart a game to sync it with **Profile → Favorites** (favorites are a profile section, not a library filter).
- Toggle between **Grid** and **Compact List** layouts to suit your library size.

---

## Importing Existing Local Games

Already have games downloaded outside the launcher?

1. Open **Library → Import Local Game**.
2. Pick the game's folder and executable (or HTML entry file).
3. Enter title, engine, developer, and version—the game now appears alongside downloaded titles with playtime tracking, collections, and save backups.

---

## Engine-Aware Save-Game Backup & Restore

Open **Properties → Save Backups** on any library game to back up or restore saves with one click:

- **Automatic Save Path Detection**:
  - **Ren'Py**: Parses `options.rpy` for `config.save_directory` and inspects OS AppData + local `game/saves`.
  - **RPG Maker (MV / MZ / VX Ace)**: Detects `www/save`, `save`, and `Save*.rvdata2` folders.
  - **Unity**: Scans `AppData/LocalLow` / `~/Library/Application Support` / `~/.config/unity3d` by developer & title.
  - **Wolf RPG**: Detects `Data/Save`.
  - **Custom Folder**: Assign any custom save directory if a title uses a non-standard path.
- **Versioned Snapshots**: Every backup stores a timestamp, optional label, game version, file count, and size.
- **In-Place Game Updates**: When you install a newer version of an existing game, the launcher automatically takes a **pre-update save snapshot** and stashes/restores local in-folder save directories so your progress is never overwritten.

---

## Game Updates & Scheduling

- **Check Updates** (My Library) compares installed versions against LewdZone and opens the **Update Center**. The Dashboard "Updates available" stat opens the same view, and an optional launch-time check (Settings) simply notifies you.
- **Update Now** fetches the latest game details and starts the save-preserving **Smart Install** path described above.
- **Schedule** picks a future date/time per game. Scheduled entries are saved in your settings and restored on restart.
- When a scheduled update comes due you get a notification — **nothing installs automatically**. Open the Update Center and confirm with **Start Now**, or **Cancel** the schedule.
- Updates never touch a running game: **Update Now / Start Now** is blocked while the title is playing, and due notifications tell you to stop the game first.

---

## Walkthroughs, Mods & RPG Maker RTP Checks

- **1-Click Extra Installation**: On a game's detail page (once the game is installed in your library), clicking **Install** on a walkthrough, mod, or patch automatically downloads and places it:
  - Ren'Py `.rpa` / `.rpy` scripts → `<GameDir>/game/`
  - Walkthrough `.pdf` / `.txt` / `.md` guides → `<GameDir>/Walkthroughs/`
  - Archive mods/patches → extracted cleanly into the appropriate folder.
- **RPG Maker RTP Diagnostics**: Inside **Game Properties**, RPG Maker titles automatically inspect `Game.ini` to detect required RTP runtime packages (`RPGVXAce`, `RPGVX`, `RPGXP`, `RPG2003`, `RPG2000`) and warn you if the runtime is missing.
