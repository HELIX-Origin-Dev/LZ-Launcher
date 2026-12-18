import { PORTAL_CONFIG } from './site-config.js';
import { getClientOs, pickReleaseAsset } from './api.js';
import DOMPurify from './vendor/purify.es.min.mjs';

const LANGUAGE_COLORS = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  SCSS: '#c6538c',
  CSS: '#563d7c',
  HTML: '#e34c26',
  Java: '#b07219',
  Kotlin: '#A97BFF',
  Rust: '#dea584',
  Python: '#3572A5',
  Shell: '#89e051',
  PowerShell: '#012456',
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/**
 * Themed image: renders the dark variant plus (when provided) the light
 * variant; CSS shows exactly one based on <html data-theme> (see
 * _sass/content.scss .themed-dark/.themed-light), so manual toggles and
 * OS-auto both switch correctly — a <picture> media query would only
 * follow the OS. Returns a fragment; layout classes land on each img.
 */
function themedImages({ dark, light, alt, className, width, height, lazy }) {
  const frag = document.createDocumentFragment();
  const mk = (src, extraClass) => {
    const img = el('img', className ? `${className} ${extraClass}`.trim() : extraClass);
    img.src = src;
    img.alt = alt;
    if (width) img.width = width;
    if (height) img.height = height;
    if (lazy) img.loading = 'lazy';
    return img;
  };
  frag.appendChild(mk(dark, 'themed-dark'));
  if (light && light !== dark) frag.appendChild(mk(light, 'themed-light'));
  return frag;
}

/**
 * Sanitizes generator-produced discussion HTML before it reaches an
 * innerHTML sink. data/discussions.json carries GitHub's GraphQL
 * bodyHTML badge-stripped but otherwise unsanitized, so DOMPurify is
 * the enforcement point (allowlist tags/attrs; strips scripts,
 * iframes, forms, event handlers, javascript: URLs). Also demotes
 * h1/h2 to h3 so discussion headings don't break the page outline.
 */
function sanitizeDiscussionHTML(html) {
  if (!html) return '';
  const clean = DOMPurify.sanitize(String(html), { ADD_ATTR: ['target'] });
  if (!clean) return '';
  const template = document.createElement('template');
  template.innerHTML = clean;
  template.content.querySelectorAll('h1, h2').forEach((heading) => {
    const h3 = document.createElement('h3');
    [...heading.attributes].forEach((attr) => h3.setAttribute(attr.name, attr.value));
    h3.replaceChildren(...[...heading.childNodes].map((n) => n.cloneNode(true)));
    heading.replaceWith(h3);
  });
  return template.innerHTML;
}

function safeExternalLink(href, className, text) {
  const a = el('a', className, text);
  if (typeof href === 'string' && /^https?:\/\//i.test(href)) {
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (text) a.appendChild(el('span', 'sr-only', ' (opens in new tab)'));
  } else {
    a.href = '#';
  }
  return a;
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatRelativeTime(iso) {
  if (!iso || Number.isNaN(Date.parse(iso))) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 2592000) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(iso).toISOString().slice(0, 10);
}

export function formatDuration(sec) {
  if (sec === null || sec === undefined) return '—';
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

export function classifyWorkflowStatus(run) {
  if (!run) return { tone: 'neutral', label: 'No Runs' };
  if (run.status === 'in_progress' || run.status === 'queued' || run.status === 'waiting') {
    return { tone: 'warn', label: run.status === 'queued' ? 'Queued' : 'Running' };
  }
  if (run.conclusion === 'success') return { tone: 'ok', label: 'Passing' };
  if (run.conclusion === 'failure' || run.conclusion === 'timed_out') return { tone: 'fail', label: 'Failing' };
  if (run.conclusion === 'cancelled') return { tone: 'warn', label: 'Cancelled' };
  return { tone: 'neutral', label: run.conclusion || run.status || 'Unknown' };
}

function summarizeRepoCI(repo) {
  const runs = repo.workflows || [];
  if (runs.length === 0) return { tone: 'neutral', label: 'No CI' };
  if (runs.some((r) => r.status === 'in_progress' || r.status === 'queued')) {
    return { tone: 'warn', label: 'CI Running' };
  }
  if (runs.some((r) => r.conclusion === 'failure' || r.conclusion === 'timed_out')) {
    return { tone: 'fail', label: 'CI Failing' };
  }
  if (runs.every((r) => r.conclusion === 'success' || r.conclusion === 'skipped')) {
    return { tone: 'ok', label: 'CI Passing' };
  }
  return { tone: 'neutral', label: 'CI Mixed' };
}

function buildStatusPill(tone, label) {
  const cls =
    tone === 'ok'
      ? 'status-pill is-ok'
      : tone === 'warn'
        ? 'status-pill is-warn'
        : tone === 'fail'
          ? 'status-pill is-fail'
          : 'status-pill';
  const pill = el('span', cls);
  pill.appendChild(el('span', 'status-dot'));
  pill.appendChild(document.createTextNode(label));
  return pill;
}

function classifyAssetOS(fileName) {
  const f = (fileName || '').toLowerCase();
  if (f.endsWith('-setup.exe')) return 'Windows Installer';
  if (f.endsWith('-portable.exe')) return 'Windows Portable';
  if (f.endsWith('.exe') || f.endsWith('.msi')) return 'Windows';
  if (f.endsWith('.dmg')) return 'macOS DMG';
  if (f.includes('mac') && f.endsWith('.zip')) return 'macOS ZIP';
  if (f.endsWith('.appimage')) return 'Linux AppImage';
  if (f.endsWith('.deb')) return 'Linux DEB';
  if (f.endsWith('.rpm')) return 'Linux RPM';
  if (f.endsWith('.apk')) return 'Android APK';
  return 'Package';
}

function getFilteredHealthSites(domainHealth) {
  const excludedHosts = new Set([
    ...(PORTAL_CONFIG.excludedHealthHosts || []).map((h) => h.toLowerCase()),
    String(window.location.hostname || '').toLowerCase(),
  ]);
  return (domainHealth?.sites || []).filter(
    (s) => !excludedHosts.has(String(s.host || '').toLowerCase())
  );
}

export function renderOrgHealthAndKpis(payload) {
  const repos = payload.repos || [];
  const allRuns = repos.flatMap((r) => r.workflows || []);
  const passingRuns = allRuns.filter((w) => w.conclusion === 'success').length;
  const failingRuns = allRuns.filter((w) => w.conclusion === 'failure' || w.conclusion === 'timed_out').length;
  const activeRuns = allRuns.filter((w) => w.status === 'in_progress' || w.status === 'queued').length;

  const sites = getFilteredHealthSites(payload.domainHealth);
  const unhealthyDomains = sites.filter((s) => !s.ok).length;

  const totalStars = repos.reduce((sum, r) => sum + (r.stars || 0), 0);
  const totalDownloads = repos.reduce((sum, r) => sum + (r.latestRelease?.totalDownloads || 0), 0);
  const latestRel = repos.map((r) => r.latestRelease).filter(Boolean)[0] || null;

  const tone =
    failingRuns > 0 || unhealthyDomains > 0
      ? 'fail'
      : activeRuns > 0
        ? 'warn'
        : allRuns.length > 0 || sites.length > 0
          ? 'ok'
          : '';

  let summary = 'Checking Status...';
  if (failingRuns > 0 || unhealthyDomains > 0) {
    const parts = [];
    if (unhealthyDomains > 0) {
      parts.push(`${unhealthyDomains} Domain${unhealthyDomains === 1 ? '' : 's'} Unhealthy`);
    }
    if (failingRuns > 0) {
      parts.push(`${failingRuns} Workflow${failingRuns === 1 ? '' : 's'} Failing`);
    }
    summary = parts.join(' • ');
  } else if (activeRuns > 0) {
    summary = `${activeRuns} Build Running`;
  } else if (allRuns.length > 0 || sites.length > 0) {
    summary = 'All Systems Operational';
  }

  // Header overall health indicator (icon-button markup only;
  // the legacy text-pill branch was unreachable and removed)
  const headerPill = document.getElementById('org-health-pill');
  if (headerPill) {
    headerPill.classList.remove('is-ok', 'is-warn', 'is-fail');
    if (tone) headerPill.classList.add(`is-${tone}`);
    const label = `System Status: ${summary}`;
    headerPill.title = label;
    headerPill.setAttribute('aria-label', label);
  }

  // KPI strip
  const kpiWrap = document.getElementById('kpi-grid');
  if (kpiWrap) {
    kpiWrap.textContent = '';
    const items = [
      { label: 'Active Projects', value: String(repos.length), sub: 'Meta repos excluded' },
      {
        label: 'CI Workflows',
        value: allRuns.length ? `${passingRuns}/${allRuns.length}` : '—',
        sub: failingRuns ? `${failingRuns} need attention` : 'Passing latest runs',
      },
      {
        label: 'Latest Release',
        value: latestRel ? latestRel.tagName : '—',
        sub: latestRel ? formatRelativeTime(latestRel.publishedAt) : 'No releases yet',
      },
      { label: 'Release Downloads', value: totalDownloads.toLocaleString(), sub: 'Latest release assets' },
      { label: 'GitHub Stars', value: totalStars.toLocaleString(), sub: PORTAL_CONFIG.orgLogin },
    ];
    for (const item of items) {
      const card = el('div', 'kpi-card');
      card.appendChild(el('div', 'kpi-label', item.label));
      card.appendChild(el('div', 'kpi-value', item.value));
      card.appendChild(el('div', 'kpi-sub', item.sub));
      kpiWrap.appendChild(card);
    }
  }

  // Sync bar metadata
  const syncEl = document.getElementById('sync-meta-text');
  if (syncEl) {
    const srcLabel =
      payload.source === 'live'
        ? 'Live GitHub API'
        : payload.source === 'cache'
          ? 'Cached GitHub API'
          : 'Synced Snapshot';
    const rl =
      payload.rateLimit && payload.rateLimit.limit
        ? ` • API quota ${payload.rateLimit.remaining}/${payload.rateLimit.limit}`
        : '';
    syncEl.textContent = `${srcLabel} • Updated ${formatRelativeTime(payload.generatedAt)}${rl}`;
  }
}

export function renderStatusKpis(payload) {
  const kpiWrap = document.getElementById('status-kpi-grid');
  if (!kpiWrap) return;

  const repos = payload.repos || [];
  const allRuns = repos.flatMap((r) => r.workflows || []);
  const passingRuns = allRuns.filter((w) => w.conclusion === 'success').length;
  const failingRuns = allRuns.filter((w) => w.conclusion === 'failure' || w.conclusion === 'timed_out').length;
  const activeRuns = allRuns.filter((w) => w.status === 'in_progress' || w.status === 'queued').length;

  const sites = getFilteredHealthSites(payload.domainHealth);
  const okSites = sites.filter((s) => s.ok).length;
  const unhealthySites = sites.length - okSites;
  const latencies = sites.map((s) => s.latencyMs).filter((ms) => typeof ms === 'number' && ms >= 0);
  const avgMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;

  kpiWrap.textContent = '';
  const items = [
    {
      label: 'Domains Operational',
      value: sites.length ? `${okSites}/${sites.length}` : '—',
      sub: unhealthySites ? `${unhealthySites} unhealthy` : sites.length ? 'All endpoints healthy' : 'Waiting on worker',
    },
    {
      label: 'CI Workflows Passing',
      value: allRuns.length ? `${passingRuns}/${allRuns.length}` : '—',
      sub: failingRuns ? `${failingRuns} need attention` : 'Latest workflow runs',
    },
    {
      label: 'Active Runs',
      value: String(activeRuns),
      sub: activeRuns ? 'Currently queued or running' : 'Idle across org',
    },
    {
      label: 'Avg Edge Latency',
      value: avgMs !== null ? `${avgMs} ms` : '—',
      sub: sites.length ? 'Measured from Cloudflare edge' : 'Waiting on edge telemetry',
    },
  ];
  for (const item of items) {
    const card = el('div', 'kpi-card');
    card.appendChild(el('div', 'kpi-label', item.label));
    card.appendChild(el('div', 'kpi-value', item.value));
    card.appendChild(el('div', 'kpi-sub', item.sub));
    kpiWrap.appendChild(card);
  }
}

export function renderFeaturedSpotlight(repos, onOpenRelease) {
  const container = document.getElementById('spotlight-container');
  const section = document.getElementById('spotlight-section');
  if (!container || !section) return;

  const metaOrder = Object.keys(PORTAL_CONFIG.repoMeta || {});
  const featured = repos
    .filter((r) => r.featured)
    .sort((a, b) => {
      const ia = metaOrder.indexOf(a.name);
      const ib = metaOrder.indexOf(b.name);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return (a.displayName || a.name || '').localeCompare(b.displayName || b.name || '');
    });

  const list = featured.length > 0 ? featured : repos.slice(0, 1);
  if (list.length === 0) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  container.textContent = '';

  const grid = el('div', list.length === 1 ? 'spotlight-grid is-single' : 'spotlight-grid');

  for (const item of list) {
    const card = el('article', 'spotlight-card');

    if (item.previewImage) {
      const preview = el('div', 'spotlight-preview');
      preview.appendChild(
        themedImages({
          dark: item.previewImage,
          light: item.previewImageLight,
          alt: `${item.displayName} preview`,
          width: 1280,
          height: 640,
          lazy: true,
        })
      );
      card.appendChild(preview);
    }

    const body = el('div', 'spotlight-body');
    const head = el('div', 'spotlight-head');
    if (item.icon) {
      head.appendChild(
        themedImages({
          dark: item.icon,
          light: item.iconLight,
          alt: `${item.displayName} icon`,
          className: 'repo-icon',
          width: 256,
          height: 256,
        })
      );
    }
    const titleCol = el('div');
    titleCol.appendChild(el('div', 'repo-category', `Flagship • ${item.category}`));
    titleCol.appendChild(el('h3', 'repo-name', item.displayName + (item.abbreviation ? ' (' + item.abbreviation + ')' : '')));
    head.appendChild(titleCol);
    body.appendChild(head);

    const badgeRow = el('div', 'tag-row');
    badgeRow.style.marginBottom = '12px';
    const ci = summarizeRepoCI(item);
    badgeRow.appendChild(buildStatusPill(ci.tone, ci.label));
    if (item.latestRelease) {
      badgeRow.appendChild(el('span', 'tag-pill is-accent', item.latestRelease.tagName));
    }
    for (const p of item.platforms || []) {
      badgeRow.appendChild(el('span', 'tag-pill', p));
    }
    body.appendChild(badgeRow);

    body.appendChild(el('p', 'repo-desc', item.description));

    const actions = el('div', 'repo-actions');
    actions.style.marginTop = 'auto';
    actions.style.paddingTop = '16px';
    if (item.latestRelease) {
      // OS-aware download: point straight at the right installer asset
      // (Windows setup .exe, macOS .dmg, Linux AppImage, Android .apk);
      // fall back to the release page when nothing matches.
      const pickedAsset = pickReleaseAsset(item.latestRelease.assets, getClientOs());
      const dlBtn = safeExternalLink(
        pickedAsset?.downloadUrl || item.latestRelease.htmlUrl,
        'btn btn-primary btn-sm',
        'Download'
      );
      if (pickedAsset) dlBtn.title = `Download ${pickedAsset.name} for your system`;
      actions.appendChild(dlBtn);
      const notesBtn = el('button', 'btn btn-sm', 'Release Notes');
      notesBtn.type = 'button';
      notesBtn.addEventListener('click', (e) => onOpenRelease(item, e.currentTarget));
      actions.appendChild(notesBtn);
    }
    if (item.docsUrl) {
      actions.appendChild(safeExternalLink(item.docsUrl, 'btn btn-sm', 'Docs'));
    }
    actions.appendChild(safeExternalLink(item.htmlUrl, 'btn btn-sm btn-ghost', 'GitHub Repo'));
    body.appendChild(actions);

    card.appendChild(body);
    grid.appendChild(card);
  }

  container.appendChild(grid);
}

export function renderRepoGrid(repos, onOpenRelease) {
  const grid = document.getElementById('repo-grid');
  if (!grid) return;
  grid.textContent = '';

  if (repos.length === 0) {
    grid.appendChild(el('div', 'empty-box', 'No repositories match your current search or filter.'));
    return;
  }

  // Projects are organized into category sections (each repo's
  // catalog category): full-width headings with counts, categories
  // containing featured projects first, then alphabetical. Card
  // order within a category preserves the caller's filtered/sorted
  // order, and empty categories simply vanish under search/filter.
  const groups = new Map();
  for (const repo of repos) {
    const key = repo.category || 'Projects';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(repo);
  }
  const orderedGroups = [...groups.entries()].sort((a, b) => {
    const aFeatured = a[1].some((r) => r.featured) ? 0 : 1;
    const bFeatured = b[1].some((r) => r.featured) ? 0 : 1;
    if (aFeatured !== bFeatured) return aFeatured - bFeatured;
    return a[0].localeCompare(b[0]);
  });

  for (const [category, items] of orderedGroups) {
    // Each category is its own auto-fit sub-grid so cards adaptively
    // fill the row (a one-project section stretches intentionally
    // instead of leaving a ragged partial row in a shared grid).
    const group = el('div', 'repo-group');
    if (orderedGroups.length > 1) {
      const heading = el('div', 'repo-group-heading');
      heading.appendChild(el('h3', 'repo-group-title', category));
      heading.appendChild(el('span', 'repo-group-count', `${items.length} project${items.length === 1 ? '' : 's'}`));
      group.appendChild(heading);
    }
    const groupGrid = el('div', 'repo-group-grid');
    group.appendChild(groupGrid);
    grid.appendChild(group);
    for (const repo of items) {
    const card = el('article', 'repo-card');

    const top = el('div', 'repo-card-top');
    const ident = el('div', 'repo-ident');
    if (repo.icon) {
      ident.appendChild(
        themedImages({
          dark: repo.icon,
          light: repo.iconLight,
          alt: `${repo.displayName} icon`,
          className: 'repo-icon',
          width: 256,
          height: 256,
          lazy: true,
        })
      );
    }
    const nameWrap = el('div');
    nameWrap.appendChild(el('h3', 'repo-name', repo.displayName + (repo.abbreviation ? ' (' + repo.abbreviation + ')' : '')));
    nameWrap.appendChild(el('div', 'repo-category', repo.category));
    ident.appendChild(nameWrap);
    top.appendChild(ident);

    const ci = summarizeRepoCI(repo);
    top.appendChild(buildStatusPill(ci.tone, ci.label));
    card.appendChild(top);

    card.appendChild(el('p', 'repo-desc', repo.description));

    const tags = el('div', 'tag-row');
    if (repo.latestRelease) {
      tags.appendChild(el('span', 'tag-pill is-accent', repo.latestRelease.tagName));
    }
    for (const topic of (repo.topics || []).slice(0, 6)) {
      tags.appendChild(el('span', 'tag-pill', topic));
    }
    card.appendChild(tags);

    const metrics = el('div', 'repo-metrics');
    if (repo.language && repo.language !== 'Unknown') {
      const langSpan = el('span');
      const dot = el('span', 'lang-dot');
      dot.style.background = LANGUAGE_COLORS[repo.language] || '#94a3b8';
      langSpan.appendChild(dot);
      langSpan.appendChild(document.createTextNode(repo.language));
      metrics.appendChild(langSpan);
    }
    metrics.appendChild(el('span', '', `★ ${repo.stars}`));
    metrics.appendChild(el('span', '', `Forks ${repo.forks}`));
    if (repo.license) metrics.appendChild(el('span', '', repo.license));
    metrics.appendChild(el('span', '', `Updated ${formatRelativeTime(repo.updatedAt)}`));
    card.appendChild(metrics);

    const actions = el('div', 'repo-actions');
    actions.appendChild(safeExternalLink(repo.htmlUrl, 'btn btn-sm btn-primary', 'Repository'));
    if (repo.docsUrl) {
      actions.appendChild(safeExternalLink(repo.docsUrl, 'btn btn-sm', 'Docs'));
    }
    if (repo.latestRelease) {
      const relBtn = el('button', 'btn btn-sm', `Release ${repo.latestRelease.tagName}`);
      relBtn.type = 'button';
      relBtn.addEventListener('click', (e) => onOpenRelease(repo, e.currentTarget));
      actions.appendChild(relBtn);
    }
    card.appendChild(actions);

    groupGrid.appendChild(card);
    }
  }
}

export function renderDomainHealth(domainHealth) {
  const tbody = document.getElementById('domain-health-tbody');
  const sub = document.getElementById('domain-health-sub');
  if (!tbody) return;
  tbody.textContent = '';

  const sites = getFilteredHealthSites(domainHealth);

  if (sub && domainHealth?.checkedAt) {
    const allOk = sites.length > 0 && sites.every((s) => s.ok);
    const stateLabel = allOk ? 'Operational' : domainHealth.status === 'ok' ? 'Operational' : domainHealth.status || 'Checked';
    sub.textContent = `Cloudflare Worker (${domainHealth.host || 'health.helix-origin.club'}) • Overall: ${stateLabel} • Checked ${formatRelativeTime(domainHealth.checkedAt)}`;
  }

  if (sites.length === 0) {
    const tr = el('tr');
    const td = el('td', '', 'No external project sites reported by health.helix-origin.club/health.');
    td.colSpan = 5;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const site of sites) {
    const tr = el('tr');
    tr.appendChild(el('td', '', site.label || site.host));

    const tdHost = el('td');
    tdHost.appendChild(safeExternalLink(`https://${site.host}/`, 'ci-link mono', site.host));
    tr.appendChild(tdHost);

    const tdSt = el('td');
    tdSt.appendChild(buildStatusPill(site.ok ? 'ok' : 'fail', site.ok ? 'Operational' : 'Unhealthy'));
    tr.appendChild(tdSt);

    tr.appendChild(el('td', 'mono', site.status ? `HTTP ${site.status}` : 'ERR'));
    tr.appendChild(el('td', 'mono', typeof site.latencyMs === 'number' ? `${site.latencyMs} ms` : '—'));
    tbody.appendChild(tr);
  }
}

export function renderCIMatrix(repos) {
  const tbody = document.getElementById('ci-tbody');
  if (!tbody) return;
  tbody.textContent = '';

  const rows = [];
  for (const repo of repos) {
    for (const run of repo.workflows || []) {
      rows.push({ repo, run });
    }
  }

  rows.sort((a, b) => Date.parse(b.run.updatedAt || 0) - Date.parse(a.run.updatedAt || 0));

  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', '', 'No GitHub Actions workflow runs found yet.');
    td.colSpan = 6;
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const { repo, run } of rows) {
    const tr = el('tr');

    const tdRepo = el('td');
    tdRepo.appendChild(safeExternalLink(repo.htmlUrl, 'ci-link', repo.displayName));
    tr.appendChild(tdRepo);

    const tdWf = el('td');
    tdWf.appendChild(safeExternalLink(run.htmlUrl, 'ci-link', run.name));
    if (run.commitTitle) {
      const sub = el('div', 'asset-meta', run.commitTitle);
      tdWf.appendChild(sub);
    }
    tr.appendChild(tdWf);

    const tdStatus = el('td');
    const st = classifyWorkflowStatus(run);
    tdStatus.appendChild(buildStatusPill(st.tone, st.label));
    tr.appendChild(tdStatus);

    tr.appendChild(el('td', 'mono', `${run.branch || 'main'} @ ${run.sha || '—'}`));
    tr.appendChild(el('td', 'mono', formatDuration(run.durationSec)));
    tr.appendChild(el('td', '', formatRelativeTime(run.updatedAt)));

    tbody.appendChild(tr);
  }
}

export function renderReleasesFeed(repos, onOpenRelease, releasesThread = null) {
  const list = document.getElementById('releases-list');
  if (!list) return;
  list.textContent = '';

  const withReleases = repos.filter((r) => r.latestRelease);
  if (withReleases.length === 0) {
    list.appendChild(el('div', 'empty-box', 'No published releases found yet.'));
    return;
  }

  for (const repo of withReleases) {
    const rel = repo.latestRelease;
    const card = el('article', 'release-card');

    const head = el('div', 'release-head');
    const left = el('div');
    left.appendChild(el('h3', 'repo-name', `${repo.displayName} ${rel.tagName}`));
    left.appendChild(
      el(
        'div',
        'asset-meta',
        `Published ${formatRelativeTime(rel.publishedAt)} • ${(Number(rel.totalDownloads) || 0).toLocaleString()} downloads`
      )
    );
    head.appendChild(left);

    const right = el('div', 'repo-actions');
    const notesBtn = el('button', 'btn btn-sm', 'View Release Notes');
    notesBtn.type = 'button';
    notesBtn.addEventListener('click', (e) => onOpenRelease(repo, e.currentTarget));
    right.appendChild(notesBtn);
    if (releasesThread) {
      // Release announcements are comments in the standing Releases
      // purpose thread — the card links there (maintainer-posted,
      // read-only for everyone else).
      const discBtn = safeExternalLink(releasesThread.url, 'btn btn-sm', 'Announcements');
      discBtn.title = `Release announcements thread (${releasesThread.commentCount || 0} announcement(s))`;
      right.appendChild(discBtn);
    }
    right.appendChild(safeExternalLink(rel.htmlUrl, 'btn btn-sm btn-primary', 'Open on GitHub'));
    head.appendChild(right);
    card.appendChild(head);

    if (rel.assets && rel.assets.length > 0) {
      const grid = el('div', 'asset-grid');
      for (const asset of rel.assets) {
        const pill = safeExternalLink(asset.downloadUrl, 'asset-pill');
        const info = el('div');
        info.appendChild(el('div', 'asset-os', classifyAssetOS(asset.name)));
        info.appendChild(el('div', 'asset-meta mono', asset.name));
        pill.appendChild(info);

        const sizeWrap = el('div', 'asset-meta mono', formatBytes(asset.size));
        pill.appendChild(sizeWrap);
        grid.appendChild(pill);
      }
      card.appendChild(grid);
    }

    list.appendChild(card);
  }
}

// Element that opened the modal; focus returns to it on close
// (when it is still in the document — cards re-render on refresh).
let modalTrigger = null;

export function openReleaseModal(repo, trigger) {
  const backdrop = document.getElementById('release-modal');
  const title = document.getElementById('release-modal-title');
  const body = document.getElementById('release-modal-body');
  const link = document.getElementById('release-modal-link');
  if (!backdrop || !title || !body || !link || !repo?.latestRelease) return;

  modalTrigger = trigger || document.activeElement;

  const rel = repo.latestRelease;
  title.textContent = `${repo.displayName} ${rel.tagName}`;
  link.href = /^https?:\/\//i.test(rel.htmlUrl) ? rel.htmlUrl : '#';
  body.textContent = '';

  const pre = el('pre', 'release-notes-pre', rel.body || 'No release notes body published.');
  body.appendChild(pre);

  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
  // Keep background landmarks out of the tab order while the
  // aria-modal dialog is open (features/release-modal.js traps Tab).
  document.querySelectorAll('.site-header, main, .site-footer').forEach((el) => {
    el.inert = true;
  });
  document.getElementById('release-modal-close')?.focus();
}

function buildRolePill(role) {
  return el('span', 'role-badge', role);
}

let activeDiscussionKey = null;

function discussionKey(thread) {
  return thread.url || `${thread.category}:${thread.title}`;
}

/** All selectable discussions (Primary > Sub > Thread model):
 *  every thread in the Q&A and General primaries, each tagged with
 *  its primary and topic subcategory. Announcement threads are
 *  read-only for everyone except maintainers, so they are never
 *  sidebar-selectable and the comment box never targets them. */
export function allDiscussionThreads(data) {
  const qa = (data?.threads?.qa || []).map((t) => ({ ...t, primary: 'Q&A', topic: t.topic || 'General' }));
  const general = (data?.threads?.general || []).map((t) => ({
    ...t,
    primary: 'General',
    topic: t.topic || 'General',
  }));
  return [...qa, ...general];
}

const DISCUSSION_PRIMARY_ORDER = ['Q&A', 'General'];
const DISCUSSION_TOPIC_ORDER = ['Help & Support', 'Troubleshooting', 'Feature Requests', 'General'];

/** Sidebar hierarchy: primaries with their populated topic subs. */
export function discussionPrimaries(data) {
  const threads = allDiscussionThreads(data);
  const primaries = [];
  for (const name of DISCUSSION_PRIMARY_ORDER) {
    const inPrimary = threads.filter((t) => t.primary === name);
    if (!inPrimary.length) continue;
    const extraTopics = [...new Set(inPrimary.map((t) => t.topic))].filter(
      (n) => !DISCUSSION_TOPIC_ORDER.includes(n)
    );
    const subs = [];
    for (const topicName of [...DISCUSSION_TOPIC_ORDER, ...extraTopics]) {
      const subThreads = inPrimary.filter((t) => t.topic === topicName);
      if (subThreads.length) subs.push({ name: topicName, threads: subThreads });
    }
    primaries.push({ name, subs });
  }
  return primaries;
}

/** Recent announcements for the header notifications bell: the
 *  newest COMMENTS across the standing purpose threads
 *  (Releases / Docs / General in the Announcements category),
 *  newest first. Each entry carries its thread + purpose. */
export function collectAnnouncements(data, limit = 10) {
  const items = [];
  for (const thread of data?.threads?.announcements || []) {
    const purpose = thread.purpose || thread.category || 'General';
    for (const comment of thread.comments || []) {
      items.push({
        id: comment.id || comment.url || `${thread.id}:${comment.createdAt}`,
        thread,
        comment,
        purpose,
      });
    }
  }
  items.sort((a, b) => Date.parse(b.comment.createdAt || 0) - Date.parse(a.comment.createdAt || 0));
  return items.slice(0, limit);
}

/** Dedicated discussion thread for a primary, preferring the
 *  duplicate that actually carries comments if one exists. */
export function preferredDedicatedThread(threads, primary) {
  const candidates = (threads || []).filter((t) => t.title === `${primary} discussion`);
  candidates.sort(
    (a, b) =>
      (b.commentCount || 0) - (a.commentCount || 0) ||
      Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)
  );
  return candidates[0] || null;
}

/** Default active (commentable) discussion: first non-seeded
 *  thread (dedicated/user threads), falling back to any thread. */
export function pickDefaultDiscussion(data) {
  const threads = allDiscussionThreads(data);
  return threads.find((t) => !t.seeded) || threads[0] || null;
}

/** Renders the announcements list (News page). Returns the
 *  collected items so the caller can manage unread state.
 *  `clamp: false` shows full bodies (News page); default clamps
 *  excerpts for compact contexts. */
export function renderNotificationList(host, data, { clamp = true, limit = 10 } = {}) {
  if (!host) return [];
  const items = collectAnnouncements(data, limit);
  host.textContent = '';
  if (!items.length) {
    host.appendChild(el('p', 'disc-meta', 'No announcements yet — the next eligible update will post here.'));
    return items;
  }
  for (const { thread, comment, purpose } of items) {
    const item = el('article', 'notif-item');
    const head = el('div', 'notif-head');
    head.appendChild(el('span', `tag-pill notif-purpose-${String(purpose).toLowerCase()}`, purpose));
    head.appendChild(el('span', 'notif-time', formatRelativeTime(comment.createdAt)));
    item.appendChild(head);

    if (comment.bodyHTML) {
      const body = el('div', clamp ? 'disc-body notif-body' : 'disc-body');
      body.innerHTML = sanitizeDiscussionHTML(comment.bodyHTML);
      item.appendChild(body);
    }

    const foot = el('div', 'notif-foot');
    foot.appendChild(el('span', 'disc-meta', comment.author?.login ? `@${comment.author.login}` : ''));
    if (comment.role) foot.appendChild(buildRolePill(comment.role));
    if (comment.url) {
      foot.appendChild(safeExternalLink(comment.url, 'btn btn-sm btn-primary', 'View'));
    } else if (thread.url) {
      foot.appendChild(safeExternalLink(thread.url, 'btn btn-sm', 'Open thread'));
    }
    item.appendChild(foot);
    host.appendChild(item);
  }
  return items;
}

function buildCommentNode(comment, isReply) {
  const wrap = el('div', isReply ? 'disc-comment is-reply' : 'disc-comment');

  const head = el('div', 'disc-comment-head');
  const avatarUrl = comment.author?.avatarUrl || '';
  if (/^https?:\/\//i.test(avatarUrl)) {
    const avatar = el('img', 'disc-avatar');
    avatar.src = avatarUrl;
    avatar.alt = '';
    avatar.width = 80;
    avatar.height = 80;
    avatar.loading = 'lazy';
    const avatarLink = safeExternalLink(comment.author?.url || comment.url, '', '');
    avatarLink.setAttribute('aria-label', `View @${comment.author?.login || 'unknown'} on GitHub (opens in new tab)`);
    avatarLink.appendChild(avatar);
    avatarLink.className = 'disc-avatar-link';
    head.appendChild(avatarLink);
  }
  head.appendChild(
    safeExternalLink(comment.author?.url || comment.url, 'disc-author', `@${comment.author?.login || 'unknown'}`)
  );
  if (comment.role) head.appendChild(buildRolePill(comment.role));
  head.appendChild(el('span', 'disc-time', formatRelativeTime(comment.createdAt)));
  if (comment.upvotes) head.appendChild(el('span', 'disc-upvotes', `▲ ${comment.upvotes}`));
  const permalink = safeExternalLink(comment.url, 'disc-permalink', '↗');
  permalink.title = 'View comment on GitHub';
  permalink.setAttribute('aria-label', 'View comment on GitHub (opens in new tab)');
  head.appendChild(permalink);
  wrap.appendChild(head);

  const body = el('div', 'disc-body');
  // bodyHTML is GitHub-rendered/sanitized server-side (GraphQL bodyHTML,
  // badge blockquote already stripped by the generator).
  body.innerHTML = sanitizeDiscussionHTML(comment.bodyHTML);
  wrap.appendChild(body);

  for (const reply of comment.replies || []) {
    wrap.appendChild(buildCommentNode(reply, true));
  }
  return wrap;
}

const HISTORY_LIMIT = 10;

function htmlToText(html, max = 160) {
  const tmp = el('div');
  tmp.innerHTML = sanitizeDiscussionHTML(html);
  const text = (tmp.textContent || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Renders the Community Discussions section from generated
 * data/discussions.json under the Primary > Sub > Thread model:
 * announcements live in the header notifications bell (maintainer-
 * post-only — never selectable, never a comment target); the left sidebar
 * selects Primary > topic Sub (Q&A and General primaries); the
 * main pane lists that sub's threads, and picking a thread renders
 * its comments with server-resolved role pills. Selecting a thread
 * invokes onSelectThread(thread) so the caller can point the
 * giscus comment box (GitHub sign-in/posting transport only) at
 * it. Returns the active thread.
 */
export function renderDiscussions(data, onSelectThread) {
  const host = document.getElementById('discussions-threads');
  if (!host) return null;
  host.textContent = '';

  const threads = allDiscussionThreads(data);
  // Announcements live in the header notifications bell
  // (features/notifications.js), not in this section.

  if (!threads.length) {
    const empty = el('div', 'empty-box');
    empty.appendChild(document.createTextNode('No discussions yet — or join the conversation on '));
    empty.appendChild(safeExternalLink('https://github.com/HELIX-Origin-Dev/.github/discussions', '', 'GitHub Discussions'));
    empty.appendChild(document.createTextNode('.'));
    host.appendChild(empty);
    return null;
  }

  let active =
    threads.find((t) => discussionKey(t) === activeDiscussionKey) || pickDefaultDiscussion(data);
  // Seeded explainer threads are display-only (read-only block at
  // the top of the pane), never the viewed discussion: if the
  // active category has discussion threads, view its dedicated
  // discussion thread by default.
  const activeSubDiscussionThreads = threads.filter(
    (t) => t.primary === active.primary && !t.seeded
  );
  if (active.seeded && activeSubDiscussionThreads.length) {
    active =
      preferredDedicatedThread(activeSubDiscussionThreads, active.primary) ||
      activeSubDiscussionThreads[0];
  }
  activeDiscussionKey = discussionKey(active);
  const subThreads = activeSubDiscussionThreads;
  const explainer =
    threads.find((t) => t.primary === active.primary && t.seeded) || null;

  const primaries = discussionPrimaries(data);

  // Re-renders below replace the whole host subtree, which destroys
  // keyboard focus; click handlers restore it to the equivalent
  // control (matched by data-disc-key) after re-rendering.
  const focusDiscControl = (key) => {
    host.querySelector(`[data-disc-key="${CSS.escape(key)}"]`)?.focus();
  };

  // Left sidebar: CATEGORY selector — one item per primary
  // category (Q&A, General). The category is what is selected;
  // its dedicated discussion thread is the default view.
  // Appended directly to the host: the host is display:contents
  // inside the card grid so sidebar/main align with the
  // comment box column.
  const sidebar = el('aside', 'disc-sidebar');
  sidebar.setAttribute('aria-label', 'Select a category');
  for (const primary of primaries) {
    const primaryThreads = threads.filter((t) => t.primary === primary.name);
    const discussions = primaryThreads.filter((t) => !t.seeded);
    const isActiveCategory = active.primary === primary.name;
    const item = el('button', isActiveCategory ? 'disc-item is-active' : 'disc-item');
    item.type = 'button';
    item.dataset.discKey = `primary:${primary.name}`;
    item.appendChild(el('span', 'disc-item-title', primary.name));
    item.appendChild(
      el('span', 'disc-item-meta', `${discussions.length} thread${discussions.length === 1 ? '' : 's'}`)
    );
    item.addEventListener('click', () => {
      const target =
        preferredDedicatedThread(discussions, primary.name) ||
        discussions.find((t) => discussionKey(t) === activeDiscussionKey) ||
        discussions[0] ||
        primaryThreads[0];
      activeDiscussionKey = discussionKey(target);
      renderDiscussions(data, onSelectThread);
      if (onSelectThread) onSelectThread(target);
      focusDiscControl(`primary:${primary.name}`);
    });
    sidebar.appendChild(item);
  }
  host.appendChild(sidebar);

  // Main pane: breadcrumb + thread list for the active sub, then
  // the picked thread's header + rendered comments.
  const main = el('div', 'disc-main');

  // Primary seeded explainer thread: read-only block at the top of
  // the pane explaining the category. It is not in the thread list
  // and never receives site comments from non-maintainers; the
  // comment box posts into the dedicated discussion thread for
  // this primary (see app.js comment target resolution).
  if (explainer) {
    const block = el('div', 'explainer-block');
    const explainerBody = el('div', 'disc-body explainer-body');
    explainerBody.innerHTML = sanitizeDiscussionHTML(explainer.bodyHTML);
    block.appendChild(explainerBody);
    main.appendChild(block);
  }

  const crumb = el('div', 'disc-crumb');
  crumb.appendChild(el('span', 'disc-crumb-primary', active.primary));
  crumb.appendChild(
    el('span', 'disc-meta', ` · ${subThreads.length} thread${subThreads.length === 1 ? '' : 's'}`)
  );
  main.appendChild(crumb);

  const threadList = el('div', 'disc-thread-list');
  threadList.setAttribute('aria-label', 'Threads in this category');
  for (const t of subThreads) {
    const row = el('button', discussionKey(t) === activeDiscussionKey ? 'disc-thread-row is-active' : 'disc-thread-row');
    row.type = 'button';
    row.dataset.discKey = discussionKey(t);
    row.appendChild(el('span', 'disc-item-title', t.title));
    const metaBits = [`${t.commentCount || 0} comment${t.commentCount === 1 ? '' : 's'}`];
    if (t.latestComment) metaBits.push(`latest ${formatRelativeTime(t.latestComment.createdAt)}`);
    if (t.seeded) metaBits.push('seeded · read-only');
    row.appendChild(el('span', 'disc-item-meta', metaBits.join(' · ')));
    row.addEventListener('click', () => {
      activeDiscussionKey = discussionKey(t);
      renderDiscussions(data, onSelectThread);
      if (onSelectThread) onSelectThread(t);
      focusDiscControl(discussionKey(t));
    });
    threadList.appendChild(row);
  }
  if (!subThreads.length) {
    threadList.appendChild(el('p', 'disc-meta', 'No discussion threads yet in this category.'));
  }
  main.appendChild(threadList);

  // Concise comment history for the selected category: the
  // last HISTORY_LIMIT comments across its discussion threads,
  // newest on top. Clicking an entry views its thread.
  const historyEntries = [];
  for (const t of subThreads) {
    for (const c of t.comments || []) {
      historyEntries.push({ thread: t, comment: c });
      for (const reply of c.replies || []) historyEntries.push({ thread: t, comment: reply });
    }
  }
  historyEntries.sort(
    (a, b) => Date.parse(b.comment.createdAt || 0) - Date.parse(a.comment.createdAt || 0)
  );
  const recentComments = historyEntries.slice(0, HISTORY_LIMIT);
  if (recentComments.length) {
    const historyWrap = el('div', 'disc-history');
    historyWrap.appendChild(
      el('div', 'disc-group-label', `Recent comments · ${active.primary}`)
    );
    for (const { thread: t, comment: c } of recentComments) {
      const item = el('button', 'disc-history-item');
      item.type = 'button';
      item.dataset.discKey = discussionKey(t);
      const top = el('span', 'disc-history-top');
      top.appendChild(el('span', 'disc-author', `@${c.author?.login || 'unknown'}`));
      if (c.role) top.appendChild(buildRolePill(c.role));
      top.appendChild(el('span', 'disc-time', formatRelativeTime(c.createdAt)));
      top.appendChild(el('span', 'disc-history-thread', t.title));
      item.appendChild(top);
      item.appendChild(el('span', 'disc-history-excerpt', htmlToText(c.bodyHTML)));
      item.addEventListener('click', () => {
        activeDiscussionKey = discussionKey(t);
        renderDiscussions(data, onSelectThread);
        if (onSelectThread) onSelectThread(t);
        focusDiscControl(discussionKey(t));
      });
      historyWrap.appendChild(item);
    }
    main.appendChild(historyWrap);
  }

  const head = el('div', 'disc-thread-head');
  const titleBlock = el('div', 'disc-title-block');
  titleBlock.appendChild(el('h3', 'disc-title', active.title));
  const subBits = [];
  if (active.category) subBits.push(active.category);
  subBits.push(`${active.commentCount || 0} comment${active.commentCount === 1 ? '' : 's'}`);
  titleBlock.appendChild(el('p', 'disc-meta', subBits.join(' · ')));
  head.appendChild(titleBlock);
  head.appendChild(safeExternalLink(active.url, 'btn btn-sm', 'Open on GitHub'));
  main.appendChild(head);

  const commentsWrap = el('div', 'disc-comments');
  if (active.comments && active.comments.length) {
    for (const c of active.comments) commentsWrap.appendChild(buildCommentNode(c, false));
  } else {
    commentsWrap.appendChild(el('p', 'disc-meta', 'No comments yet — be the first to comment below.'));
  }
  main.appendChild(commentsWrap);
  host.appendChild(main);

  return active;
}

export function closeReleaseModal() {
  const backdrop = document.getElementById('release-modal');
  if (!backdrop || !backdrop.classList.contains('is-open')) return;
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
  document.querySelectorAll('.site-header, main, .site-footer').forEach((el) => {
    el.inert = false;
  });
  // Move focus out before hiding (done above), back to the trigger.
  if (modalTrigger && document.contains(modalTrigger)) {
    modalTrigger.focus();
  }
  modalTrigger = null;
}
