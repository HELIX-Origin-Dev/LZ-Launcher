import { enrichClientOs, fetchDomainHealth, fetchLiveOrgStatus, loadStaticSnapshot } from './api.js';
import {
  openReleaseModal,
  pickDefaultDiscussion,
  renderCIMatrix,
  renderDiscussions,
  renderDomainHealth,
  renderFeaturedSpotlight,
  renderOrgHealthAndKpis,
  renderReleasesFeed,
  renderStatusKpis,
} from './render.js';
import { initThemeToggle } from './theme.js';
import { loadSiteConfig } from './site-config.js';
import { initNavMenu } from './features/nav-menu.js';
import { initDocsNav } from './features/docs-nav.js';
import { initViewportRecovery } from './features/viewport.js';
import { initReleaseModal } from './features/release-modal.js';
import { createRepoFilters } from './features/repo-filters.js';
import { initMermaid } from './features/mermaid.js';
import { initNotifications, refreshNotifications } from './features/notifications.js';
import {
  getDiscussionsData,
  handleDiscussionSelect,
  mountGiscus,
  releasesThread,
  setDiscussionsData,
  syncGiscusThread,
} from './features/giscus.js';

// Bootstrap/orchestration only: data loading + render passes.
// JS-driven features live in assets/js/features/ (nav menu, docs
// sidebar drawer, viewport recovery, release modal, repo filters,
// giscus box, notifications, mermaid); rendering lives in
// render.js, data fetching in api.js.

let currentPayload = {
  generatedAt: new Date().toISOString(),
  source: 'snapshot',
  repos: [],
};

const repoFilters = createRepoFilters({
  getRepos: () => currentPayload.repos || [],
  onOpenReleaseModal: openReleaseModal,
});

function renderAll() {
  const repos = currentPayload.repos || [];
  renderOrgHealthAndKpis(currentPayload);
  renderStatusKpis(currentPayload);
  renderFeaturedSpotlight(repos, openReleaseModal);
  repoFilters.populateCategories(repos);
  repoFilters.renderFiltered();
  renderDomainHealth(currentPayload.domainHealth || null);
  renderCIMatrix(repos);
  renderReleasesFeed(repos, openReleaseModal, releasesThread());
  const activeThread = renderDiscussions(getDiscussionsData(), handleDiscussionSelect);
  if (activeThread) syncGiscusThread(activeThread);
  refreshNotifications();
}

async function loadDiscussions() {
  try {
    // Resolve against this module (assets/js/) so subpages fetch
    // /data/discussions.json, not /<page>/data/discussions.json.
    const url = new URL('../../data/discussions.json', import.meta.url);
    url.searchParams.set('t', String(Math.floor(Date.now() / 60000)));
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// Sequence guard: a slower earlier request must not overwrite
// fresher data when refreshes overlap.
let refreshSeq = 0;

async function refreshLive(force = false) {
  const seq = ++refreshSeq;
  try {
    const [live, health] = await Promise.all([
      fetchLiveOrgStatus({ force, fallbackRepos: currentPayload.repos }),
      fetchDomainHealth(),
    ]);
    if (seq !== refreshSeq) return; // superseded by a newer refresh
    if (live && Array.isArray(live.repos)) {
      currentPayload = {
        ...live,
        domainHealth: health || currentPayload.domainHealth || null,
      };
      renderAll();
    } else if (health) {
      currentPayload = { ...currentPayload, domainHealth: health };
      renderOrgHealthAndKpis(currentPayload);
      renderStatusKpis(currentPayload);
      renderDomainHealth(health);
    }
  } catch (err) {
    if (seq === refreshSeq) {
      const syncEl = document.getElementById('sync-meta-text');
      if (syncEl) {
        const note = err?.status === 403 ? 'GitHub API rate limit reached — showing cached snapshot' : 'Using synced snapshot';
        syncEl.textContent = note;
      }
    }
  }
}

// No refresh BUTTON by design: a manual forced refresh bypasses the
// client cache and burns unauthenticated GitHub API quota, which is
// a poor pattern for a public GitHub Pages site. Page reloads use
// the cached path (fetchLiveOrgStatus). Developers who genuinely
// need a forced refresh can call window.HELIX_PORTAL.refreshLive()
// from devtools or their own code.
window.HELIX_PORTAL = { refreshLive: (force = true) => refreshLive(force) };

async function bootstrap() {
  // Header/footer partials are inlined at build time
  // (scripts/build-pages.mjs), so controls exist in the served
  // HTML before feature wiring below.
  //
  // Start every fetch up front, concurrently: build-time site
  // config (a local generated module), the status snapshot, and —
  // only on pages that host it — the discussions snapshot. Theme
  // and feature wiring below is synchronous and waits on none of
  // them, and the snapshot paint no longer queues behind config
  // loading, a fixed OS-detection race, or a discussions fetch.
  const configPromise = loadSiteConfig();
  const snapshotPromise = loadStaticSnapshot();
  const discussionsPromise =
    document.getElementById('discussions-threads') || document.getElementById('news-list')
      ? loadDiscussions()
      : Promise.resolve(null);

  initThemeToggle();

  // Floating navigation menu (all viewports) + rotation recovery
  // that closes it and forces a reflow once rotation settles.
  const navMenu = initNavMenu();
  initDocsNav(); // no-op off docs-layout pages (no toggle present)
  initNotifications();
  initViewportRecovery(() => navMenu.close());

  initReleaseModal();
  repoFilters.init();
  // Mermaid diagrams (no-op unless the page contains any; the
  // vendored runtime loads lazily only then).
  initMermaid();

  // Async OS enrichment (Chromium high-entropy hints) runs in the
  // background on the sync detection; if it resolves after first
  // paint, re-render only the download-bearing sections so the
  // correct-arch installer replaces any sync-guess pick.
  let snapshotRendered = false;
  enrichClientOs()
    .then(() => {
      if (!snapshotRendered) return;
      const repos = currentPayload.repos || [];
      renderFeaturedSpotlight(repos, openReleaseModal);
      renderReleasesFeed(repos, openReleaseModal, releasesThread());
    })
    .catch(() => undefined);

  // Site config must be applied before any PORTAL_CONFIG consumer
  // (giscus mount identity, repoMeta curation, exclusions).
  await configPromise;

  setDiscussionsData(await discussionsPromise);
  // Mount giscus aimed at the default active discussion; sidebar
  // selections retarget it via syncGiscusThread (see features/giscus.js).
  mountGiscus(pickDefaultDiscussion(getDiscussionsData()));

  // 1. Instant first paint from `data/status.json` snapshot
  const snap = await snapshotPromise;
  if (snap && Array.isArray(snap.repos)) {
    currentPayload = { ...snap, source: 'snapshot' };
    renderAll();
    snapshotRendered = true;
  }

  // 2. Live refresh from GitHub REST API (uses 5-min localStorage cache)
  await refreshLive(false);
}

void bootstrap();
