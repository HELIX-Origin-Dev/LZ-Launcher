<p align="center">
  <img src=".github/branding/banners/readme-banner-1280x320-dark.png" alt="LZ Launcher Banner" width="100%" />
</p>

# LZ Launcher

<p>
  <a href="https://github.com/HELIX-Origin-Dev/lz-launcher/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/lz-launcher/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://lz-launcher.helix-origin.club/"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/lz-launcher/pages.yml?branch=main&amp;label=Docs&amp;style=plastic&amp;labelColor=090b12" alt="Docs" height="22" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-38bdf8?style=plastic&amp;labelColor=090b12" alt="License: MIT" height="22" /></a>
</p>

A clean, modern desktop game storefront, multi-host download manager, and game library launcher powered by [LewdZone.com](https://lewdzone.com/) — with zero accounts required, automated transfer-link handling, built-in AdShield protection, automatic archive extraction, and engine-aware launching. **Rebuild in progress** on the HELIX Electron standard (Windows/Linux artifacts; macOS source-build).

## Features (target surface)

- **Dashboard** — library health, updates, active downloads, favorites, continue playing, and Popular / Recently Updated / New Releases rails.
- **Full catalog filtering** — keyword search, platform (Windows/macOS/Linux/Android), engine (Ren'Py, RPG Maker, Unity, Unreal, HTML, Wolf RPG, Godot, Flash), status, sort, include/exclude tags.
- **Two-tier multi-host downloads** — native streaming with mirror failover + integrity checks (Pixeldrain, Gofile, MEGA, Anonzip, Catbox, FileKnot, Transfaze) and an ad-blocked Safe Download View for interactive hosts (Buzzheavier, MediaFire, Vikingfile, …) feeding the same download manager.
- **Automatic extraction** — three-tier archiver strategy (installed tool → bundled 7-Zip → OS handler), Zip-Slip protected; engine-aware launch with playtime tracking.
- **Built-in AdShield** — EasyList/EasyPrivacy + custom blocklists, pop-under kill, navigation guards.
- **Optional account** — sign-in unlocks community mirrors, favorites, history, lists, and notifications. Passwords are never stored.

## Development

```bash
npm install
npm run dev          # Vite + Electron dev loop
npm run build        # production build (no packaging)
npm run check:cdp    # boot smoke over CDP (local)
```

Local verification lanes are the native ones (`scripts/check/typecheck.mjs`, `scripts/check/lint.mjs`, `scripts/build/all.mjs --no-package`, `npm run check:cdp`); CI runs the org test gate (helix-test-lab) — validation on pushes, packaging only when the release workflow dispatches CI with a tag.

## Disclaimer

LZ Launcher is an independent, open-source third-party client and is **not associated with or endorsed by LewdZone**. Browsing is account-free; sign-in is optional. Please support indie developers via their official links (Patreon, itch.io, Steam) shown on every game page.
