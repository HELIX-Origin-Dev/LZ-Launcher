# Obsidian — installing this theme in your own site

This directory (`portal/`) is both the HELIX Origin site and a reusable
theme/engine for other zero-build GitHub Pages sites. It is **not** a
Jekyll theme: GitHub's `remote_theme:` import only works with Jekyll
builds, and this site assembles with a Node build (`scripts/build-pages.mjs`)
instead. The supported way to use it in your site is the installer below
(equivalent to copying the theme files, with safe update semantics).

Rendered user + developer documentation for the theme lives under
`/docs/` on any site built with it (the `_guides/` collection in this
directory: installing, configuring, writing pages, appearance, site
data, building/deploying, updating/extending, troubleshooting).

## Install

From a clone of this repository, run the installer against your site:

```bash
node HELIX-Origin-Dev.github.io/portal/scripts/install-theme.mjs /path/to/my-site/portal

cd /path/to/my-site/portal
node scripts/build-pages.mjs _site
node scripts/serve-local.mjs   # http://localhost:8137/ (PORT=… to change)
```

The installer reads `theme.json` (in this directory) and:

- copies all **theme/engine** files into your `portal/` (always
  overwritten — re-running the installer is how you take theme updates);
- scaffolds **starter content** only where you have none yet
  (`_config.yml`, `_pages/index.md`, `_pages/docs.md` entry-layout
  example, `_data/nav.yml`, example
  `custom/` hook + stylesheet, logo/favicon) — existing content is
  never touched unless you pass `--force`.

Useful flags: `--dry-run` (print the plan, change nothing), `--force`
(overwrite scaffold files too).

## What to replace with your own content

| Path | What it is | Replace with |
| --- | --- | --- |
| `_config.yml` | Site identity, aux links, collections | Your title/domain/org (search `YOUR-ORG`/`example.com`) |
| `_pages/` | Your pages (Markdown + front matter) | Your content; delete the scaffold page when ready |
| `_<collection>/` | Collection item folders you declare in `_config.yml` | Your items (the HELIX `_guides/` is example content) |
| `_data/nav.yml` | Extra/anchor nav links | Your anchor links (pages add themselves via `nav_label`) |
| `assets/img/` | Branding + per-repo icons/previews | Your logo, favicon, images |
| `CNAME` | Custom domain | Your domain, or delete for `*.github.io` |

Everything else is theme engine — don't edit it in your copy; update it
by re-running the installer (or a `git subtree pull`, below):

`scripts/` (builder, data generators, asset generators, vendored
`marked`), `_layouts/`, `_includes/`, `_sass/`, `assets/js/` engine
modules (`app.js`, `api.js`, `render.js`, `theme*.js`, `site-config.js`,
`features/`, `vendor/`), `theme.json`, and this file.

## GitHub Pages workflow for your site

Keep `.github/workflows/` in your repo root and run the build with the
site directory as the working directory:

```yaml
jobs:
  build:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: portal
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: node scripts/build-pages.mjs _site   # self-contained: copies CNAME/assets/data too
      - uses: actions/upload-pages-artifact@v5
        with:
          path: portal/_site
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
    steps:
      - uses: actions/deploy-pages@v5
```

## Alternative: git subtree (track upstream in your history)

```bash
# one-time
git subtree add --prefix=portal https://github.com/HELIX-Origin-Dev/HELIX-Origin-Dev.github.io main --squash
# updates
git subtree pull --prefix=portal https://github.com/HELIX-Origin-Dev/HELIX-Origin-Dev.github.io main --squash
```

Use the installer if you want a clean copy with content scaffolding;
use subtree if you want engine updates as mergeable commits. Either way,
content paths listed above stay yours.

## Overrides & hooks (just-the-docs model)

Your `custom/` directory is never overwritten by theme updates, and
the builder resolves theme files through it:

- **Shadow overrides** — a file at `custom/<path>` replaces the theme
  file at `<path>`:
  - `custom/_layouts/<name>.html` — your own layouts (or replacement
    `default.html`)
  - `custom/_includes/header.html` / `footer.html` / `modal.html`
  - `custom/_sass/color-schemes/_dark.scss` (full replaced design-token
    file) or any other `_sass/<module>.scss`; custom-only CSS modules
    are copied to `assets/css/` too (link them from `head_custom.html`)
  - `custom/_sass/custom.scss` — the just-the-docs-style **additive**
    layer: appended **last** into the `obsidian.css` bundle
    (after every theme module), so your rules win at equal
    specificity without replacing any theme module. This is the
    preferred place for site-specific CSS tweaks
- **Hook includes** — optional files spliced into fixed slots when
  they contain real markup (custom version wins; absent, empty, or
  comment-only = treated as not there):
  - `_includes/head_custom.html` — end of `<head>`, after stylesheets
  - `_includes/header_custom.html` — inside `<header>`, after the nav
  - `_includes/footer_custom.html` — after the footer
  - `_includes/body_custom.html` — end of `<body>`, after the app script

Hooks may use the `{{ROOT}}` and `{{ASSET_VERSION}}` tokens. The
installer scaffolds an example `custom/_includes/head_custom.html`;
the HELIX site dogfoods the same mechanism. Prefer tokens
(`_sass/color-schemes/_dark.scss` / `_light.scss` values) for
color/shape changes and hooks for meta/analytics; reach for shadow
overrides of layouts/includes only when you need structural changes
that survive theme updates. (Note: the shipped layouts hardcode the
CSP meta, `og:image`, favicon paths, and font links — shadow a
layout to change those.)

## Branding kit

`scripts/branding/` in this repo is the HELIX branding generator (also
mirrored at the org workspace's `scripts/branding/`): spec-driven
generation of complete per-project kits — logos, banners, social
cards, and (for packaged Electron apps) DMG backgrounds and platform
icon bundles, always in dark+light variants. The hub's project cards
consume kit outputs via each repo's `.github/hub.json` image sources,
converted to WebP at hub-build time. See the
[Branding Kit guide](/docs/obsidian/branding-kit/) for usage, spec
shape, and the `"dmg"` / `"iconBundles"` opt-ins.

## Versioning

`theme.json` carries the theme `version`. Bump it when theme/engine
files change incompatibly; site content changes don't require a bump.
