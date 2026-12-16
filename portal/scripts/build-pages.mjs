/**
 * Zero-build page assembly (just-the-docs/Jekyll analogue without Jekyll).
 *
 * Sources (all under this directory, the site root):
 *   _pages/…/*.md         normal pages (Markdown body + YAML front matter)
 *   _<collection>/*.md     collection items (config `collections:` in
 *                          _config.yml); each item can feed card listings
 *                          on index pages and optionally get a detail page
 *   _layouts/{layout}.html page skeleton (default)
 *   _includes/*.html       shared header/footer/modal partials
 *   _data/nav.yml          extra/anchor nav links (merged with page
 *                          front-matter nav entries, deduped by URL)
 *   _config.yml            site config (title/description/org/portal/aux,
 *                          collections)
 *   _sass/*.css            copied to <out>/assets/css/
 *
 * Front matter (per page; see README "Authoring pages"):
 *   title, description, permalink, layout, modal,
 *   nav_label + nav_order (+ optional nav_url) for menu entries,
 *   hero {eyebrow, title, lead, actions[], kpis: org|status, sync_text},
 *   blocks[] typed sections (spotlight, repo_grid, releases, table,
 *   discussions, cards, collection, markdown, html),
 *   cards[] custom card data for `cards` blocks without a source.
 * The Markdown body becomes a prose section (or sits at the
 * `- type: markdown` block). Unknown block types fail the build.
 *
 * The build is self-contained: besides HTML/CSS it also copies CNAME,
 * _config.yml, assets/ and data/ (when present) into the output dir,
 * so `node scripts/build-pages.mjs _site` produces a deployable site
 * locally, exactly like the Pages workflow's assemble step.
 *
 * Usage: node scripts/build-pages.mjs <outDir>   (default: _site)
 * Dependencies are vendored and build-time-only (never deployed):
 * js-yaml (assets/js/vendor/) and marked (scripts/vendor/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { importProjectDocs } from './lib/import-project-docs.mjs';

const require = createRequire(import.meta.url);
const yaml = require('../assets/js/vendor/js-yaml.min.js');
const markedModule = require('./vendor/marked.min.js');
const marked = markedModule.marked || markedModule;
marked.setOptions({ gfm: true, breaks: false });

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.resolve(process.argv[2] || path.join(ROOT_DIR, '_site'));

// Bump manually whenever CSS/JS assets change (cache-busting ?v=).
// theme.js hardcodes the matching ?v= for the giscus CSS URLs —
// keep the two strings in sync (build fails if they diverge).
const ASSET_VERSION = '20261214m';

// Refuse to clean arbitrary directories: only ever wipe an output
// dir inside (or explicitly named _site under) the site root.
if (
  OUT_DIR === ROOT_DIR ||
  OUT_DIR === path.parse(OUT_DIR).root ||
  ROOT_DIR.startsWith(OUT_DIR + path.sep)
) {
  throw new Error(`build-pages: refusing to use unsafe output dir ${OUT_DIR}`);
}
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const DEFAULT_NAV = [
  { title: 'Flagships', url: '/#spotlight-section', nav_order: 1 },
  { title: 'Projects', url: '/projects/', nav_order: 2 },
  { title: 'Releases', url: '/releases/', nav_order: 3 },
  { title: 'Community', url: '/#community', nav_order: 4 },
];

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyTokens(template, tokens) {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match
  );
}

function loadYaml(file, fallback) {
  try {
    return yaml.load(fs.readFileSync(path.join(ROOT_DIR, file), 'utf8')) ?? fallback;
  } catch (err) {
    console.warn(`[build-pages] WARN: could not load ${file} (${err.message}) — using defaults`);
    return fallback;
  }
}

const siteConfig = loadYaml('_config.yml', {});

// External docs sites (`docs_sites:` in _config.yml) are link-only
// catalog entries: docs files live in each repo's own docs folder
// and site; the hub renders cards linking out to them. No importing
// or mirroring of external docs into this site.
const DOCS_FORMAT_LABELS = {
  obsidian: 'Obsidian',
  mdbook: 'mdBook',
  mkdocs: 'MkDocs',
  jekyll: 'Jekyll',
  hugo: 'Hugo',
  docusaurus: 'Docusaurus',
  quarto: 'Quarto',
  website: 'Website',
  markdown: 'Markdown',
};
const DOCS_FORMAT_ORDER = ['obsidian', 'mdbook', 'mkdocs', 'jekyll', 'hugo', 'docusaurus', 'quarto', 'website', 'markdown'];
// Repository -> internal landing permalink for docs sites imported
// into the hub at build time (`mirror: true` in docs_sites; see
// scripts/lib/import-project-docs.mjs). Absent = catalog links out.
const mirroredLandingByRepo = new Map();
// Slugs (lowercase) of repos that ship .github/hub.json without
// exclude:true, filled in by the docs-import block below. A repo
// with no hub.json — or with exclusion enabled in its own hub.json —
// does not appear in the hub at all (no catalog card, no docs
// mirror, no docs-catalog entry). Null when the config fetch was
// unavailable (offline/dev): gating then degrades to unfiltered lists.
let hubPresentSlugs = null;

function docsSiteExternalUrl(entry) {
  const meta = (entry.repo && siteConfig.catalog?.repos?.[entry.repo]) || {};
  return (
    entry.url ||
    meta.docs_url ||
    (entry.repo ? `https://${entry.repo}.${siteConfig.portal?.wildcard_docs_base || 'example.com'}/` : '#')
  );
}

// Cache-bust consistency guard (theme.js hardcodes the same version
// for its giscus CSS ?v= params).
{
  const themeSrc = fs.readFileSync(path.join(ROOT_DIR, 'assets/js/theme.js'), 'utf8');
  const themeVersions = [...themeSrc.matchAll(/\?v=(\d{8}[a-z]?)/g)].map((m) => m[1]);
  const mismatched = themeVersions.filter((v) => v !== ASSET_VERSION);
  if (mismatched.length) {
    throw new Error(
      `build-pages: theme.js cache-bust version(s) ${[...new Set(mismatched)].join(', ')} != ASSET_VERSION ${ASSET_VERSION}`
    );
  }
}

function mdInline(text) {
  return text == null ? '' : marked.parseInline(String(text));
}

const CALLOUT_LABELS = { NOTE: 'Note', TIP: 'Tip', IMPORTANT: 'Important', WARNING: 'Warning', CAUTION: 'Caution' };

function splitFences(md) {
  const segments = [];
  let current = { fenced: false, lines: [] };
  let fenceChar = null;
  for (const line of md.split('\n')) {
    const fenceMatch = line.match(/^\s{0,3}(```+|~~~+)/);
    if (!fenceChar && fenceMatch) {
      segments.push(current);
      fenceChar = fenceMatch[1][0];
      current = { fenced: true, lines: [line] };
      continue;
    }
    current.lines.push(line);
    if (fenceChar && fenceMatch && fenceMatch[1][0] === fenceChar) {
      segments.push(current);
      fenceChar = null;
      current = { fenced: false, lines: [] };
    }
  }
  segments.push(current);
  return segments;
}

/** GitHub-style dangerous-tag/attr stripping for raw HTML in authored
 *  Markdown (outside fenced code, where contents stay literal). */
function stripDangerousHtml(text) {
  return text
    .replace(/<\/?(script|iframe|object|embed|form|style|link|meta|base|title)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\b(href|src)(\s*=\s*)(["'])\s*javascript:[^"']*\3/gi, '$1$2$3#$3');
}

function extractFootnoteDefs(text, defs) {
  const out = [];
  let current = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^\[\^([A-Za-z0-9_-]+)\]:\s?(.*)$/);
    if (m) {
      current = { id: m[1], parts: [m[2]] };
      defs.set(m[1], current);
      continue;
    }
    if (current && /^(\s{4}|\t)/.test(line)) {
      current.parts.push(line.trim());
      continue;
    }
    current = null;
    out.push(line);
  }
  return out.join('\n');
}

function expandCallouts(text, placeholders) {
  const lines = text.split('\n');
  const out = [];
  const re = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i;
  for (let i = 0; i < lines.length; ) {
    const m = lines[i].match(re);
    if (!m) {
      out.push(lines[i]);
      i++;
      continue;
    }
    const type = m[1].toUpperCase();
    const customTitle = m[2].trim();
    const inner = [];
    let j = i + 1;
    while (j < lines.length && /^>/.test(lines[j])) {
      inner.push(lines[j].replace(/^\s*>\s?/, ''));
      j++;
    }
    const titleHtml = customTitle ? mdInline(customTitle) : CALLOUT_LABELS[type];
    const id = placeholders.length;
    placeholders.push(
      `<div class="callout callout-${type.toLowerCase()}"><p class="callout-title">${titleHtml}</p><div class="callout-body">${marked.parse(inner.join('\n'))}</div></div>`
    );
    out.push(`<!--CALLOUT${id}-->`);
    i = j;
  }
  return out.join('\n');
}

/**
 * GitHub-flavored extensions on top of marked's GFM core (tables,
 * strikethrough, task lists, autolink literals): alert callouts
 * (`> [!NOTE]` …), footnotes (`[^id]`), and dangerous-raw-HTML
 * stripping — all applied outside fenced code blocks so code, mermaid
 * sources, and examples stay literal. Callouts are swapped for HTML
 * comment placeholders during parsing and spliced back afterwards,
 * so CommonMark HTML-block rules can't mangle their inner markup.
 * Mermaid fences pass through untouched (rendered client-side).
 */
function expandMarkdownFeatures(md) {
  const segments = splitFences(md);
  const defs = new Map();
  const placeholders = [];

  for (const seg of segments) {
    seg.text = seg.lines.join('\n');
    if (!seg.fenced) seg.text = extractFootnoteDefs(stripDangerousHtml(seg.text), defs);
  }

  const refOrder = [];
  const refNum = new Map();
  for (const seg of segments) {
    if (seg.fenced) continue;
    for (const match of seg.text.matchAll(/\[\^([A-Za-z0-9_-]+)\]/g)) {
      if (defs.has(match[1]) && !refNum.has(match[1])) {
        refNum.set(match[1], refOrder.length + 1);
        refOrder.push(match[1]);
      }
    }
  }

  for (const seg of segments) {
    if (seg.fenced) continue;
    seg.text = seg.text.replace(/\[\^([A-Za-z0-9_-]+)\]/g, (whole, id) =>
      defs.has(id) ? `<sup id="fnref-${id}"><a href="#fn-${id}">${refNum.get(id)}</a></sup>` : whole
    );
    seg.text = expandCallouts(seg.text, placeholders);
  }

  const footnotesHtml = refOrder.length
    ? `<div class="footnotes"><hr><ol>${refOrder
        .map(
          (id) =>
            `<li id="fn-${id}">${marked.parseInline(defs.get(id).parts.join(' '))} <a href="#fnref-${id}" class="footnote-backref" aria-label="Back to reference">↩</a></li>`
        )
        .join('')}</ol></div>`
    : '';

  return { text: segments.map((s) => s.text).join('\n'), placeholders, footnotesHtml };
}

function mdBlock(text) {
  if (text == null) return '';
  const { text: expanded, placeholders, footnotesHtml } = expandMarkdownFeatures(String(text));
  let html = marked.parse(expanded);
  placeholders.forEach((ph, i) => {
    html = html.split(`<!--CALLOUT${i}-->`).join(ph);
  });
  return footnotesHtml ? `${html}\n${footnotesHtml}` : html;
}

/** Canonical '/…' URLs rebase under the page root; external/anchor/
 *  relative URLs pass through untouched. */
function resolveUrl(root, url) {
  const u = String(url ?? '');
  if (/^(https?:)?\/\//i.test(u) || u.startsWith('#') || u.startsWith('mailto:')) return u;
  if (u.startsWith('/')) return root + u.slice(1);
  return u;
}

function isExternal(url) {
  return /^https?:\/\//i.test(String(url ?? ''));
}

function externalAttrs(url) {
  return isExternal(url) ? ' target="_blank" rel="noopener noreferrer"' : '';
}

function btnClass(style, small = false) {
  const variant = style === 'primary' ? ' btn-primary' : style === 'ghost' ? ' btn-ghost' : '';
  return `btn${variant}${small ? ' btn-sm' : ''}`;
}

function actionHTML(root, action) {
  const label = escapeHtml(action.label ?? '');
  const href = escapeHtml(resolveUrl(root, action.url ?? '#'));
  return `<a class="${btnClass(action.style)}" href="${href}"${externalAttrs(action.url)}>${label}</a>`;
}

// No manual refresh button anywhere (by design): it would bypass the
// client cache and burn the unauthenticated GitHub API quota. A page
// reload uses the cached path; developers can force a refresh via
// window.HELIX_PORTAL.refreshLive() (see assets/js/app.js).
function sectionHeadHTML(b, root = '', { sync = false } = {}) {
  const title = b.title ? `<h2 class="section-title">${mdInline(b.title)}</h2>` : '';
  const subtitle = b.subtitle
    ? `<p${b.subtitle_id ? ` id="${escapeHtml(b.subtitle_id)}"` : ''} class="section-subtitle">${mdInline(b.subtitle)}</p>`
    : '';
  let right = '';
  if (sync) {
    right = `<div class="sync-meta"><span id="sync-meta-text">Loading live GitHub data...</span></div>`;
  } else if (b.action) {
    right = `<a class="${btnClass(b.action.style, true)}" href="${escapeHtml(resolveUrl(root, b.action.url ?? '#'))}"${externalAttrs(b.action.url)}>${escapeHtml(b.action.label ?? '')}</a>`;
  }
  return `<div class="section-head"><div>${title}${subtitle}</div>${right}</div>`;
}

function heroHTML(hero, root) {
  if (!hero) return '';
  const actions = (hero.actions || []).map((a) => actionHTML(root, a)).join('');
  const actionsHTML = actions ? `<div class="hero-actions">${actions}</div>` : '';
  const syncHTML = hero.sync_text
    ? `<p id="sync-meta-text" class="section-subtitle" style="margin-top: 14px;">${escapeHtml(hero.sync_text)}</p>`
    : '';
  const catalogOff = siteConfig.features?.repo_catalog === false;
  const kpisHTML = catalogOff
    ? ''
    : hero.kpis === 'org'
      ? `<div id="kpi-grid" class="kpi-grid"></div>`
      : hero.kpis === 'status'
        ? `<div id="status-kpi-grid" class="kpi-grid"></div>`
        : '';
  return (
    `<section class="hero"><div class="container"><div class="hero-card">` +
    (hero.eyebrow ? `<div class="hero-eyebrow">${escapeHtml(hero.eyebrow)}</div>` : '') +
    (hero.title ? `<h1>${mdInline(hero.title)}</h1>` : '') +
    (hero.lead ? `<p>${mdInline(hero.lead)}</p>` : '') +
    actionsHTML +
    syncHTML +
    kpisHTML +
    `</div></div></section>`
  );
}

function toolbarHTML() {
  return (
    `<div class="toolbar"><div class="search-wrap">` +
    `<label class="sr-only" for="repo-search">Search repositories</label>` +
    `<input id="repo-search" class="search-input" type="search" placeholder="Search repositories, platforms, languages, or topics..." />` +
    `<span class="search-kbd" aria-hidden="true">/</span></div>` +
    `<label class="sr-only" for="category-filter">Filter by category</label>` +
    `<select id="category-filter" class="select-input"><option value="all">All Categories</option></select>` +
    `<label class="sr-only" for="repo-sort">Sort repositories</label>` +
    `<select id="repo-sort" class="select-input">` +
    `<option value="featured">Sort: Featured</option><option value="updated">Sort: Recently Updated</option>` +
    `<option value="stars">Sort: Most Stars</option><option value="name">Sort: Name (A–Z)</option>` +
    `</select></div>`
  );
}

function discussionsShellHTML(b) {
  return (
    `<div class="community-card">` +
    `<div id="discussions-threads" class="discussions-wrap"><p class="discussions-loading">Loading discussions…</p></div>` +
    `<div id="new-discussion-row" class="giscus-login new-discussion-row" hidden>` +
    `<p id="new-discussion-note" class="discussions-signin-note">This is a seeded thread — read-only for non-maintainers. Start a new discussion in the selected category instead:</p>` +
    `<a id="new-discussion-link" class="btn btn-sm" href="https://github.com/HELIX-Origin-Dev/.github/discussions/new" target="_blank" rel="noopener noreferrer">Start a new discussion</a></div>` +
    `<div id="giscus-login-block" class="giscus-login">` +
    `<p id="giscus-signin-note" class="discussions-signin-note">Select a discussion, then sign in with GitHub to comment:</p>` +
    `<div id="giscus-container" class="giscus-wrap"></div>` +
    `<p class="disc-meta">New comments appear above after the next sync — or view the thread instantly on GitHub.</p>` +
    `</div></div>`
  );
}

function resolveAssetSrc(root, src) {
  const s = String(src ?? '');
  if (/^(https?:)?\/\//i.test(s) || s.startsWith('data:')) return s;
  if (s.startsWith('/')) return root + s.slice(1);
  if (s.startsWith('assets/')) return root + s;
  return s;
}

function cardHTML(item, root) {
  const icon = item.icon
    ? `<img class="repo-icon" src="${escapeHtml(resolveAssetSrc(root, item.icon))}" alt="" width="256" height="256" loading="lazy" />`
    : '';
  const category = item.category ? `<div class="repo-category">${escapeHtml(item.category)}</div>` : '';
  const title = `<h3 class="repo-name">${mdInline(item.title ?? '')}</h3>`;
  const badge = item.badge ? `<span class="tag-pill is-accent">${escapeHtml(item.badge)}</span>` : '';
  const preview = item.image
    ? `<div class="spotlight-preview feature-preview"><img src="${escapeHtml(resolveAssetSrc(root, item.image))}" alt="${escapeHtml(item.image_alt || item.title || '')}" width="1280" height="640" loading="lazy" /></div>`
    : '';
  const desc = item.description ? `<p class="repo-desc feature-desc">${mdInline(item.description)}</p>` : '';
  const tags = (item.tags || []).length
    ? `<div class="tag-row">${item.tags.map((t) => `<span class="tag-pill">${escapeHtml(t)}</span>`).join('')}</div>`
    : '';
  const meta = item.meta ? `<div class="asset-meta">${escapeHtml(item.meta)}</div>` : '';
  let actions = item.actions || [];
  if (!actions.length && item.url) actions = [{ label: item.action_label || 'Read more', url: item.url }];
  const actionsHTML = actions.length
    ? `<div class="repo-actions">${actions
        .map(
          (a) =>
            `<a class="${btnClass(a.style, true)}" href="${escapeHtml(resolveUrl(root, a.url ?? '#'))}"${externalAttrs(a.url)}>${escapeHtml(a.label ?? '')}</a>`
        )
        .join('')}</div>`
    : '';
  return (
    `<article class="repo-card feature-card${item.wide ? ' feature-card-wide' : ''}">` +
    `<div class="repo-card-top"><div class="repo-ident">${icon}<div>${category}${title}</div></div>${badge}</div>` +
    preview +
    desc +
    tags +
    meta +
    actionsHTML +
    `</article>`
  );
}

function sortedItems(items, sort) {
  const list = [...items];
  if (sort === 'title') {
    list.sort((a, b) => String(a.fm.title || '').localeCompare(String(b.fm.title || '')));
  } else if (sort === 'date') {
    list.sort((a, b) => String(b.fm.date || '').localeCompare(String(a.fm.date || '')));
  } else {
    list.sort((a, b) => (Number(a.fm.weight) || 0) - (Number(b.fm.weight) || 0) || String(a.fm.title || '').localeCompare(String(b.fm.title || '')));
  }
  return list;
}

function cardsSectionHTML(b, items, root) {
  const cards = items.map((item) => cardHTML(item.fm || item, root)).join('');
  const grid = `<div class="repo-grid">${cards}</div>`;
  if (!b.title && !b.id) return grid;
  return `<section${b.id ? ` id="${escapeHtml(b.id)}"` : ''} class="section"><div class="container">${sectionHeadHTML(b, root)}${grid}</div></section>`;
}

function blockHTML(block, ctx) {
  const { root, fm, body, collections } = ctx;
  // Feature toggles from _config.yml (all default on).
  const features = siteConfig.features || {};
  if (block.type === 'discussions' && features.discussions === false) return '';
  if (
    (block.type === 'spotlight' || block.type === 'repo_grid' || block.type === 'releases') &&
    features.repo_catalog === false
  ) {
    return '';
  }
  if (block.type === 'table' && block.id === 'domain-health' && features.domain_health === false) return '';
  switch (block.type) {
    case 'spotlight':
      return `<section id="${escapeHtml(block.id || 'spotlight-section')}" class="section"><div class="container">${sectionHeadHTML(block, root, { sync: true })}<div id="spotlight-container"></div></div></section>`;
    case 'repo_grid':
      return `<section id="${escapeHtml(block.id || 'projects')}" class="section"><div class="container">${sectionHeadHTML(block, root)}${toolbarHTML()}<div id="repo-grid" class="repo-grid"></div><span id="repo-result-count" class="sr-only" role="status"></span></div></section>`;
    case 'releases':
      return `<section id="${escapeHtml(block.id || 'releases')}" class="section"><div class="container">${sectionHeadHTML(block, root)}<div id="releases-list" class="release-list"></div></div></section>`;
    case 'table': {
      const cols = block.columns || [];
      const head = cols.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join('');
      const caption = block.title ? `<caption class="sr-only">${escapeHtml(String(block.title).replace(/[*_`]/g, ''))}</caption>` : '';
      return (
        `<section id="${escapeHtml(block.id)}" class="section"><div class="container">${sectionHeadHTML(block, root)}` +
        `<div class="ci-panel"><div class="ci-table-wrap"><table class="ci-table">${caption}<thead><tr>${head}</tr></thead>` +
        `<tbody id="${escapeHtml(block.tbody_id)}"><tr><td colspan="${cols.length}">${escapeHtml(block.loading_text || 'Loading…')}</td></tr></tbody>` +
        `</table></div></div></div></section>`
      );
    }
    case 'discussions':
      return `<section id="${escapeHtml(block.id || 'community')}" class="section"><div class="container">${sectionHeadHTML(block, root)}${discussionsShellHTML(block)}</div></section>`;
    case 'news_list':
      return `<section id="${escapeHtml(block.id || 'news')}" class="section"><div class="container">${sectionHeadHTML(block, root)}<div id="news-list" class="news-list"><p class="discussions-loading">Loading announcements…</p></div></div></section>`;
    case 'docs_catalog': {
      // External docs sites declared in _config.yml `docs_sites:`,
      // grouped by format, rendered as themed cards. Sites with
      // `mirror: true` are imported at build time as themed hub
      // pages (same Obsidian engine) and linked internally; their
      // originals remain canonical on the project domains. Others
      // link out to the project's own site.
      const org = siteConfig.org?.login || '';
      const catalogRepos = siteConfig.catalog?.repos || {};
      const entries = (siteConfig.docs_sites || [])
        .filter((e) => !hubPresentSlugs || !e.repo || hubPresentSlugs.has(String(e.repo).split('/').pop().toLowerCase()))
        .map((e) => {
        const meta = (e.repo && catalogRepos[e.repo]) || {};
        const formatKey = String(e.format || 'website').toLowerCase();
        const externalUrl = docsSiteExternalUrl(e);
        const mirroredUrl = e.repo
          ? mirroredLandingByRepo.get(e.repo) || mirroredLandingByRepo.get(String(e.repo).split('/').pop())
          : undefined;
        const actions = mirroredUrl
          ? [
              { label: 'Read docs', style: 'primary', url: mirroredUrl },
              { label: 'Original site', url: externalUrl },
            ]
          : [{ label: 'Visit docs', style: 'primary', url: externalUrl }];
        if (e.repo && org) actions.push({ label: 'GitHub repo', url: `https://github.com/${org}/${e.repo}` });
        return {
          formatKey,
          formatLabel: DOCS_FORMAT_LABELS[formatKey] || formatKey,
          card: {
            title: e.title || meta.display_name || e.repo || e.url || 'Documentation',
            description: e.description || meta.fallback_description || '',
            icon: e.icon || meta.icon,
            // Framework pill: per-project primary framework from the
            // docs_sites entry (`framework:`), omitted when unset.
            badge: e.framework || undefined,
            category: e.repo || undefined,
            actions,
          },
        };
      });
      const groups = new Map();
      for (const entry of entries) {
        if (!groups.has(entry.formatKey)) groups.set(entry.formatKey, []);
        groups.get(entry.formatKey).push(entry.card);
      }
      const orderedKeys = [
        ...DOCS_FORMAT_ORDER.filter((k) => groups.has(k)),
        ...[...groups.keys()].filter((k) => !DOCS_FORMAT_ORDER.includes(k)),
      ];
      let inner = '';
      for (const key of orderedKeys) {
        const label = DOCS_FORMAT_LABELS[key] || key;
        inner += `<h3 class="docs-catalog-group">${escapeHtml(label)} <span class="docs-catalog-count">${groups.get(key).length}</span></h3>`;
        inner += `<div class="repo-grid">${groups.get(key).map((c) => cardHTML(c, root)).join('')}</div>`;
      }
      if (!entries.length) inner = `<p class="disc-meta">No external documentation sites configured (see <span class="mono">docs_sites:</span> in _config.yml).</p>`;
      return `<section id="${escapeHtml(block.id || 'project-docs')}" class="section"><div class="container">${sectionHeadHTML(block, root)}${inner}</div></section>`;
    }
    case 'cards':
      return cardsSectionHTML(block, block.items || fm.cards || [], root);
    case 'collection': {
      const pool = collections[block.source];
      if (!pool) throw new Error(`unknown collection "${block.source}" (declare it under collections: in _config.yml)`);
      let items = pool.items.filter((i) => !i.fm.draft);
      // Card links default to the item detail page when output is on.
      items = items.map((i) => ({
        ...i,
        fm: { url: i.permalink || undefined, ...i.fm },
      }));
      if (block.category) items = items.filter((i) => i.fm.category === block.category);
      items = sortedItems(items, block.sort);
      if (block.limit) items = items.slice(0, Number(block.limit));
      return cardsSectionHTML(block, items, root);
    }
    case 'markdown':
      return `<section class="section"><div class="container prose">${mdBlock(body)}</div></section>`;
    case 'html':
      return String(block.html ?? '');
    default:
      throw new Error(`unknown block type "${block.type}" — supported: spotlight, repo_grid, releases, table, discussions, news_list, docs_catalog, cards, collection, markdown, html`);
  }
}

function parseMarkdownFile(file, displayPath) {
  const text = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`${displayPath}: missing YAML front matter (--- fences)`);
  return { fm: yaml.load(match[1]) || {}, body: match[2].trim() };
}

function walkMarkdown(dir) {
  const abs = path.join(ROOT_DIR, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkMarkdown(rel));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(rel);
  }
  return out;
}

function slugifyName(name) {
  return name.replace(/\.md$/, '');
}

function derivePermalink(relFromSourceRoot) {
  const noExt = relFromSourceRoot.replace(/\.md$/, '');
  const parts = noExt.split('/').filter(Boolean);
  if (parts.length && parts[parts.length - 1] === 'index') parts.pop();
  return parts.length ? `/${parts.join('/')}/` : '/';
}

function permalinkToOut(permalink) {
  const clean = String(permalink).replace(/^\/+|\/+$/g, '');
  return clean ? path.join(clean, 'index.html') : 'index.html';
}

// ---- Discover pages -------------------------------------------------
const collectionConfigs = siteConfig.collections || {};
const collections = {};
const outputs = new Map(); // outRel -> {fm, body, permalink, sourceLabel}

function registerOutput(outRel, record) {
  if (outputs.has(outRel)) {
    throw new Error(`build-pages: duplicate output ${outRel} from ${record.sourceLabel} and ${outputs.get(outRel).sourceLabel}`);
  }
  outputs.set(outRel, record);
}

// Collections first (detail pages)
for (const [name, cfg] of Object.entries(collectionConfigs)) {
  const sourceDir = cfg.source || `_${name}`;
  const items = walkMarkdown(sourceDir).map((file) => {
    const { fm, body } = parseMarkdownFile(file, file);
    const slug = fm.slug || slugifyName(path.basename(file));
    const permalink = cfg.output
      ? String(cfg.permalink || `/${name}/:slug/`).replaceAll(':slug', slug).replaceAll(':collection', name)
      : null;
    return { fm, body, slug, permalink, file };
  });
  collections[name] = { cfg, items };
  if (cfg.output) {
    for (const item of items) {
      if (item.fm.draft) continue;
      registerOutput(permalinkToOut(item.permalink), {
        fm: {
          ...item.fm,
          layout: item.fm.layout || cfg.layout || 'default',
          book: item.fm.book || cfg.book || name,
          hero: item.fm.hero || {
            eyebrow: item.fm.category || cfg.label || name,
            title: item.fm.title,
            lead: item.fm.description,
            actions: cfg.index ? [{ label: `← All ${cfg.index_label || cfg.label || name}`, url: cfg.index }] : [],
          },
        },
        body: item.body,
        permalink: item.permalink,
        sourceLabel: item.file,
        isCollectionItem: true,
      });
    }
  }
}

// Normal pages
const pageFiles = walkMarkdown('_pages');
for (const file of pageFiles) {
  const { fm, body } = parseMarkdownFile(file, file);
  if (fm.draft) continue; // draft: true pages are excluded from output (and nav/sidebar)
  const rel = path.relative(path.join(ROOT_DIR, '_pages'), path.join(ROOT_DIR, file)).split(path.sep).join('/');
  const permalink = fm.permalink || derivePermalink(rel);
  registerOutput(permalinkToOut(permalink), { fm, body, permalink, sourceLabel: file });
}

// ---- Imported project docs sites (docs_sites mirror: true) --------
// Same-engine import: fetches each project repo's portal/_docs/**
// (+ landing) from GitHub and registers themed hub pages under
// /docs/<repo>/… in the docs layout with a per-repo
// sidebar spec. Best-effort: failures degrade to external catalog
// links and never fail the build.
{
  let resolvedDocsSites = (siteConfig.docs_sites || []).map((e) => ({ ...e, url: docsSiteExternalUrl(e) }));
  try {
    const { fetchHubRepoConfigs } = await import('./lib/hub-repo-config.mjs');
    const hubToken2 = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.PAT_TOKEN || '';
    const hubConfigs2 = await fetchHubRepoConfigs({ org: siteConfig.org?.login || '', token: hubToken2 });
    if (hubConfigs2.size) {
      // Present AND not excluded by its own hub.json: an excluded
      // repo is absent from the hub entirely (no mirror, no entry).
      hubPresentSlugs = new Set(
        [...hubConfigs2.entries()]
          .filter(([, entry]) => (entry?.config ?? entry)?.exclude !== true)
          .map(([s]) => s.toLowerCase())
      );
      resolvedDocsSites = resolvedDocsSites.filter(
        (e) => !e.repo || hubPresentSlugs.has(String(e.repo).split('/').pop().toLowerCase())
      );
    }
  } catch {
    // Config fetch unavailable: keep the unfiltered lists (dev/offline).
  }
  if (resolvedDocsSites.some((e) => e.mirror === true)) {
    let imported = { byRepo: new Map(), landingByRepo: new Map() };
    try {
      imported = await importProjectDocs(resolvedDocsSites, { org: siteConfig.org?.login || '' });
    } catch (err) {
      console.warn(`[import-docs] import failed (${err.message}) — catalog will link externally.`);
    }
    for (const [repo, landing] of imported.landingByRepo) mirroredLandingByRepo.set(repo, landing);

    const catalogRepos = siteConfig.catalog?.repos || {};
    for (const [repo, data] of imported.byRepo) {
      const entry = data.entry || {};
      const meta = catalogRepos[entry.repo] || catalogRepos[repo] || {};
      const bookTitle = entry.title || meta.display_name || repo;
      const landingUrl = mirroredLandingByRepo.get(repo) || `/docs/${repo}/`;
      const externalBase = docsSiteExternalUrl(entry).replace(/\/?$/, '/');
      const permalinkFor = (slug) => (slug ? `${landingUrl}${slug}/` : landingUrl);
      const docsNav = {
        title: bookTitle,
        index: landingUrl,
        items: [
          { slug: '', permalink: landingUrl, fm: { title: bookTitle, category: 'Documentation', weight: -1 } },
          ...data.articles.map((a) => ({
            slug: a.slug,
            permalink: permalinkFor(a.slug),
            fm: { title: a.title, category: a.category, weight: a.weight },
          })),
        ],
      };
      const heroFor = (title, lead, externalUrl) => ({
        eyebrow: `${bookTitle} • Documentation`,
        title,
        lead,
        actions: [
          { label: '← All Docs', url: '/docs/' },
          { label: 'View original site', url: externalUrl, style: 'primary' },
        ],
      });

      registerOutput(permalinkToOut(landingUrl), {
        fm: {
          title: bookTitle,
          description: data.landing.description || meta.fallback_description || '',
          layout: 'docs',
          modal: false,
          docs_nav: docsNav,
          hero: heroFor(bookTitle, data.landing.description || meta.fallback_description || '', externalBase),
        },
        body: data.landing.body,
        permalink: landingUrl,
        sourceLabel: `imported docs (${repo} landing <- ${data.landing.sourceUrl})`,
      });

      for (const a of data.articles) {
        const permalink = permalinkFor(a.slug);
        registerOutput(permalinkToOut(permalink), {
          fm: {
            title: a.title,
            description: a.description || `${a.title} — ${bookTitle} documentation.`,
            layout: 'docs',
            modal: false,
            docs_nav: docsNav,
            hero: heroFor(a.title, a.description || '', `${externalBase}${a.slug ? `${a.slug}/` : ''}`),
          },
          body: a.body,
          permalink,
          sourceLabel: `imported docs (${repo}/${a.slug} <- ${a.sourceUrl})`,
        });
      }
    }
  }
}

// ---- Navigation: _data/nav.yml + page front-matter entries ---------
function rebasedUrl(root, url) {
  return root + String(url).replace(/^\//, '');
}

function navLinkHTML(item, root, currentSegment) {
  const currentAttr =
    currentSegment && String(item.url).includes(`/${currentSegment}/`) ? ' aria-current="page"' : '';
  return `<a href="${escapeHtml(rebasedUrl(root, item.url))}"${currentAttr}>${escapeHtml(item.title)}</a>`;
}

const extraNav = loadYaml('_data/nav.yml', []);
const byUrl = new Map();
for (const item of Array.isArray(extraNav) ? extraNav : []) {
  if (item && typeof item.title === 'string' && typeof item.url === 'string') byUrl.set(item.url, item);
}
for (const rec of outputs.values()) {
  const fm = rec.fm;
  if (fm.nav_order != null || fm.nav === true) {
    const url = fm.nav_url || rec.permalink;
    byUrl.set(url, { title: fm.nav_label || fm.title, url, nav_order: Number(fm.nav_order) || 0 });
  }
}
const navItems = [...byUrl.values()].sort((a, b) => (Number(a.nav_order) || 0) - (Number(b.nav_order) || 0));
const effectiveNav = navItems.length ? navItems : DEFAULT_NAV;

/** Sidebar navigation for docs-layout pages: items grouped by
 *  category (first-appearance order), weight-sorted within groups,
 *  current page marked. Accepts either a collection name (the book
 *  is looked up under `collections:`) or a per-record nav spec
 *  object {title, index, items:[{fm:{title,category,weight},permalink,slug}]}
 *  — imported project docs sites use the spec form. */
function docsNavHTML(bookOrSpec, root, currentPermalink) {
  let title;
  let indexUrl;
  let rawItems;
  if (typeof bookOrSpec === 'string') {
    const col = collections[bookOrSpec];
    if (!col) {
      throw new Error(`unknown docs book "${bookOrSpec}" (declare it under collections: in _config.yml)`);
    }
    title = col.cfg.book_title || col.cfg.label || bookOrSpec;
    indexUrl = col.cfg.index || `/${bookOrSpec}/`;
    rawItems = col.items.filter((i) => !i.fm.draft && i.permalink);
  } else if (bookOrSpec && typeof bookOrSpec === 'object') {
    title = bookOrSpec.title || 'Documentation';
    indexUrl = bookOrSpec.index || '/';
    rawItems = (bookOrSpec.items || []).filter((i) => i.permalink);
  } else {
    throw new Error('docsNavHTML: expected a collection name or a nav spec object');
  }
  const items = sortedItems(rawItems, 'weight');
  const groups = new Map();
  for (const item of items) {
    const category = item.fm.category || 'Documentation';
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(item);
  }
  let html = `<nav class="docs-nav" aria-label="${escapeHtml(title)}">`;
  html += `<p class="docs-nav-title"><a href="${escapeHtml(rebasedUrl(root, indexUrl))}">${escapeHtml(title)}</a></p>`;
  for (const [category, groupItems] of groups) {
    html += `<h3 class="docs-nav-group">${escapeHtml(category)}</h3><ul class="docs-nav-list">`;
    for (const item of groupItems) {
      const current = item.permalink === currentPermalink;
      html += `<li><a class="docs-nav-link${current ? ' is-current' : ''}" href="${escapeHtml(rebasedUrl(root, item.permalink))}"${current ? ' aria-current="page"' : ''}>${escapeHtml(item.fm.title || item.slug)}</a></li>`;
    }
    html += `</ul>`;
  }
  return html + `</nav>`;
}

function headerTokens(root, currentSegment) {
  // Hub-hosted pages (Status, News) live on the hub site. Satellite
  // sites using this theme (e.g. per-project docs sites) set
  // `portal.hub_url` in _config.yml so those header links point at
  // the hub absolutely; on the hub itself (hub_url hostname == own
  // domain, or unset) they stay root-relative as before.
  const hubBase = (() => {
    const raw = siteConfig.portal?.hub_url;
    if (!raw || typeof raw !== 'string') return null;
    try {
      const u = new URL(raw.trim());
      if (siteConfig.portal?.domain && u.hostname === siteConfig.portal.domain) return null;
      return u.origin;
    } catch {
      return null;
    }
  })();
  // The top bar is shared across every site using this theme, so
  // each of its labels/links resolves per site from _config.yml:
  // explicit `header:` overrides win; otherwise values derive from
  // title/org/portal.hub_url/aux_links/discussions (all optional).
  const hdr = siteConfig.header || {};
  const brandLabel = hdr.brand_label || siteConfig.title || siteConfig.org?.display_name || 'HELIX Origin';
  const brandHref = hdr.brand_href ? resolveUrl(root, hdr.brand_href) : root || '#top';
  const statusHref = hdr.status_url ? resolveUrl(root, hdr.status_url) : hubBase ? `${hubBase}/status/` : `${root}status/`;
  const newsHref = hdr.news_url ? resolveUrl(root, hdr.news_url) : hubBase ? `${hubBase}/news/` : `${root}news/`;
  const githubOrgUrl = hdr.github_org_url
    ? resolveUrl(root, hdr.github_org_url)
    : siteConfig.aux_links?.['GitHub Org'] || 'https://github.com/HELIX-Origin-Dev';
  const discussionsUrl =
    hdr.discussions_url ||
    `https://github.com/${siteConfig.discussions?.repo || `${siteConfig.org?.login || 'HELIX-Origin-Dev'}/.github`}/discussions`;
  return {
    ROOT: escapeHtml(root),
    BRAND_HREF: escapeHtml(brandHref),
    BRAND_LABEL: escapeHtml(brandLabel),
    BRAND_ARIA: escapeHtml(`${brandLabel} Home`),
    NAV_MENU: effectiveNav.map((item) => navLinkHTML(item, root, currentSegment)).join('\n      '),
    STATUS_HREF: escapeHtml(statusHref),
    GITHUB_ORG_URL: escapeHtml(githubOrgUrl),
    GITHUB_ORG_LABEL: escapeHtml(hdr.github_org_label || 'GitHub Org'),
    DISCUSSIONS_URL: escapeHtml(discussionsUrl),
    NEWS_HREF: escapeHtml(newsHref),
    HEADER_CUSTOM: hookHTML('header_custom.html', root),
  };
}

function footerTokens(root) {
  return {
    ROOT: escapeHtml(root),
    HOME_HREF: escapeHtml(root || './'),
    ORG_LOGIN: escapeHtml(siteConfig.org?.login || 'HELIX-Origin-Dev'),
    DOMAIN: escapeHtml(siteConfig.portal?.domain || 'www.helix-origin.club'),
  };
}

/**
 * Theme overrides + hooks (just-the-docs model):
 *  - A file at custom/<relPath> SHADOWS the theme file at <relPath>
 *    (layouts, includes, sass modules) — your site's custom/ tree is
 *    never overwritten by theme updates (see THEME.md).
 *  - Optional hook includes (_includes/head_custom.html,
 *    header_custom.html, footer_custom.html, body_custom.html) are
 *    spliced into the layout/head/header/footer/body slots when
 *    present (custom/ version wins), and expand to nothing otherwise.
 *    A hook file whose content is empty or only HTML comments is
 *    treated as absent — it is only spliced when it contains real
 *    (non-commented) markup. Hooks may use {{ROOT}} and
 *    {{ASSET_VERSION}} tokens.
 */
function themeFilePath(relPath) {
  const custom = path.join(ROOT_DIR, 'custom', relPath);
  return fs.existsSync(custom) ? custom : path.join(ROOT_DIR, relPath);
}

function readThemeFile(relPath) {
  return fs.readFileSync(themeFilePath(relPath), 'utf8');
}

function hookHTML(name, root) {
  const rel = `_includes/${name}`;
  const resolved = themeFilePath(rel);
  if (!fs.existsSync(resolved)) return '';
  const raw = fs.readFileSync(resolved, 'utf8');
  // Empty or comment-only hooks count as absent: they only get
  // spliced when they contain real (non-commented-out) markup.
  if (!raw.replace(/<!--[\s\S]*?-->/g, '').trim()) return '';
  return applyTokens(raw, {
    ROOT: escapeHtml(root),
    ASSET_VERSION,
  }).trim();
}

const headerTpl = readThemeFile('_includes/header.html');
const footerTpl = readThemeFile('_includes/footer.html');
const modalTpl = readThemeFile('_includes/modal.html');
const layoutCache = {};

function renderPage(rec) {
  const { fm, body, permalink, sourceLabel } = rec;
  const segments = String(permalink).split('/').filter(Boolean);
  const root = segments.length ? '../'.repeat(segments.length) : '';
  const currentSegment = segments[0] || '';

  const layoutName = fm.layout || 'default';
  if (!layoutCache[layoutName]) {
    const layoutPath = themeFilePath(`_layouts/${layoutName}.html`);
    if (!fs.existsSync(layoutPath)) {
      throw new Error(
        `${sourceLabel}: layout "${layoutName}" not found (looked in custom/_layouts/ and _layouts/${layoutName}.html)`
      );
    }
    layoutCache[layoutName] = fs.readFileSync(layoutPath, 'utf8');
  }
  const layout = layoutCache[layoutName];
  const ctx = { root, fm, body, collections };

  let content = heroHTML(fm.hero, root);
  let blocks = fm.blocks || [];
  // Front-matter shelf shorthand (any layout): when no explicit
  // blocks are declared, synthesize the shelf from advanced front
  // matter alone — `featured:` (one wide card), `cards:` (grid),
  // and `catalog:` (true or {id,title,subtitle} -> docs_catalog
  // block). Explicit `blocks:` always win when present.
  if (!blocks.length) {
    if (fm.featured) {
      blocks.push({
        type: 'cards',
        id: 'featured',
        items: [{ ...fm.featured, wide: fm.featured.wide ?? true }],
      });
    }
    if (Array.isArray(fm.cards) && fm.cards.length) {
      blocks.push({ type: 'cards', id: 'entry-cards', items: fm.cards });
    }
    if (fm.catalog) {
      const cat = typeof fm.catalog === 'object' ? fm.catalog : {};
      blocks.push({
        type: 'docs_catalog',
        id: cat.id || 'project-docs',
        title: cat.title || fm.catalog_title || 'Project Documentation',
        subtitle: cat.subtitle || fm.catalog_subtitle || undefined,
      });
    }
  }
  let bodyPlaced = false;
  for (const block of blocks) {
    if (block.type === 'markdown') bodyPlaced = true;
    try {
      content += blockHTML(block, ctx);
    } catch (err) {
      throw new Error(`${sourceLabel}: block "${block.type}" — ${err.message}`);
    }
  }
  if (!bodyPlaced && body) {
    content += `<section class="section"><div class="container prose">${mdBlock(body)}</div></section>`;
  }
  content += '\n';

  const domain = siteConfig.portal?.domain || 'www.helix-origin.club';
  const tokens = {
    TITLE: escapeHtml(fm.title || siteConfig.title || 'HELIX Origin'),
    DESCRIPTION: escapeHtml(fm.description || siteConfig.description || ''),
    CANONICAL_URL: `https://${domain}${permalink}`,
    ROOT: escapeHtml(root),
    ASSET_VERSION,
    HEADER: applyTokens(headerTpl, headerTokens(root, currentSegment)),
    CONTENT: content,
    MODAL: fm.modal === true ? modalTpl.trim() : '',
    FOOTER: applyTokens(footerTpl, footerTokens(root)),
    DOCS_NAV: fm.docs_nav ? docsNavHTML(fm.docs_nav, root, permalink) : fm.book ? docsNavHTML(fm.book, root, permalink) : '',
    HEAD_CUSTOM: hookHTML('head_custom.html', root),
    FOOTER_CUSTOM: hookHTML('footer_custom.html', root),
    BODY_CUSTOM: hookHTML('body_custom.html', root),
  };

  // Apply tokens to the layout scaffold ONLY, then splice in the
  // rendered content: authored Markdown may legitimately contain
  // {{TOKEN}}-shaped text (docs about the token system, code samples),
  // which must pass through literally instead of being substituted
  // or rejected as unresolved.
  const CONTENT_SENTINEL = '\u0000__CONTENT__\u0000';
  const scaffold = applyTokens(layout.replace('{{CONTENT}}', CONTENT_SENTINEL), tokens);
  const leftover = scaffold.match(/\{\{(\w+)\}\}/g);
  if (leftover) {
    throw new Error(`${sourceLabel}: unresolved layout tokens ${[...new Set(leftover)].join(', ')}`);
  }
  if (!scaffold.includes(CONTENT_SENTINEL)) {
    throw new Error(`${sourceLabel}: layout ${layoutName}.html has no {{CONTENT}} placeholder`);
  }
  const html = scaffold.split(CONTENT_SENTINEL).join(content);

  // Regression guard: token substitution must never duplicate
  // document structure. Match real tags only (<header followed by
  // whitespace or '>'), so prose/hooks mentioning e.g.
  // "header_custom" don't false-positive.
  for (const tag of ['header', 'main', 'footer']) {
    const occurrences = (html.match(new RegExp(`<${tag}(?:\\s|>)`, 'g')) || []).length;
    if (occurrences !== 1) {
      throw new Error(`${sourceLabel}: expected exactly 1 "<${tag}" in assembled output, found ${occurrences}`);
    }
  }
  return html;
}

for (const [outRel, rec] of outputs) {
  const html = renderPage(rec);
  const outPath = path.join(OUT_DIR, outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  console.log(`built ${outRel} (from ${rec.sourceLabel})`);
}

// Stylesheet bundle (just-the-docs-style): _sass/obsidian.scss is
// the entry; its @import order is cascade order. Modules resolve
// through custom/_sass/ first (shadow overrides), then _sass/.
// custom/_sass/custom.scss (additive layer) is appended LAST.
// Vendor sheets (_sass/vendor/*, e.g. giscus themes loaded by URL)
// and any remaining custom-only modules are copied individually.
{
  const cssOutDir = path.join(OUT_DIR, 'assets/css');
  fs.mkdirSync(cssOutDir, { recursive: true });

  const entrySrc = readThemeFile('_sass/obsidian.scss');
  const imports = [...entrySrc.matchAll(/^\s*@import\s+["']([^"']+)["'];/gm)].map((m) => m[1]);
  if (!imports.length) throw new Error('build-pages: _sass/obsidian.scss declares no @imports');

  const used = new Set();
  const resolveModule = (imp) => {
    const dir = path.dirname(imp);
    const base = path.basename(imp).replace(/^_/, '');
    for (const root of ['custom/_sass', '_sass']) {
      for (const name of [`_${base}.scss`, `_${base}.css`, `${base}.scss`, `${base}.css`]) {
        const rel = dir === '.' ? `${root}/${name}` : `${root}/${dir}/${name}`;
        const full = path.join(ROOT_DIR, rel);
        if (fs.existsSync(full)) return { rel, full };
      }
    }
    throw new Error(`build-pages: @import "${imp}" in obsidian.scss did not resolve (looked in custom/_sass/ and _sass/)`);
  };

  let bundle = '';
  for (const imp of imports) {
    const { rel, full } = resolveModule(imp);
    used.add(path.normalize(full));
    bundle += `\n/* ===== ${rel} ===== */\n${fs.readFileSync(full, 'utf8')}\n`;
    console.log(`bundle ${imp} <- ${rel}`);
  }

  const customLayer = ['custom/_sass/custom.scss', 'custom/_sass/custom.css']
    .map((p) => path.join(ROOT_DIR, p))
    .find((p) => fs.existsSync(p));
  if (customLayer) {
    used.add(path.normalize(customLayer));
    const customSrc = fs.readFileSync(customLayer, 'utf8');
    // Comment-only custom layers count as absent (same rule as the
    // *_custom.html hooks): skip appending placeholder comments.
    const stripped = customSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    if (stripped.trim()) {
      bundle += `\n/* ===== custom/_sass/custom (additive layer, last) ===== */\n${customSrc}\n`;
      console.log('bundle custom/_sass/custom (additive layer, last)');
    } else {
      console.log('skip custom/_sass/custom (comment-only)');
    }
  }
  fs.writeFileSync(path.join(cssOutDir, 'obsidian.css'), bundle, 'utf8');
  console.log('wrote assets/css/obsidian.css');

  const vendorDir = path.join(ROOT_DIR, '_sass/vendor');
  if (fs.existsSync(vendorDir)) {
    for (const file of fs.readdirSync(vendorDir).filter((f) => /\.(scss|css)$/.test(f))) {
      // giscus-* bases are consumed by the token-generated themes below.
      if (file.startsWith('giscus-')) continue;
      const src = path.join(vendorDir, file);
      used.add(path.normalize(src));
      const outName = file.replace(/\.(scss|css)$/, '.css');
      fs.copyFileSync(src, path.join(cssOutDir, outName));
      console.log(`copied _sass/vendor/${file} -> assets/css/${outName}`);
    }
  }

  // Giscus themes are GENERATED from the site tokens: the vendored
  // Primer base (_sass/vendor/giscus-*.css) plus the override
  // template (_sass/giscus/overrides.template.css) with %%TOKEN%%
  // placeholders substituted from _sass/color-schemes/_dark.scss /
  // _light.scss — the same source of truth as obsidian.css, so
  // editing tokens re-themes the comment box automatically. (The
  // widget iframe cannot read the parent bundle, so a separate
  // generated stylesheet per colour scheme is unavoidable; the
  // values themselves are no longer a separate hand-maintained copy.)
  {
    const parseTokens = (file) => {
      const map = {};
      for (const m of fs.readFileSync(path.join(ROOT_DIR, '_sass', file), 'utf8').matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
        map[m[1]] = m[2].trim();
      }
      return map;
    };
    const templatePath = path.join(ROOT_DIR, '_sass/giscus/overrides.template.css');
    if (fs.existsSync(templatePath)) {
      const template = fs.readFileSync(templatePath, 'utf8');
      const themes = [
        { out: 'giscus-dark_dimmed.css', base: 'giscus-dark_dimmed.css', tokens: 'color-schemes/_dark.scss', accentActive: '#e11d48' },
        { out: 'giscus-light.css', base: 'giscus-light.css', tokens: 'color-schemes/_light.scss', accentActive: '#9f1239' },
      ];
      for (const theme of themes) {
        const baseSrc = path.join(vendorDir, theme.base);
        if (!fs.existsSync(baseSrc)) continue;
        used.add(path.normalize(baseSrc));
        const t = parseTokens(theme.tokens);
        const values = {
          BG_SURFACE: t['bg-surface'],
          BG_ELEVATED: t['bg-elevated'],
          BG_INPUT: t['bg-input'],
          TEXT_PRIMARY: t['text-primary'],
          TEXT_SECONDARY: t['text-secondary'],
          TEXT_MUTED: t['text-muted'],
          BORDER_SUBTLE: t['border-subtle'],
          BORDER_STRONG: t['border-strong'],
          ACCENT: t['accent'],
          ACCENT_HOVER: t['accent-hover'],
          ACCENT_SOLID: t['accent-solid'],
          ACCENT_SOLID_HOVER: t['accent-solid-hover'],
          ACCENT_ACTIVE: theme.accentActive,
          ACCENT_BORDER: t['accent-border'],
          ACCENT_ALT: t['accent-alt'],
        };
        const overrides = template.replace(/%%(\w+)%%/g, (match, key) => values[key] ?? match);
        if (overrides.includes('%%')) {
          throw new Error(`build-pages: unresolved %%TOKEN%% in _sass/giscus/overrides.template.css for ${theme.out}`);
        }
        const baseCss = fs.readFileSync(baseSrc, 'utf8').replace(/\n*$/, '\n');
        fs.writeFileSync(path.join(cssOutDir, theme.out), `${baseCss}\n${overrides}`, 'utf8');
        console.log(`generated assets/css/${theme.out} (vendor base + color-scheme token overrides)`);
      }
    }
  }

  const customSassDir = path.join(ROOT_DIR, 'custom/_sass');
  if (fs.existsSync(customSassDir)) {
    for (const file of fs.readdirSync(customSassDir).filter((f) => /\.(scss|css)$/.test(f))) {
      const src = path.join(customSassDir, file);
      if (used.has(path.normalize(src))) continue;
      const outName = file.replace(/\.(scss|css)$/, '.css');
      fs.copyFileSync(src, path.join(cssOutDir, outName));
      console.log(`copied custom/_sass/${file} -> assets/css/${outName} (custom module)`);
    }
  }
}

// Self-contained build: copy deploy-time statics the Pages workflow
// used to cp in separately (only when run from the site root, which
// ROOT_DIR always is). Local builds are then deployable as-is;
// `data/` is generated by scripts/update-status.mjs /
// generate-guestbook.mjs before the build in CI.
for (const file of ['CNAME', '_config.yml']) {
  const src = path.join(ROOT_DIR, file);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT_DIR, file));
}
// Optional vendor inclusion: the Mermaid runtime (2.7MB, most of
// every site's artifact) ships only when configured/needed.
// `features.mermaid` in _config.yml wins when set; otherwise it is
// auto-detected from ```mermaid fences in the built sources.
const mermaidExplicit =
  typeof siteConfig.features?.mermaid === 'boolean' ? siteConfig.features.mermaid : null;
const mermaidUsed = [...outputs.values()].some(
  (rec) =>
    /```\s*mermaid/.test(rec.body || '') ||
    /language-mermaid|class="[^"]*\bmermaid\b/.test(JSON.stringify(rec.fm || {}))
);
const includeMermaid = mermaidExplicit ?? mermaidUsed;
if (mermaidExplicit === false && mermaidUsed) {
  console.warn(
    '[build-pages] WARN: features.mermaid=false but mermaid diagrams exist — they will render as code only.'
  );
}
console.log(
  includeMermaid
    ? 'include mermaid vendor (configured/used)'
    : 'exclude mermaid vendor (not configured/used)'
);
for (const dir of ['assets', 'data']) {
  const src = path.join(ROOT_DIR, dir);
  if (!fs.existsSync(src)) continue;
  fs.cpSync(src, path.join(OUT_DIR, dir), {
    recursive: true,
    filter: (from) =>
      !(
        dir === 'assets' &&
        !includeMermaid &&
        from.endsWith(path.join('assets', 'js', 'vendor', 'mermaid.min.js'))
      ),
  });
}

// Build-time site config: extract the runtime-relevant _config.yml
// values into a generated module the browser imports (replacing the
// old runtime fetch + YAML parse of _config.yml on every load).
{
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  // Per-repo .github/hub.json overlay: display config + exclusion come
  // from each repo itself; card images are materialized (converted)
  // from the repo-local sources it names. Best-effort — any failure
  // falls back to the _config.yml catalog.
  try {
    const { fetchHubRepoConfigs, mergeHubConfigsIntoCatalog, materializeCardImages } =
      await import('./lib/hub-repo-config.mjs');
    const hubToken = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.PAT_TOKEN || '';
    const hubOrg = siteConfig.org?.login || '';
    const hubConfigs = await fetchHubRepoConfigs({ org: hubOrg, token: hubToken });
    if (hubConfigs.size) {
      siteConfig.catalog ??= {};
      mergeHubConfigsIntoCatalog(siteConfig.catalog, hubConfigs);
      const appliedImages = await materializeCardImages({
        org: hubOrg,
        configs: hubConfigs,
        outReposDir: path.join(OUT_DIR, 'assets', 'img', 'repos'),
        token: hubToken,
      });
      const metaToCfg = {
        icon: 'icon',
        iconLight: 'icon_light',
        previewImage: 'preview_image',
        previewImageLight: 'preview_image_light',
      };
      for (const [slug, imgs] of appliedImages) {
        const entry = ((siteConfig.catalog.repos ??= {})[slug] ??= {});
        for (const [metaKey, cfgKey] of Object.entries(metaToCfg)) {
          if (imgs[metaKey]) entry[cfgKey] = imgs[metaKey];
        }
      }
    }
  } catch (err) {
    console.warn(`hub config overlay skipped (${err.message})`);
  }
  const overrides = {
    org: {
      login: str(siteConfig.org?.login),
      display_name: str(siteConfig.org?.display_name),
    },
    portal: {
      domain: str(siteConfig.portal?.domain),
      health_worker_url: str(siteConfig.portal?.health_worker_url),
      health_dashboard_url: str(siteConfig.portal?.health_dashboard_url),
      wildcard_docs_base: str(siteConfig.portal?.wildcard_docs_base),
    },
    features: siteConfig.features && typeof siteConfig.features === 'object' ? siteConfig.features : {},
    discussions: siteConfig.discussions && typeof siteConfig.discussions === 'object' ? siteConfig.discussions : {},
    announcements: siteConfig.announcements && typeof siteConfig.announcements === 'object' ? siteConfig.announcements : {},
    site: siteConfig.site && typeof siteConfig.site === 'object' ? siteConfig.site : {},
    catalog: siteConfig.catalog && typeof siteConfig.catalog === 'object' ? siteConfig.catalog : {},
  };
  const generatedPath = path.join(OUT_DIR, 'assets/js/site-config.generated.js');
  fs.mkdirSync(path.dirname(generatedPath), { recursive: true });
  fs.writeFileSync(
    generatedPath,
    `// GENERATED by scripts/build-pages.mjs from _config.yml — do not edit.\nexport const SITE_CONFIG_OVERRIDES = ${JSON.stringify(overrides)};\n`,
    'utf8'
  );
  console.log('generated assets/js/site-config.generated.js');

}

// Cache-bust the whole JS module graph in the output: append ?v= to
// relative .js/.mjs import specifiers in the copied assets (the
// layout already versions the entry script; submodules were bare).
function versionJsImports(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      versionJsImports(full);
    } else if (entry.isFile() && /\.m?js$/.test(entry.name)) {
      const src = fs.readFileSync(full, 'utf8');
      const rewritten = src.replace(
        /(\bfrom\s*|import\s*\(\s*|import\s+)(['"])(\.[^'"]*?\.m?js)\2/g,
        (match, pre, quote, url) => (url.includes('?') ? match : `${pre}${quote}${url}?v=${ASSET_VERSION}${quote}`)
      );
      if (rewritten !== src) fs.writeFileSync(full, rewritten, 'utf8');
    }
  }
}
versionJsImports(path.join(OUT_DIR, 'assets/js'));

console.log('build-pages complete');
