// Project docs-site import (build time, best-effort).
//
// For each _config.yml `docs_sites` entry with `mirror: true`, fetch
// the project repo's Obsidian docs content from GitHub
// (portal/_pages/index.md landing + portal/_docs/**/*.md collection
// items, discovered via the git trees API and fetched raw). The
// source sites run this same theme/engine, so their front matter
// (title/description/slug/category/weight) carries over directly;
// internal .md links are rewritten to hub permalinks under
// /docs/<repo>/… and assets to raw URLs. The builder
// registers the pages in the docs layout with a per-repo sidebar.
//
// The project sites remain canonical (their own domains/hosting);
// the hub carries a themed copy for readers arriving via the hub.
// Any failure (offline, rate-limited, missing folder) degrades to
// "no import" — the catalog card then links externally. The build
// never fails because of importing.

import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('../../assets/js/vendor/js-yaml.min.js');

const TIMEOUT_MS = 15000;

function authHeaders(token) {
  return {
    'User-Agent': 'helix-portal-import/1.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchText(url, token) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: authHeaders(token),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { ...authHeaders(token), Accept: 'application/vnd.github+json' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

function parseFrontMatter(md) {
  // Source repos may commit CRLF (Windows-authored files); normalize
  // before matching, exactly like the builder does for local files.
  const text = String(md).replace(/\r\n/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { fm: {}, body: text };
  let fm = {};
  try {
    fm = yaml.load(m[1]) || {};
  } catch {
    fm = {};
  }
  return { fm, body: m[2] };
}

function slugForDocsRel(rel) {
  const noext = rel.replace(/\.md$/i, '');
  const base = path.posix.basename(noext);
  if (/^(index|readme)$/i.test(base)) {
    const dir = path.posix.dirname(noext);
    return dir === '.' ? '' : dir;
  }
  return noext;
}

export async function importProjectDocs(entries, { org = '', log = console.log, warn = console.warn } = {}) {
  const byRepo = new Map(); // repo -> {landing, articles[]}
  const landingByRepo = new Map();
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.PAT_TOKEN || '';

  for (const entry of entries || []) {
    if (!entry || entry.mirror !== true || !entry.repo) continue;
    const [ownerPart, namePart] = String(entry.repo).includes('/')
      ? String(entry.repo).split('/')
      : [org, String(entry.repo)];
    const owner = ownerPart;
    const repoShort = namePart;
    if (!owner || !repoShort) continue;

    try {
      const branch =
        entry.source_branch ||
        (await fetchJson(`https://api.github.com/repos/${owner}/${repoShort}`, token)).default_branch ||
        'main';
      const tree = await fetchJson(
        `https://api.github.com/repos/${owner}/${repoShort}/git/trees/${branch}?recursive=1`,
        token
      );
      const paths = (tree.tree || []).filter((t) => t.type === 'blob').map((t) => t.path);
      const pathSet = new Set(paths);
      const docFiles = paths
        .filter((p) => p.startsWith('portal/_docs/') && /\.md$/i.test(p))
        .sort();
      if (!docFiles.length) {
        warn(`[import-docs] ${repoShort}: no portal/_docs/** found on ${branch} — catalog will link externally.`);
        continue;
      }
      const rawBase = `https://raw.githubusercontent.com/${owner}/${repoShort}/${branch}`;
      const blobBase = `https://github.com/${owner}/${repoShort}/blob/${branch}`;

      const rewrite = (md, currentPortalRel) => {
        const curDir = path.posix.dirname(currentPortalRel);
        const sub = (whole, prefix, target, suffix) => {
          if (!target || target.startsWith('#')) return whole;
          if (/^(https?:)?\/\//i.test(target) || /^(mailto:|tel:|data:)/i.test(target)) return whole;
          const [pathPart, ...anchorParts] = target.split('#');
          const anchor = anchorParts.length ? `#${anchorParts.join('#')}` : '';
          if (!pathPart) return whole;
          if (pathPart.startsWith('/')) {
            // Site-absolute asset on the source site -> raw URL if it exists there.
            const rel = `portal${pathPart}`;
            return pathSet.has(rel) ? `${prefix}${rawBase}/${rel}${anchor}${suffix}` : whole;
          }
          const resolved = path.posix.normalize(path.posix.join(curDir, decodeURIComponent(pathPart)));
          if (/\.md$/i.test(resolved)) {
            if (resolved.startsWith('portal/_docs/')) {
              const slug = slugForDocsRel(resolved.slice('portal/_docs/'.length));
              return `${prefix}/docs/${repoShort}/${slug ? `${slug}/` : ''}${anchor}${suffix}`;
            }
            if (resolved === 'portal/_pages/index.md') {
              return `${prefix}/docs/${repoShort}/${anchor}${suffix}`;
            }
            return `${prefix}${blobBase}/${resolved}${anchor}${suffix}`;
          }
          return pathSet.has(resolved)
            ? `${prefix}${rawBase}/${resolved}${anchor}${suffix}`
            : whole;
        };
        let out = md.replace(/(!?\[[^\]]*\]\()([^)\s]+)(\))/g, sub);
        // Raw HTML images/links with quoted src/href
        out = out.replace(/\b(src|href)(\s*=\s*)(["'])([^"']*)\3/gi, (whole, attr, eq, quote, url) => {
          if (!url || url.startsWith('#') || /^(https?:)?\/\//i.test(url) || /^(mailto:|tel:|data:)/i.test(url)) return whole;
          const [pathPart, ...anchorParts] = url.split('#');
          const anchor = anchorParts.length ? `#${anchorParts.join('#')}` : '';
          if (pathPart.startsWith('/')) {
            const rel = `portal${pathPart}`;
            return pathSet.has(rel) ? `${attr}${eq}${quote}${rawBase}/${rel}${anchor}${quote}` : whole;
          }
          const resolved = path.posix.normalize(path.posix.join(curDir, decodeURIComponent(pathPart)));
          if (pathSet.has(resolved)) return `${attr}${eq}${quote}${rawBase}/${resolved}${anchor}${quote}`;
          return whole;
        });
        return out;
      };

      const stripFirstH1 = (md) => md.replace(/^#\s+.*\n/m, '').trim();

      // Landing from portal/_pages/index.md (optional)
      let landing = null;
      if (pathSet.has('portal/_pages/index.md')) {
        const raw = await fetchText(`${rawBase}/portal/_pages/index.md`, token);
        const { fm, body } = parseFrontMatter(raw);
        landing = {
          title: fm.title || repoShort,
          description: fm.description || '',
          body: rewrite(stripFirstH1(body), 'portal/_pages/index.md'),
          sourceUrl: `${blobBase}/portal/_pages/index.md`,
        };
      }

      const articles = [];
      for (const rel of docFiles) {
        const raw = await fetchText(`${rawBase}/${rel}`, token);
        const { fm, body } = parseFrontMatter(raw);
        if (fm.draft) continue;
        const docsRel = rel.slice('portal/_docs/'.length);
        const slug = fm.slug || slugForDocsRel(docsRel);
        articles.push({
          slug,
          title: fm.title || slugForDocsRel(docsRel) || repoShort,
          description: fm.description || '',
          category: fm.category || 'Documentation',
          weight: Number.isFinite(Number(fm.weight)) ? Number(fm.weight) : 0,
          body: rewrite(stripFirstH1(body), rel),
          sourceUrl: `${blobBase}/${rel}`,
        });
      }
      articles.sort((a, b) => a.weight - b.weight || a.title.localeCompare(b.title));

      if (!articles.length && !landing) continue;
      if (!landing) {
        landing = {
          title: repoShort,
          description: '',
          body: articles.map((a) => `- [${a.title}](/docs/${repoShort}/${a.slug ? `${a.slug}/` : ''})`).join('\n'),
          sourceUrl: `${blobBase}/portal/_docs`,
        };
      }
      byRepo.set(repoShort, { entry, landing, articles });
      landingByRepo.set(repoShort, `/docs/${repoShort}/`);
      log(`[import-docs] ${repoShort}: imported ${articles.length} article(s) + landing from ${owner}/${repoShort}@${branch}`);
    } catch (err) {
      warn(`[import-docs] ${repoShort}: import failed (${err.message}) — catalog will link externally.`);
    }
  }

  return { byRepo, landingByRepo };
}
