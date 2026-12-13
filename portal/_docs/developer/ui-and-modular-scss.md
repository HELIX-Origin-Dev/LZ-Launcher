---
title: "UI Architecture & Modular SCSS"
description: "The frontend ( src/ ) is built with React 19, TypeScript, Vite, and Modular SCSS (.module.scss ) with zero Tailwind or monolithic CSS files."
slug: "developer/ui-and-modular-scss"
category: "Developer"
weight: 11
---

The frontend (`src/`) is built with **React 19**, **TypeScript**, **Vite**, and **Modular SCSS** (`*.module.scss`) with zero Tailwind or monolithic CSS files.

---

## Modular SCSS Design System (`src/styles/`)

| File | Role |
| --- | --- |
| `_tokens.scss` | Surface palette, borders, radii, elevation shadows, layout sizes, and CSS-variable accent bindings |
| `_mixins.scss` | Reusable layout & visual helpers (`flex-center`, `flex-between`, `truncate`, `line-clamp`, `glass-panel`) |
| `_reset.scss` | Cross-browser normalization and dark scrollbar styling |
| `global.scss` | Base typography, root custom properties, and 5 live `html[data-accent="..."]` theme presets |

Vite's `css.preprocessorOptions.scss.loadPaths` includes `src/styles`, so any component stylesheet simply imports:

```scss
@use 'tokens' as *;
@use 'mixins' as *;
```

---

## Game Cards: Shared Data & Cover Logic

Game cards must never re-implement their own data cleanup or artwork markup:

- **`shared/gameSummary.ts`** — `normalizeGameSummary()` / `normalizeGameSummaries()` is the required boundary for any parser or API mapping that returns a `GameSummary`. It guarantees a real display title (`isSlugTitle` detects raw URL slugs, `titleFromSlug` humanizes only separator-containing slugs so single-word titles keep their capitalization), trims cover URLs, dedupes preview images, and keeps `imageCount` in sync.
- **`src/components/GameCover.tsx`** — the single artwork block: 16:9.5 aspect ratio, `object-fit: cover`, SFW blur, `CoverOverlayBadges` left/right slots, optional bottom overlay, list-mode sizing, and a fallback tile when no artwork exists. Used by `GameCard` (catalog, dashboard, profile collections) and by My Library cards.
- **`GameCard`** additionally backfills `engine`, `version`, and platform pills from the installed library entry when a sparse remote/profile summary lacks them, so the same game looks identical everywhere.

Section ownership: LewdZone account collections (Favorites, History, Lists, Notifications) render only in **Profile**. **My Library** renders installed titles with collection filters and does not duplicate those sections as filters.

---

## Live CSS Variable Theming

All interactive highlights, active nav states, badges, focus rings, and progress bars bind exclusively to CSS custom properties—never hardcoded hex colors:

| Token (SCSS) | CSS Custom Property | Purpose |
| --- | --- | --- |
| `$accent` | `--lz-accent` | Primary accent color |
| `$accent-hover` | `--lz-accent-hover` | Hover highlight |
| `$accent-deep` | `--lz-accent-deep` | Gradient dark stop / pressed state |
| `$accent-soft` | `--lz-accent-soft` | Secondary gradient highlight |
| `$accent-text` | `--lz-accent-text` | High-contrast accent text on muted pills |
| `$accent-muted` | `--lz-accent-muted` | Active tab / badge translucent background |
| `$accent-subtle` | `--lz-accent-subtle` | Subtle radial ambient glow & card tint |
| `$accent-border` | `--lz-accent-border` | Active / focused border highlight |
| `$accent-glow` | `--lz-accent-glow` | Drop-shadow / box-shadow glow |

When `settings.accentPreset` changes (`crimson`, `cyan`, `violet`, `emerald`, `amber`), `LauncherContext` updates `document.documentElement.dataset.accent`, re-theming the entire UI instantaneously.

---

## Shared UI Primitives (`src/components/ui/`)

Reusable primitives enforce consistent spacing, accessibility, and hover/focus behavior across all pages:

- `Button` (`Button.tsx` + `Button.module.scss`) — variants: `primary`, `secondary`, `ghost`, `danger`, `success`; sizes: `sm`, `md`, `lg`.
- `Badge` (`Badge.tsx` + `Badge.module.scss`) — tones: `default`, `accent`, `success`, `warning`, `danger`, `info`.
- `Modal` (`Modal.tsx` + `Modal.module.scss`) — backdrop click, `Escape` dismissal, accessible header/body/footer slots.
- `EmptyState` (`EmptyState.tsx` + `EmptyState.module.scss`) — consistent zero-data & offline fallback cards.

---

## Responsive Desktop-to-Mobile Breakpoints

- **Desktop (`> 960px`)**: Fixed left sidebar (`$sidebar-width`), top frameless title bar (`TitleBar`) with macOS `hiddenInset` or Windows/Linux window buttons.
- **Compact Desktop / Tablet (`<= 960px`)**: Narrower sidebar (`196px`) and responsive card grids.
- **Mobile / Android (`<= 768px`)**:
  - `.workspace` flips to `flex-direction: column-reverse`, turning `Sidebar` into a bottom tab bar with `env(safe-area-inset-bottom)` padding.
  - `TitleBar` hides desktop window controls when `hostOS === 'android'`, adds `env(safe-area-inset-top)` padding, and collapses text labels on utility pills to maximize search width.
  - Toast stack shifts cleanly above the bottom navigation bar.
