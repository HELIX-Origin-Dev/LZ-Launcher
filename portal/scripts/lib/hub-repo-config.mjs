// Per-repo hub catalog config (`.github/hub.json`).
//
// Each repo may ship a hub.json in its .github folder describing how it
// appears in the org catalog: exclusion from the hub, display name,
// category, description, docs links, platforms/topics, and the SOURCE
// images for its card icon/previews. The hub still generates the
// converted card images (256x256 icons, 1280x640 previews, WebP) from
// those sources at build time; values starting with '/' are treated as
// already-hubbed asset paths (the _config.yml catalog entries remain
// as fallback when a repo has no hub.json yet).
//
// Precedence: hub.json is authoritative — its fields win over the
// _config.yml catalog fallback, and an explicit `exclude` in
// hub.json wins both ways (true excludes, false includes) regardless
// of the hub-side list. No hub-side file overrides hub.json. Every
// failure (offline, rate-limited, bad JSON) degrades to "no hub
// config" (the _config.yml fallback) — the hub build never fails
// because of this.

import fs from 'node:fs';
import path from 'node:path';

const TIMEOUT_MS = 15000;
const HUB_IMAGE_FIELDS = [
  { cfgKey: 'icon', metaKey: 'icon', out: (slug) => `${slug}.webp`, w: 256, h: 256 },
  { cfgKey: 'icon_light', metaKey: 'iconLight', out: (slug) => `${slug}-light.webp`, w: 256, h: 256 },
  { cfgKey: 'preview_image', metaKey: 'previewImage', out: (slug) => `${slug}-preview.webp`, w: 1280, h: 640 },
  { cfgKey: 'preview_image_light', metaKey: 'previewImageLight', out: (slug) => `${slug}-preview-light.webp`, w: 1280, h: 640 },
];

// snake_case hub.json keys -> camelCase repoMeta keys (mirrors
// portal-config.mjs). Image fields handled separately (materialized).
const META_FIELDS = [
  ['display_name', 'displayName'],
  ['fallback_description', 'fallbackDescription'],
  ['docs_title', 'docsTitle'],
  ['docs_url', 'docsUrl'],
  ['category', 'category'],
  ['abbreviation', 'abbreviation'],
];

function authHeaders(token, accept) {
  return {
    'User-Agent': 'helix-portal-hub-config/1.0',
    ...(accept ? { Accept: accept } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: authHeaders(token, 'application/vnd.github+json'),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchRaw(url, token) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: authHeaders(token, 'application/vnd.github.raw'),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Fetch `.github/hub.json` for every public repo in the org.
 * Returns Map<repoName, { config, defaultBranch }>. Missing/invalid
 * files are skipped (logged via warn).
 */
export async function fetchHubRepoConfigs({ org, token = '', log = console.log, warn = console.warn } = {}) {
  const configs = new Map();
  if (!org) return configs;

  const repos = [];
  try {
    for (let page = 1; ; page++) {
      const batch = await fetchJson(
        `https://api.github.com/orgs/${encodeURIComponent(org)}/repos?type=public&per_page=100&page=${page}`,
        token
      );
      repos.push(...(batch || []));
      if (!batch || batch.length < 100) break;
    }
  } catch (err) {
    warn(`hub config: org repo list unavailable (${err.message}) — falling back to _config.yml catalog`);
    return configs;
  }

  for (const repo of repos) {
    const url = `https://api.github.com/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/contents/.github/hub.json`;
    try {
      const buf = await fetchRaw(url, token);
      const parsed = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object') {
        configs.set(repo.name, { config: parsed, defaultBranch: repo.default_branch || 'main' });
      }
    } catch (err) {
      if (!/\b404\b/.test(err.message)) {
        warn(`hub config: ${repo.name} hub.json unreadable (${err.message}) — ignoring`);
      }
    }
  }
  if (configs.size) log(`hub config: loaded .github/hub.json from ${configs.size} repo(s)`);
  return configs;
}

/**
 * Overlay hub.json configs onto a PORTAL_CONFIG-shaped object
 * ({ excludedRepos, repoMeta }). hub.json wins per field; an explicit
 * `exclude` wins both ways (true adds, false removes) case-insensitively.
 */
export function applyHubConfigs(portalConfig, configs) {
  if (!portalConfig || !configs?.size) return portalConfig;
  portalConfig.repoMeta ??= {};
  const excluded = new Set((portalConfig.excludedRepos ?? []).map((r) => String(r).toLowerCase()));
  for (const [slug, entry] of configs) {
    const cfg = entry?.config ?? entry;
    if (!cfg || typeof cfg !== 'object') continue;
    if (cfg.exclude === true) excluded.add(slug.toLowerCase());
    else if (cfg.exclude === false) excluded.delete(slug.toLowerCase());
    const meta = { ...(portalConfig.repoMeta[slug] ?? {}) };
    for (const [from, to] of META_FIELDS) {
      if (typeof cfg[from] === 'string' && cfg[from].trim()) meta[to] = cfg[from];
    }
    if (typeof cfg.featured === 'boolean') meta.featured = cfg.featured;
    if (Array.isArray(cfg.platforms)) meta.platforms = cfg.platforms.map(String);
    if (Array.isArray(cfg.topics)) meta.topics = cfg.topics.map(String);
    for (const { cfgKey, metaKey } of HUB_IMAGE_FIELDS) {
      const v = cfg[cfgKey];
      if (typeof v !== 'string' || !v.trim()) continue;
      if (v.startsWith('/')) {
        meta[metaKey] = v;
        delete meta[`${metaKey}Source`];
      } else {
        meta[`${metaKey}Source`] = v;
      }
    }
    portalConfig.repoMeta[slug] = meta;
  }
  portalConfig.excludedRepos = [...excluded];
  return portalConfig;
}

/**
 * Merge hub configs into a siteConfig.catalog object (snake_case, as in
 * _config.yml) so build-pages' existing serialization carries them.
 * Image source fields are materialized separately; hub-asset paths are
 * copied through. Returns the set of excluded slugs (lowercase).
 */
export function mergeHubConfigsIntoCatalog(catalog, configs) {
  const excluded = new Set();
  if (!catalog || !configs?.size) return excluded;
  catalog.repos ??= {};
  catalog.excluded_repos ??= [];
  const excludedLower = new Set(catalog.excluded_repos.map((r) => String(r).toLowerCase()));
  for (const [slug, entry] of configs) {
    const cfg = entry?.config ?? entry;
    if (!cfg || typeof cfg !== 'object') continue;
    if (cfg.exclude === true) excludedLower.add(slug.toLowerCase());
    else if (cfg.exclude === false) excludedLower.delete(slug.toLowerCase());
    const merged = { ...(catalog.repos[slug] ?? {}) };
    for (const [from] of META_FIELDS) {
      if (typeof cfg[from] === 'string' && cfg[from].trim()) merged[from] = cfg[from];
    }
    if (typeof cfg.featured === 'boolean') merged.featured = cfg.featured;
    if (Array.isArray(cfg.platforms)) merged.platforms = cfg.platforms.map(String);
    if (Array.isArray(cfg.topics)) merged.topics = cfg.topics.map(String);
    for (const { cfgKey } of HUB_IMAGE_FIELDS) {
      const v = cfg[cfgKey];
      if (typeof v === 'string' && v.startsWith('/')) merged[cfgKey] = v;
    }
    catalog.repos[slug] = merged;
  }
  catalog.excluded_repos = [...excludedLower];
  for (const slug of excludedLower) excluded.add(slug);
  return excluded;
}

/**
 * Download per-repo source images referenced by hub.json and convert
 * them into hub card assets under outReposDir. Returns Map<slug,
 * { icon?, iconLight?, previewImage?, previewImageLight? }> of hub
 * asset paths (also applied onto each catalog entry by the caller).
 * Uses sharp when available; falls back to copying the source bytes
 * as PNG. Never throws.
 */
export async function materializeCardImages({
  org,
  configs,
  outReposDir,
  token = '',
  log = console.log,
  warn = console.warn,
} = {}) {
  const results = new Map();
  if (!configs?.size || !outReposDir) return results;

  let sharp = null;
  try {
    sharp = (await import('sharp')).default;
  } catch {
    warn('hub config: sharp not installed — card images copied as-is (PNG); install sharp for WebP conversion');
  }

  for (const [slug, entry] of configs) {
    const cfg = entry?.config ?? entry;
    const branch = entry?.defaultBranch || 'main';
    if (!cfg || typeof cfg !== 'object') continue;
    const applied = {};
    for (const field of HUB_IMAGE_FIELDS) {
      const src = cfg[field.cfgKey];
      if (typeof src !== 'string' || !src.trim() || src.startsWith('/')) continue;
      const rel = src.replace(/^\.\//, '');
      const url = `https://api.github.com/repos/${encodeURIComponent(org)}/${encodeURIComponent(slug)}/contents/${rel.split('/').map(encodeURIComponent).join('/')}`;
      try {
        const bytes = await fetchRawWithRef(url, branch, token);
        const outName = field.out(slug);
        const outPath = path.join(outReposDir, outName);
        fs.mkdirSync(outReposDir, { recursive: true });
        if (sharp) {
          await sharp(bytes).resize(field.w, field.h, { fit: 'cover' }).webp({ quality: 80 }).toFile(outPath);
          applied[field.metaKey] = `/assets/img/repos/${outName}`;
        } else {
          const pngName = outName.replace(/\.webp$/, '.png');
          fs.writeFileSync(path.join(outReposDir, pngName), bytes);
          applied[field.metaKey] = `/assets/img/repos/${pngName}`;
        }
        log(`hub config: card image ${slug} ${field.cfgKey} -> ${applied[field.metaKey]}`);
      } catch (err) {
        warn(`hub config: card image ${slug} ${field.cfgKey} (${rel}) unavailable (${err.message}) — keeping fallback`);
      }
    }
    if (Object.keys(applied).length) results.set(slug, applied);
  }
  return results;
}

async function fetchRawWithRef(url, ref, token) {
  const sep = url.includes('?') ? '&' : '?';
  return fetchRaw(`${url}${sep}ref=${encodeURIComponent(ref)}`, token);
}

