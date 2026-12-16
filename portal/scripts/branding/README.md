# helix-branding-toolkit

Spec-driven **complete branding kit** generator. Give it a project brand
spec and it writes the whole kit into `<repo>/.github/branding/`:

- **Logos** — SVG + 1024 master PNG + PNG set (16–1024) + multi-frame ICO,
  in **dark and light variants** (for theme-switching portals)
- **Banners** — README header, X/Twitter, LinkedIn, Discord, YouTube
- **Social cards** — GitHub preview (1280×640), OpenGraph, X card, avatars.
  Brand-only by design: no UI screenshots, version numbers, or claims that
  go stale
- **DMG backgrounds** — per-project macOS Finder-window art
  (`dmg/dmg-background-{dark,light}.png`, 540×380: accent bar, app name,
  drag instruction + arrow, HELIX Origin footer) for the packager to copy
  into the installer's assets
- **Platform icon bundles** under `icons/`:
  - `windows/` — `icon.ico` + PNG (dark canonical; see note below)
  - `macos/` — `icon.icns` + `icon.iconset/` (full-bleed master)
  - `linux/` — PNG set + scalable SVG + hicolor theme layout
  - `ios/` — `AppIcon.appiconset` + `Contents.json` (opaque, full-bleed)
  - `android/` — legacy + round launchers, adaptive-icon
    foreground/background/monochrome layers for every density,
    `mipmap-anydpi-v26` XML, background color, Play Store 512 icon
  - `web/` — favicons, apple-touch-icon, PWA + maskable icons

## Quick start

Requires Node ≥ 20. Install ImageMagick (`magick` on PATH) for the best
fidelity; without it the toolkit falls back automatically (below).

```sh
npm install

# Using a spec from specs/ (by repo name, resolved against this folder's
# sibling repos/ layout — or any directory path):
node generate.mjs <repoName|repoDir>

# Standalone, anywhere — your own spec + output repo:
node generate.mjs <repoDir> --spec path/to/your-brand.json

# Verify a generated kit's structure (ICO frames, ICNS entries, Android
# tree, iOS Contents.json, …):
node verify.mjs <repoName|repoDir> [--spec path]

# Generation stages into out/<repo>/ inside this toolkit and only copies
# into the repo on successful completion (use --no-copy to stage only,
# and verify.mjs --staged to check staged output):
node generate.mjs <repoName> --no-copy
node verify.mjs <repoName> --staged
```

Engines, in order: **installed ImageMagick** (SVG rasterization, best
text/gradient fidelity) → **@imagemagick/magick-wasm** (portable, no
install) → **System.Drawing** via PowerShell (Windows final fallback).
Select explicitly with `--engine magick|wasm|gdi`.

## Brand specs & per-project profiles

Specs live with the toolkit (`specs/<repo>.json`), **never inside the
target repo** — the generator is a shared tool, specs are project data.
Project specs are gitignored (`specs/*.json`) so they never ship with the
toolkit itself; start from `specs/example.json.example`.

Design is **per-project**: each spec selects a named **profile**
(`helix-origin` — the detailed org style with feature-panel social cards —
or `minimal` — centered and quiet — or your own via overrides). There is
no global stylesheet and no implicit default: a spec without a valid
profile fails fast, so projects never silently end up looking identical.

Spec shape:

```jsonc
{
  "name": "your-project",
  // Where the kit lands, relative to this toolkit folder. Safety guard:
  // the generator derives the repo from it and refuses any CLI target
  // that resolves elsewhere. Optional when using --spec + explicit path.
  "brandingDir": "../../repos/your-project/.github/branding",
  "profile": { "name": "helix-origin", "fontFamily": "Segoe UI" },
  "bannerTitle": "Your Project",
  "titleLines": ["Your", "Project"],
  "tagline": "One-line timeless tagline",
  "socialLines": ["Wrapped", "description", "lines for cards"],
  "platforms": ["Windows", "macOS", "Linux"],
  "panelTitle": "EVERY FEATURE, ONE TOOL",
  "features": [{ "title": "Feature", "sub": "short detail" }],
  "strip": "Open Source • feature • feature",
  "domain": "your-project.example.com",
  "footer": "HELIX Origin | your-project.example.com",
  "glyphBox": { "x": 16, "y": 26, "w": 96, "h": 70 },
  "palettes": { "dark": { "accent": "#38BDF8" } },
  "logoOps": {
    "dark": [ /* 128×128 design-space ops: tile frame first, then glyph */ ],
    "light": [ /* same mark, light-surface colors */ ]
  }
}
```

`logoOps` are authored in a 128×128 design space (frame + glyph). The
glyph ops are reused for full-bleed, adaptive-icon foreground, maskable,
and monochrome variants. See `src/scene.mjs` for the op vocabulary
(`tile`, `poly`, `polyline`, `ring`, `arc`, `dot`, `text`, `bg`, `glow`,
`dots`, `bar`, `rect`, `disc`, `ellipse`, `line`) — design lives in the
spec + profile, rendering engines are interchangeable plumbing.

Profile fields: `fontFamily`, `bannerLayout` (`stacked`|`left`),
`socialLayout` (`split-panel`|`left-stack`|`centered`), `backdrop`
(`{ glows, dots, bar }`), `showOrgPill`, `showStrip`. Any field can be
overridden per project.

## Notes

- **Every image ships dark + light.** Portals pick by theme. The
  canonical drop-ins (`.github/social-preview.png`, `logo/favicon.ico`,
  platform bundles) are the dark variant.
- **ICO files are dark-only.** An ICO cannot reliably follow the OS
  light/dark setting; system-aware switching belongs to the host app's
  resource layer (Windows resource DLL, macOS asset catalogs, Android
  `values-night`, …), which wires in the matching generated variant.
- **Fonts**: text renders with the profile font family. The WASM tier
  registers a system UI font when found, otherwise fetches a font from
  Google Fonts in-memory at render time (nothing is downloaded to disk
  or bundled). The ImageMagick and GDI+ tiers use OS font resolution.
- **No machine-specific paths**: everything derives from the toolkit's
  own location, CLI arguments, `specs/`, or PATH. Move the folder and
  the org layout with it, and it keeps working.
- `verify.mjs` checks kit structure without any image engine.

## License

MIT — see `LICENSE`.
