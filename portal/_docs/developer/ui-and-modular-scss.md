---
title: "UI Architecture & Modular SCSS"
description: "UI Architecture & Modular SCSS"
slug: "developer/ui-and-modular-scss"
category: "Developer"
weight: 11
---

The frontend (`src/renderer/`) is built with **React 19**, **TypeScript**, **Vite**, and **Modular SCSS** (`*.module.scss`) with zero Tailwind or monolithic component CSS.

---

## Design Tokens (`src/renderer/styles/`)

| File | Role |
| --- | --- |
| `_tokens.scss` | Palette (CSS custom properties, dark `:root` + light `[data-theme]`), typography, spacing, radii, shadows, layout sizes, z-index scale |
| `global.scss` | Reset, base typography, scrollbars, focus rings, SFW-blur rule (`[data-sfw='true'] img[data-thumb]`) |

Vite's SCSS load paths include `src/renderer/styles`, so component stylesheets import tokens without relative paths:

```scss
@use 'tokens' as t;

.card {
  background: t.$color-surface;
  color: t.$color-accent-text;
}
```

Nothing outside `_tokens.scss` hard-codes a color, radius, or duration.

---

## App State & Routing

The shell (`App.tsx`) owns all cross-page state — route, settings, library, downloads, auth, running games, collections — initialises it from the bridge, then subscribes to bridge push feeds (`library.onUpdated`, `downloads.onUpdated`, `auth.onStateChanged`, …). Pages receive narrow props. The route is a typed value (`src/renderer/routes.ts`), not a URL: `dashboard | catalog | game | library | downloads | community | requests | settings` (profile/account tabs live on the Dashboard; login sits at the top of Settings). The shell also owns the SFW age gate: unauthenticated sessions are always blurred (`data-sfw`), and signed-out clicks outside Settings redirect to the login section.

### Shell

- **Top titlebar**: minimal 44px bar with the brand icon/name and per-OS window controls (custom caption buttons on frameless Windows/Linux; native traffic lights on macOS). The bar is a drag region; signed-in account details live on the Dashboard, and sign-in itself is the top card on Settings.
- **Full-width bottom bar** (org standard): fixed stripe at the shell bottom with icon-only buttons; destination names live in tooltips/`aria-label`s, and live counts (active downloads, available updates) ride as badges. In-flow, so content never hides under it.
- **Privacy lock**: when a PIN is set, the shell starts locked and renders the PIN overlay instead of the page; boss-key and tray lock requests route here.

---

## Game Cards & Covers

Cards never re-implement data cleanup or artwork markup:

- **`shared/gameSummary.ts`** — `normalizeGameSummary()` is the required boundary for any parser/API `GameSummary`. It guarantees a display title, trims cover URLs, dedupes preview images, and keeps `imageCount` in sync.
- **`GameCover`** (`src/renderer/components/GameCover.tsx`) — the single artwork block: 16:9, `object-fit: cover`, `data-thumb` (SFW blur via the global rule when the shell sets `data-sfw`), optional top-left/right/bottom overlay slots, list-mode sizing, and a fallback tile.
- **`GameCard`** — hover cycles preview screenshots; the **Installed** marker is persistent (installed-first convention). Library cards reuse `GameCover` with their own metadata.

---

## Live CSS Variable Theming

Highlights, active nav states, badges, focus rings, and progress bars bind to CSS custom properties — never hardcoded hex outside the token file:

| Token (SCSS) | CSS Custom Property | Purpose |
| --- | --- | --- |
| `$color-accent` | `--color-accent` | Primary accent |
| `$color-accent-hover` | `--color-accent-hover` | Hover shade |
| `$color-accent-soft` | `--color-accent-soft` | Translucent accent background |
| `$color-accent-text` | `--color-accent-text` | Accent as readable text |

When `settings.accentPreset` changes (`crimson`, `cyan`, `violet`, `emerald`, `amber`), the shell sets the accent custom properties inline on the root element and the whole UI re-themes instantly.

---

## Shared UI Primitives (`src/renderer/components/ui/`)

- `Button` — variants: `primary`, `secondary`, `ghost`, `success`, `danger`; sizes: `sm`, `md`, `lg`; optional `fullWidth`.
- `Badge` — tones: `accent`, `neutral`, `success`, `warning`, `danger`, `info`; optional overlay treatment for artwork.
- `Modal` — backdrop-click dismissal, accessible labelled dialog.
- `EmptyState` — consistent zero-data & offline fallback cards.

---

## Responsive Behavior

LZ Launcher is a desktop app (minimum window 1024px). Layouts reflow by grid tracks instead of breakpoints: card grids collapse columns as width shrinks, the GameDetail two-column layout stacks under 980px, and the Dashboard split stacks likewise. There is no mobile/tablet layout — the window simply enforces its minimum size.
