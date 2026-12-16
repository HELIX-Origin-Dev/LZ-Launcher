import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORTAL_CONFIG } from '../assets/js/site-config.js';
import { applySiteConfig } from './lib/portal-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// _config.yml is authoritative for org/domain/features config.
applySiteConfig(ROOT);
const OUT_FILE = path.join(ROOT, 'data', 'status.json');

const TOKEN = process.env.GH_TOKEN || process.env.PAT_TOKEN || process.env.GITHUB_TOKEN || '';
const API_BASE = 'https://api.github.com';
let EXCLUDED = new Set((PORTAL_CONFIG.excludedRepos || []).map((r) => String(r).toLowerCase()));

async function fetchWithRetry(url, options = {}, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(20000) });
      if ((res.status === 429 || res.status >= 500) && i < attempts - 1) {
        const retryAfter = Number(res.headers?.get?.('retry-after'));
        const delay =
          Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10000) : 600 * 2 ** i;
        await new Promise((r) => setTimeout(r, delay));
        lastErr = new Error(`GitHub API HTTP ${res.status} for ${url}`);
        lastErr.status = res.status;
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 600 * 2 ** i));
    }
  }
  throw lastErr;
}

async function ghGet(url) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'HELIX-Origin-Portal-Status/1.0',
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  const res = await fetchWithRetry(url, { headers });
  if (!res.ok) {
    const err = new Error(`GitHub API HTTP ${res.status} for ${url}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function summarizeRuns(runs) {
  const byWf = new Map();
  for (const run of runs || []) {
    const key = run.path || String(run.workflow_id) || run.name;
    if (!byWf.has(key)) {
      const started = run.run_started_at ? Date.parse(run.run_started_at) : Date.parse(run.created_at);
      const updated = Date.parse(run.updated_at);
      const durationSec =
        Number.isFinite(started) && Number.isFinite(updated) && updated >= started
          ? Math.round((updated - started) / 1000)
          : null;
      byWf.set(key, {
        id: run.id,
        name: run.name || 'Workflow',
        status: run.status,
        conclusion: run.conclusion || null,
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
  return Array.from(byWf.values());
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
  const totalDownloads = assets.reduce((sum, a) => sum + (a.downloadCount || 0), 0);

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

async function main() {
  const org = PORTAL_CONFIG.orgLogin;
  const rawRepos = [];
  for (let page = 1; ; page++) {
    const batch = await ghGet(
      `${API_BASE}/orgs/${encodeURIComponent(org)}/repos?type=public&sort=updated&per_page=100&page=${page}`
    );
    rawRepos.push(...(batch || []));
    if (!batch || batch.length < 100) break;
  }

  // Per-repo .github/hub.json is authoritative: it can exclude a
  // repo or override its card meta, and a repo with NO hub.json
  // does not appear in the hub at all. Overlay before filtering
  // (best-effort, never fatal: if the config fetch itself is
  // unavailable the unfiltered-by-membership list is used).
  let hubPresentSlugs = null;
  try {
    const { fetchHubRepoConfigs, applyHubConfigs } = await import('./lib/hub-repo-config.mjs');
    const hubConfigs = await fetchHubRepoConfigs({ org, token: TOKEN });
    if (hubConfigs.size) {
      applyHubConfigs(PORTAL_CONFIG, hubConfigs);
      EXCLUDED = new Set((PORTAL_CONFIG.excludedRepos || []).map((r) => String(r).toLowerCase()));
      hubPresentSlugs = new Set([...hubConfigs.keys()].map((s) => String(s).toLowerCase()));
    }
  } catch (err) {
    console.warn(`hub config overlay skipped (${err.message})`);
  }

  const active = (rawRepos || []).filter(
    (r) =>
      !EXCLUDED.has(String(r.name).toLowerCase()) &&
      (!hubPresentSlugs || hubPresentSlugs.has(String(r.name).toLowerCase())) &&
      !r.archived &&
      !r.disabled
  );

  const repos = [];
  for (const repo of active) {
    const meta = (PORTAL_CONFIG.repoMeta || {})[repo.name] || {};
    let workflows = [];
    let latestRelease = null;

    try {
      const runs = await ghGet(
        `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/actions/runs?per_page=15`
      );
      workflows = summarizeRuns(runs.workflow_runs || []);
    } catch (err) {
      console.warn(`WARN: workflows for ${repo.name} unavailable (${err.message}) — showing none (indistinguishable from "no runs" in UI).`);
      workflows = [];
    }

    try {
      const rel = await ghGet(
        `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/releases/latest`
      );
      latestRelease = normalizeRelease(rel);
    } catch (err) {
      if (err?.status === 404) {
        latestRelease = null; // no releases — fallback list would 404 too
      } else {
        try {
          const rels = await ghGet(
            `${API_BASE}/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo.name)}/releases?per_page=3`
          );
          const firstPub = (rels || []).find((x) => !x.draft && !x.prerelease);
          latestRelease = normalizeRelease(firstPub);
        } catch (fallbackErr) {
          console.warn(`WARN: releases for ${repo.name} unavailable (${fallbackErr.message}).`);
          latestRelease = null;
        }
      }
    }

    const docsUrl =
      meta.docsUrl ||
      (repo.homepage && /^https?:\/\//i.test(repo.homepage) ? repo.homepage : '') ||
      (repo.has_pages ? `https://${repo.name}.${PORTAL_CONFIG.wildcardDocsBase}/` : '');

    repos.push({
      name: repo.name,
      displayName: meta.displayName || repo.name,
      fullName: repo.full_name,
      description: repo.description || meta.fallbackDescription || 'Open-source project by HELIX Origin.',
      category: meta.category || 'Open-Source Project',
      featured: Boolean(meta.featured),
      icon: meta.icon || null,
      previewImage: meta.previewImage || null,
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
    });
  }

  repos.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (b.stars !== a.stars) return b.stars - a.stars;
    return Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
  });

  const excludedHealthHosts = new Set((PORTAL_CONFIG.excludedHealthHosts || []).map((h) => h.toLowerCase()));
  let domainHealth = null;
  if (PORTAL_CONFIG.healthWorkerUrl && PORTAL_CONFIG.features?.domain_health !== false) {
    try {
      const hRes = await fetch(PORTAL_CONFIG.healthWorkerUrl, {
        headers: { Accept: 'application/json', 'User-Agent': 'HELIX-Origin-Portal-Status/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      const hData = await hRes.json();
      if (hData && Array.isArray(hData.sites)) {
        domainHealth = {
          ...hData,
          sites: hData.sites.filter((s) => !excludedHealthHosts.has(String(s.host || '').toLowerCase())),
        };
      }
    } catch {
      domainHealth = null;
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    org: PORTAL_CONFIG.orgLogin,
    orgDisplayName: PORTAL_CONFIG.orgDisplayName,
    domainHealth,
    repos,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`Wrote data/status.json (${repos.length} active repo(s)).`);
}

main().catch((err) => {
  // Degrade instead of hard-failing the deploy: keep the last valid
  // snapshot when one exists locally (CI cache may restore it), else
  // write a minimal valid payload so the site still builds and the
  // browser falls back to live API data. Loud warning either way.
  console.error(err);
  console.log(`::warning::update-status generation failed (${err.message}) — degrading instead of blocking the deploy.`);
  try {
    if (fs.existsSync(OUT_FILE)) {
      const existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
      if (existing && Array.isArray(existing.repos)) {
        console.log('::warning::Keeping existing data/status.json snapshot.');
        process.exit(0);
      }
    }
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(
      OUT_FILE,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          org: PORTAL_CONFIG.orgLogin,
          orgDisplayName: PORTAL_CONFIG.orgDisplayName,
          domainHealth: null,
          repos: [],
          degraded: true,
        },
        null,
        2
      )}\n`,
      'utf8'
    );
    console.log('::warning::Wrote minimal degraded data/status.json (empty repos).');
  } catch (writeErr) {
    console.error(writeErr);
    process.exit(1);
  }
});
