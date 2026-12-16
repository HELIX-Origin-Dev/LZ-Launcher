# lz-launcher — Brand Kit

Official branding assets for **lz-launcher** by **HELIX Origin**.

![lz-launcher Banner](banners/readme-banner-1280x320-dark.png)

Every image ships in **two variants** — `-dark` and `-light` — for dark and
light surfaces (the project portals select by theme). The drop-in files
`.github/social-preview.png` and `logo/favicon.ico` are the dark variant.

Social cards are **brand-only** (mark + feature panel) — no UI screenshots,
version numbers, or account claims, so they never go stale.

## Color Palette

### dark variant

| Name | Hex | Role |
| --- | --- | --- |
| Deep Space | `#090B12` | Dark tile background & badge label color |
| Elevated Card | `#131627` | Tile gradient start & card surface |
| Backdrop Start | `#0A0B12` | Banner/card backdrop gradient start |
| Backdrop End | `#140D18` | Banner/card backdrop gradient end |
| Helix Sky | `#38BDF8` | Primary accent |
| Helix Indigo | `#818CF8` | Secondary accent |
| Helix Crimson | `#F43F5E` | Flagship accent & footer |
| Passing Mint | `#86EFAC` | Feature strip & passing indicators |
| Light Ink | `#F8FAFC` | Headings & primary text |
| Muted Slate | `#B6BECE` | Secondary text |

### light variant

| Name | Hex | Role |
| --- | --- | --- |
| Paper | `#F8FAFC` | Light backdrop gradient start |
| Mist | `#E2E8F0` | Light backdrop gradient end |
| White Tile | `#FFFFFF` | Tile gradient start |
| Fog | `#E2E8F0` | Tile gradient end |
| Helix Sky | `#38BDF8` | Primary accent |
| Helix Indigo | `#818CF8` | Secondary accent |
| Crimson Deep | `#E11D48` | Flagship accent (deepened for light surfaces) |
| Mint Deep | `#16A34A` | Feature strip (deepened for light surfaces) |
| Ink | `#090B12` | Headings & primary text |
| Slate | `#475569` | Secondary text |

## Asset Inventory

### 1. Logos & Icons (`logo/`)

| File | Format / Sizes | Best Used For |
| --- | --- | --- |
| `logo/lz-launcher-logo-{dark,light}.svg` | Scalable SVG (`512x512` viewBox) | Docs favicons, web headers, embeds |
| `logo/lz-launcher-master-{dark,light}.png` | Lossless PNG (`1024x1024`) | Print, high-DPI press assets |
| `logo/lz-launcher-{dark,light}.ico`, `logo/favicon{,-light}.ico` | Multi-frame ICO (`16`–`256` px) | Windows shortcuts, browser favicons |
| `logo/png/lz-launcher-{N}x{N}-{dark,light}.png` | `16`, `24`, `32`, `48`, `64`, `128`, `180`, `192`, `256`, `512`, `1024` px | App icons, Apple touch icon, web manifests |

### 2. Platform Banners (`banners/`)

| File (each in `-dark` / `-light`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| `readme-banner-1280x320` | `1280 x 320` | `4:1` | GitHub README hero header |
| `twitter-x-header-1500x500` | `1500 x 500` | `3:1` | X / Twitter header |
| `linkedin-banner-1584x396` | `1584 x 396` | `4:1` | LinkedIn cover banner |
| `discord-banner-960x540` | `960 x 540` | `16:9` | Discord community banner |
| `youtube-banner-2560x1440` | `2560 x 1440` | `16:9` | YouTube channel / showcase art |

### 3. Social Previews & Avatars (`social/`)

| File (each in `-dark` / `-light`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| `github-social-preview-1280x640` | `1280 x 640` | `2:1` | GitHub repository social preview *(dark copy also at `.github/social-preview.png`)* |
| `og-card-1200x630` | `1200 x 630` | `1.91:1` | OpenGraph (`og:image`), Discord embeds, LinkedIn |
| `twitter-card-1200x675` | `1200 x 675` | `16:9` | X / Twitter `summary_large_image` share card |
| `avatar-512x512` & `avatar-1024x1024` | `512 x 512`, `1024 x 1024` | `1:1` | Circular-safe social & press avatars |

### 4. Platform Icon Bundles (`icons/`)

Canonical **dark** bundle set (plus `icons/fullbleed-master-1024.png`, the
opaque full-bleed source for macOS/iOS/Android). `.ico` files are dark-only
by design: an ICO cannot reliably follow the OS light/dark setting, so
system-aware switching belongs to the host app's resource layer (Windows
resource DLL, macOS asset catalogs, Android values-night, …) — projects wire
the matching generated variant in at packaging time.

| Bundle | Contents | Wire into |
| --- | --- | --- |
| `icons/windows/` | `icon.ico` (16–256), `icon.png` (256) | Electron `build/icons/icon.ico`, NSIS installer/uninstaller icons |
| `icons/macos/` | `icon.icns` + `icon.iconset/` (16–1024) | Electron `build/icons/icon.icns` |
| `icons/linux/` | `png/{N}x{N}.png` (16–512), `scalable/lz-launcher.svg`, `hicolor/` theme layout | Electron `build/icons/png`, Linux desktop entries |
| `icons/ios/` | `AppIcon.appiconset/` + `Contents.json` (20–1024, opaque) | Xcode asset catalogs (Capacitor/Cordova/Electron-mobile shells) |
| `icons/android/` | `res/mipmap-{mdpi..xxxhdpi}/`: legacy `ic_launcher.png`, `ic_launcher_round.png`, adaptive `ic_launcher_foreground/background/monochrome.png` (108dp canvases) + `mipmap-anydpi-v26` XML + `values` color; `play-store-512x512.png` | `android/app/src/main/res/` |
| `icons/web/` | `favicon-16/32`, `apple-touch-icon.png` (180), `android-chrome-192/512`, `maskable-icon-512x512.png` | Portal `theme/` favicons, PWA manifests |

### 5. Installer Art (`dmg/`)

| File (each in `-dark` / `-light`) | Dimensions | Wire into |
| --- | --- | --- |
| `dmg-background-{dark,light}.png` | `540 x 380` | macOS DMG Finder window background (packager copies to the installer assets) |
