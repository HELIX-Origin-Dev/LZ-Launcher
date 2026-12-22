# taurifier-adblock

Taurifier's bundled adblocking engine, shipped inside the template
(`app/adblock/`, copied into every generated workspace) so all
Taurifier-built apps share one engine. Wraps Brave's `adblock-rust`.

## How it's enabled

Passing `--adguard` at generation time enables proper blocking for
that app by default:

- **Built-in base (coded into the crate):** official EasyList +
  EasyPrivacy snapshots in `lists/` (attribution/licence in
  `lists/NOTICE.md`), compiled in with `include_str!`.
- **HELIX supplement (also coded in):** `lists/helix-supplement.txt`
  — adult ad/popunder networks the official lists miss, vendored
  in-repo (source of truth: `taurifier-catalog`
  `assets/shared/adguard.txt` curated section; keep in sync).
- **Per-app supplements:** rule files passed via `--adguard <files>`
  or catalogue profiles are stamped by the builder into the
  generated app and layered on top at engine construction.

Users never need to ship their own lists: the built-in base carries
as many ad domains as possible, adult networks included.

## Universality rule

The engine and its callers are **site-agnostic**: no Rust module may
hardcode one of our sites' base URLs or endpoints. The target URL
and supplemental rule texts always come from the generated
`taurifier-options.json` / builder-stamped data, so the same crate
works for any site a user wraps — site-specific rules live in
*data* (per-site easylist files), never in code.

## Platform delivery

- **Navigation checks** (`should_block`): everywhere, immediately.
- **WebKit content-blocker JSON** (`content_blocking_json`,
  network rules only): macOS (`WKContentRuleListStore`) and Linux
  (`WebKitUserContentFilterStore` via `webkit2gtk-sys` FFI) —
  attach before first navigation (template platform modules).
- **Windows/WebView2 request interception:** COM
  `AddWebResourceRequestedFilter` callback consulting
  `should_block` (template platform module; FFI callbacks must be
  `catch_unwind`-guarded).

## Refreshing the bundled lists

Re-download `lists/easylist.txt` / `lists/easyprivacy.txt` from the
URLs in `lists/NOTICE.md` (snapshot date is in each file's `!
Version:` header). Consuming apps key their compiled-engine cache
on a hash of the sources + supplemental texts, so updated lists
take effect automatically on next launch.
