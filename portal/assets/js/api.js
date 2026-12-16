import { PORTAL_CONFIG } from './site-config.js';

const CACHE_KEY = 'helix_portal_live_cache_v2'; // v2: pre-fix caches may hold rate-limit-wiped nulls
const API_BASE = 'https://api.github.com';

// Read exclusions dynamically: _config.yml may replace the list
// after module load (build-time generated site config).
function isExcludedRepo(name) {
  const list = PORTAL_CONFIG.excludedRepos || [];
  return list.some((r) => String(r).toLowerCase() === String(name || '').toLowerCase());
}

async function fetchJson(url, signal) {
  const res = await fetch(url, {
    signal,
    headers: {
      Accept: 'application/vnd.github+json',
    },
  });

  const rateLimit = {
    limit: Number(res.headers.get('x-ratelimit-limit') || 0),
    remaining: Number(res.headers.get('x-ratelimit-remaining') || 0),
    reset: Number(res.headers.get('x-ratelimit-reset') || 0),
  };

  if (!res.ok) {
    const err = new Error(`GitHub API HTTP ${res.status} for ${url}`);
    err.status = res.status;
    err.rateLimit = rateLimit;
    throw err;
  }

  return { data: await res.json(), rateLimit };
}

/**
 * Fetches live domain edge status from the helix-health Cloudflare Worker.
 * Note: The Worker intentionally returns HTTP 503 with valid JSON when degraded.
 */
let domainHealthCache = null; // { at, data } — 60s in-memory memo

export async function fetchDomainHealth(signal) {
  if (domainHealthCache && Date.now() - domainHealthCache.at < 60000) {
    return domainHealthCache.data;
  }
  try {
    const res = await fetch(PORTAL_CONFIG.healthWorkerUrl, {
      signal,
      headers: { Accept: 'application/json' },
    });
    const data = await res.json();
    if (data && Array.isArray(data.sites)) {
      domainHealthCache = { at: Date.now(), data: { ...data, source: 'worker-live' } };
      return domainHealthCache.data;
    }
  } catch {
    // CORS or transient network error — caller keeps snapshot domainHealth
  }
  return domainHealthCache?.data ?? null;
}

/**
 * Loads the build-time / Actions-refreshed `data/status.json` snapshot for instant zero-blank paint.
 */
export async function loadStaticSnapshot() {
  try {
    const url = new URL('../../data/status.json', import.meta.url);
    url.searchParams.set('t', String(Math.floor(Date.now() / 60000)));
    const res = await fetch(url, {
      cache: 'no-cache',
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Detects the visitor's OS (and a best-effort arch) so Download buttons can
 * point straight at the right installer asset: Windows -> setup .exe,
 * macOS -> .dmg, Linux -> AppImage, Android -> .apk.
 *
 * Layered, cross-browser strategy:
 *  1. `navigator.userAgentData.platform` (Chromium browsers) — not frozen.
 *  2. Async high-entropy hints (`architecture`) via enrichClientOs() —
 *     the only reliable arch signal (UA strings are frozen; every modern
 *     Mac UA claims "Intel Mac OS X", even on Apple Silicon).
 *  3. UA-string parsing (Safari/Firefox): Android before Linux (Android UAs
 *     contain "Linux"), iPadOS masquerading as macOS is caught via
 *     multi-touch (`maxTouchPoints > 1` with a Macintosh UA), ChromeOS
 *     (CrOS) counts as Linux (it runs Linux apps), ARM tokens map to arm64.
 */
export function detectClientOs(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
  if (!nav) return { os: 'unknown', arch: 'x64' };
  const ua = String(nav.userAgent || '');
  const uadPlatform = String(nav.userAgentData?.platform || '');
  const s = `${uadPlatform} ${String(nav.platform || '')} ${ua}`.toLowerCase();
  if (/android/.test(s)) return { os: 'android', arch: 'arm64' };
  if (/iphone|ipad|ipod/.test(s)) return { os: 'ios', arch: 'arm64' };
  if (/windows|win32|win64/.test(s)) return { os: 'windows', arch: /arm/.test(s) ? 'arm64' : 'x64' };
  if (/cros|chrome os/.test(s)) return { os: 'linux', arch: /aarch64|arm/.test(s) ? 'arm64' : 'x64' };
  if (/macintosh|mac os|macintel/.test(s)) {
    // iPadOS Safari sends a desktop Macintosh UA; multi-touch is the
    // standard discriminator (Macs have no touchscreens in practice).
    if (Number(nav.maxTouchPoints || 0) > 1) return { os: 'ios', arch: 'arm64' };
    return { os: 'macos', arch: 'arm64' };
  }
  if (/linux/.test(s))
    return { os: 'linux', arch: /aarch64|armv[78]/.test(s) ? 'arm64' : 'x64' };
  return { os: 'unknown', arch: 'x64' };
}

function osFromPlatformToken(platform) {
  const s = String(platform || '').toLowerCase();
  if (/android/.test(s)) return 'android';
  if (/ios/.test(s)) return 'ios';
  if (/windows/.test(s)) return 'windows';
  if (/chrome os|cros/.test(s)) return 'linux';
  if (/macos|mac/.test(s)) return 'macos';
  if (/linux/.test(s)) return 'linux';
  return null;
}

/**
 * Full detection: sync layered detection plus async high-entropy
 * architecture (Chromium only; silently skipped elsewhere/on error).
 */
export async function detectClientOsAsync(nav = typeof navigator !== 'undefined' ? navigator : undefined) {
  const info = detectClientOs(nav);
  const uad = nav?.userAgentData;
  if (uad && typeof uad.getHighEntropyValues === 'function') {
    try {
      const hi = await uad.getHighEntropyValues(['architecture', 'bitness', 'platform']);
      const arch = String(hi?.architecture || '').toLowerCase();
      if (arch === 'x86') info.arch = 'x64';
      else if (arch === 'arm') info.arch = 'arm64';
      else if (arch) info.arch = arch;
      if (info.os === 'unknown' && hi?.platform) {
        const os = osFromPlatformToken(hi.platform);
        if (os) info.os = os;
      }
    } catch {
      // High-entropy hints are best-effort; sync detection already ran.
    }
  }
  return info;
}

// Cached client OS shared by all renders. getClientOs() is sync (falls back
// to layered UA detection); enrichClientOs() upgrades it in place once the
// async hints resolve.
let clientOsCache = null;
export function getClientOs() {
  if (!clientOsCache) clientOsCache = detectClientOs();
  return clientOsCache;
}
export async function enrichClientOs(nav) {
  clientOsCache = await detectClientOsAsync(nav);
  return clientOsCache;
}

/**
 * Picks the best release asset for a detected OS from a release's asset
 * list ({ name, downloadUrl }). Returns null when nothing matches (caller
 * falls back to the release page). Checksum sidecars are never picked.
 * Single-artifact releases (e.g. the Windows tool zips) are returned for
 * any OS so the button still downloads something useful.
 */
export function pickReleaseAsset(assets, osInfo) {
  const list = (assets || []).filter(
    (a) => a && a.downloadUrl && !/SHA256SUMS/i.test(a.name || '')
  );
  if (!list.length) return null;
  const name = (a) => String(a.name || '').toLowerCase();
  const find = (...preds) => {
    for (const p of preds) {
      const hit = list.find(p);
      if (hit) return hit;
    }
    return null;
  };
  const singleOrNull = () => (list.length === 1 ? list[0] : null);

  switch (osInfo?.os) {
    case 'windows':
      return (
        find(
          (a) => /win/.test(name(a)) && /setup/.test(name(a)) && /\.exe$/.test(name(a)),
          (a) => /win/.test(name(a)) && /\.exe$/.test(name(a)) && !/portable/.test(name(a)),
          (a) => /setup\.exe$/.test(name(a)),
          (a) => /win/.test(name(a)) && /\.exe$/.test(name(a)),
          (a) => /win.*\.zip$/.test(name(a))
        ) || singleOrNull()
      );
    case 'macos': {
      const armFirst = osInfo.arch !== 'x64';
      return (
        find(
          (a) =>
            /mac/.test(name(a)) &&
            /\.dmg$/.test(name(a)) &&
            (armFirst ? /arm64|aarch64/.test(name(a)) : /x64|intel/.test(name(a))),
          (a) => /mac/.test(name(a)) && /\.dmg$/.test(name(a)),
          (a) => /mac/.test(name(a)) && /\.zip$/.test(name(a)),
          (a) => /\.dmg$/.test(name(a))
        ) || singleOrNull()
      );
    }
    case 'linux':
      return (
        find(
          (a) => /linux/.test(name(a)) && /\.appimage$/.test(name(a)),
          (a) => /linux/.test(name(a)) && /\.deb$/.test(name(a)),
          (a) => /linux/.test(name(a)),
          (a) => /\.appimage$/.test(name(a))
        ) || singleOrNull()
      );
    case 'android':
      return find((a) => /\.apk$/.test(name(a))) || singleOrNull();
    default:
      return singleOrNull();
  }
}

export function readClientCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.fetchedAt || Date.now() - parsed.fetchedAt > PORTAL_CONFIG.cacheTtlMs) {
      return null;
    }
    // Shape-validate: a poisoned/legacy cache (e.g. wiped payloads)
    // must miss here, not block live refresh until TTL expiry.
    if (!parsed.payload || !Array.isArray(parsed.payload.repos)) {
      try {
        localStorage.removeItem(CACHE_KEY);
      } catch {
        // ignore
      }
      return null;
    }
    return parsed.payload;
  } catch {
    return null;
  }
}

function writeClientCache(payload) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), payload }));
  } catch {
    // ignore storage quota errors
  }
}

function summarizeWorkflowRuns(runs) {
  // Keep latest run per unique workflow name
  const byWorkflow = new Map();
  for (const run of runs || []) {
    const key = run.name || run.path || String(run.workflow_id);
    if (!byWorkflow.has(key)) {
      const started = run.run_started_at ? Date.parse(run.run_started_at) : Date.parse(run.created_at);
      const updated = Date.parse(run.updated_at);
      const durationSec =
        Number.isFinite(started) && Number.isFinite(updated) && updated >= started
          ? Math.round((updated - started) / 1000)
          : null;

      byWorkflow.set(key, {
        id: run.id,
        name: run.name || 'Workflow',
        status: run.status, // queued | in_progress | completed
        conclusion: run.conclusion || null, // success | failure | cancelled | skipped | null
        branch: run.head_branch || '',
        sha: (run.head_sha || '').slice(0, 7),
        event: run.event || '',
        commitTitle: (run.display_title || '').trim(),
        htmlUrl: run.html_url,
        updatedAt: run.updated_at,
        durationSec,
      });
    }
  }
  return Array.from(byWorkflow.values());
}

function normalizeRelease(rel) {
  if (!rel || !rel.tag_name) return null;
  const assets = (rel.assets || [])
    .filter((a) => !/builder-debug\.yml$|\.blockmap$|^latest.*\.yml$/i.test(a.name || ''))
    .map((a) => ({
      name: a.name,
      size: a.size,
      downloadCount: a.download_count || 0,
      downloadUrl: a.browser_download_url,
    }));

  const totalDownloads = (rel.assets || []).reduce((sum, a) => sum + (a.download_count || 0), 0);

  return {
    tagName: rel.tag_name,
    name: rel.name || rel.tag_name,
    publishedAt: rel.published_at || rel.created_at,
    htmlUrl: rel.html_url,
    prerelease: Boolean(rel.prerelease),
    body: rel.body || '',
    totalDownloads,
    assets,
  };
}

/**
 * Queries live GitHub REST API for all active org repositories, workflow runs, and latest releases.
 * Automatically excludes meta repos (`.github` and `HELIX-Origin-Dev.github.io`).
 */
/**
 * Merges live repos over snapshot/fallback repos per repo: fields that the
 * live fetch could not obtain (typically GitHub's 60 req/hr unauthenticated
 * rate limit on browser IPs) fall back to the snapshot values instead of
 * wiping them — a rate-limited refresh must never strip version tags,
 * Download buttons, or CI status that the snapshot already showed.
 */
export function mergeRepoFallback(repos, fallbackRepos) {
  if (!Array.isArray(fallbackRepos) || !fallbackRepos.length) return repos;
  const byName = new Map(fallbackRepos.map((r) => [r.name, r]));
  return repos.map((repo) => {
    const fb = byName.get(repo.name);
    if (!fb) return repo;
    return {
      ...repo,
      latestRelease: repo.latestRelease || fb.latestRelease || null,
      workflows:
        Array.isArray(repo.workflows) && repo.workflows.length ? repo.workflows : fb.workflows || [],
    };
  });
}

export async function fetchLiveOrgStatus({ force = false, signal, fallbackRepos } = {}) {
  if (!force) {
    const cached = readClientCache();
    if (cached) return { ...cached, source: 'cache' };
  }

  const org = PORTAL_CONFIG.orgLogin;
  const { data: rawRepos, rateLimit: lastRateLimit } = await fetchJson(
    `${API_BASE}/orgs/${encodeURIComponent(org)}/repos?type=public&sort=updated&per_page=100`,
    signal
  );

  let latestRate = lastRateLimit;
  // Deterministic quota reporting: keep the response with the
  // LOWEST remaining quota seen, not whichever finished last.
  const noteRate = (rl) => {
    if (rl && Number.isFinite(rl.remaining) && (!latestRate || rl.remaining < latestRate.remaining)) {
      latestRate = rl;
    }
  };

  const activeRepos = (rawRepos || []).filter(
    (r) => !isExcludedRepo(r.name) && !r.archived && !r.disabled
  );

  // Bounded concurrency (4) instead of unbounded Promise.all fan-out
  // (~2-3 unauthenticated calls per repo per visitor).
  const mapWithConcurrency = async (items, limit, fn) => {
    const results = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const idx = next++;
        results[idx] = await fn(items[idx], idx);
      }
    });
    await Promise.all(workers);
    return results;
  };

  const enriched = await mapWithConcurrency(activeRepos, 4, async (repo) => {
      const meta = (PORTAL_CONFIG.repoMeta || {})[repo.name] || {};
      let workflows = [];
      let latestRelease = null;

      try {
        const runsRes = await fetchJson(
          `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/actions/runs?per_page=15`,
          signal
        );
        noteRate(runsRes.rateLimit);
        workflows = summarizeWorkflowRuns(runsRes.data?.workflow_runs || []);
      } catch {
        workflows = [];
      }

      try {
        const relRes = await fetchJson(
          `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/releases/latest`,
          signal
        );
        noteRate(relRes.rateLimit);
        latestRelease = normalizeRelease(relRes.data);
      } catch (err) {
        if (err?.status === 404) {
          // No releases at all — the fallback list fetch would 404 too;
          // don't burn a second quota unit finding that out.
          latestRelease = null;
        } else {
          // Fallback: recent stable release if latest is a prerelease
          try {
            const allRels = await fetchJson(
              `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/releases?per_page=3`,
              signal
            );
            noteRate(allRels.rateLimit);
            const firstPub = (allRels.data || []).find((x) => !x.draft && !x.prerelease);
            latestRelease = normalizeRelease(firstPub);
          } catch {
            latestRelease = null;
          }
        }
      }

      const docsUrl =
        meta.docsUrl ||
        (repo.homepage && /^https?:\/\//i.test(repo.homepage) ? repo.homepage : '') ||
        (repo.has_pages ? `https://${repo.name}.${PORTAL_CONFIG.wildcardDocsBase}/` : '');

      return {
        name: repo.name,
        displayName: meta.displayName || repo.name,
        fullName: repo.full_name,
        description: repo.description || meta.fallbackDescription || 'Open-source project by HELIX Origin.',
        category: meta.category || 'Open-Source Project',
        featured: Boolean(meta.featured),
        icon: meta.icon || null,
        iconLight: meta.iconLight || null,
        previewImage: meta.previewImage || null,
        previewImageLight: meta.previewImageLight || null,
        platforms: meta.platforms || [],
        htmlUrl: repo.html_url,
        docsUrl,
        docsTitle: meta.docsTitle || 'Documentation',
        language: repo.language || 'Unknown',
        license: repo.license?.spdx_id || '',
        stars: repo.stargazers_count || 0,
        forks: repo.forks_count || 0,
        openIssues: repo.open_issues_count || 0,
        defaultBranch: repo.default_branch || 'main',
        updatedAt: repo.pushed_at || repo.updated_at,
        topics: Array.isArray(repo.topics) && repo.topics.length ? repo.topics : meta.topics || [],
        workflows,
        latestRelease,
      };
  });

  // Sort featured repos first, then stars, then recently pushed
  enriched.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (b.stars !== a.stars) return b.stars - a.stars;
    return Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    org: PORTAL_CONFIG.orgLogin,
    orgDisplayName: PORTAL_CONFIG.orgDisplayName,
    source: 'live',
    rateLimit: latestRate,
    repos: mergeRepoFallback(enriched, fallbackRepos),
  };

  writeClientCache(payload);
  return payload;
}
