/**
 * Runtime site configuration (_config.yml, just-the-docs style).
 *
 * There are NO hub-side defaults: PORTAL_CONFIG starts empty and is
 * hydrated solely from _config.yml — extracted AT BUILD TIME by
 * scripts/build-pages.mjs into the generated sibling module
 * site-config.generated.js (browser) and applied directly by the
 * Node generators (scripts/lib/portal-config.mjs, same merge).
 * A section absent from _config.yml is absent from PORTAL_CONFIG;
 * consumers guard for that. Per-repo catalog values likewise come
 * only from each repo .github/hub.json (authoritative), never
 * from hub-side fallback entries.
 */
export const PORTAL_CONFIG = {};

let loadPromise = null;

function pickString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function applyConfig(yaml) {
  if (!yaml || typeof yaml !== 'object') return;

  const orgLogin = pickString(yaml.org?.login);
  if (orgLogin) PORTAL_CONFIG.orgLogin = orgLogin;

  const orgDisplayName = pickString(yaml.org?.display_name);
  if (orgDisplayName) PORTAL_CONFIG.orgDisplayName = orgDisplayName;

  const portal = yaml.portal || {};
  const domain = pickString(portal.domain);
  if (domain) PORTAL_CONFIG.portalDomain = domain;

  const healthWorkerUrl = pickString(portal.health_worker_url);
  if (healthWorkerUrl) PORTAL_CONFIG.healthWorkerUrl = healthWorkerUrl;

  const healthDashboardUrl = pickString(portal.health_dashboard_url);
  if (healthDashboardUrl) PORTAL_CONFIG.healthDashboardUrl = healthDashboardUrl;

  const wildcardDocsBase = pickString(portal.wildcard_docs_base);
  if (wildcardDocsBase) PORTAL_CONFIG.wildcardDocsBase = wildcardDocsBase;

  // Feature toggles (all default true when absent) — mirror of
  // scripts/lib/portal-config.mjs for the Node generators.
  const features = yaml.features && typeof yaml.features === 'object' ? yaml.features : {};
  PORTAL_CONFIG.features = {
    discussions: features.discussions !== false,
    announcements: features.announcements !== false,
    repo_catalog: features.repo_catalog !== false,
    domain_health: features.domain_health !== false,
  };
  PORTAL_CONFIG.releaseAnnouncements = PORTAL_CONFIG.releaseAnnouncements || {};
  if (PORTAL_CONFIG.features.discussions === false || PORTAL_CONFIG.features.announcements === false) {
    PORTAL_CONFIG.releaseAnnouncements.enabled = false;
  }

  // Discussions host + giscus identity (owner/repo, category/IDs).
  const disc = yaml.discussions && typeof yaml.discussions === 'object' ? yaml.discussions : {};
  PORTAL_CONFIG.giscus = PORTAL_CONFIG.giscus || {};
  const g = PORTAL_CONFIG.giscus;
  const repo = pickString(disc.repo);
  if (repo) g.repo = repo;
  const repoId = pickString(disc.repo_id);
  if (repoId) g.repoId = repoId;
  const category = pickString(disc.category);
  if (category) g.category = category;
  const categoryId = pickString(disc.category_id);
  if (categoryId) g.categoryId = categoryId;
  const mapping = pickString(disc.mapping);
  if (mapping) g.mapping = mapping;
  const term = pickString(disc.term);
  if (term) g.term = term;
  if (Array.isArray(disc.threads) && disc.threads.length) PORTAL_CONFIG.discussionThreads = disc.threads;
  if (Array.isArray(disc.topics) && disc.topics.length) PORTAL_CONFIG.discussionTopics = disc.topics;
  if (Array.isArray(disc.seeded_threads) && disc.seeded_threads.length) {
    PORTAL_CONFIG.seededThreads = disc.seeded_threads;
  }
  if (disc.comment_badges && typeof disc.comment_badges.enabled === 'boolean') {
    PORTAL_CONFIG.commentBadges = PORTAL_CONFIG.commentBadges || {};
    PORTAL_CONFIG.commentBadges.enabled = disc.comment_badges.enabled;
  }

  const ann = yaml.announcements && typeof yaml.announcements === 'object' ? yaml.announcements : {};
  PORTAL_CONFIG.releaseAnnouncements = PORTAL_CONFIG.releaseAnnouncements || {};
  const annCategory = pickString(ann.category);
  if (annCategory) PORTAL_CONFIG.releaseAnnouncements.category = annCategory;
  if (Number.isFinite(Number(ann.limit)) && Number(ann.limit) > 0) {
    PORTAL_CONFIG.releaseAnnouncements.limit = Number(ann.limit);
  }

  if (Number.isFinite(Number(yaml.site?.cache_ttl_ms)) && Number(yaml.site.cache_ttl_ms) > 0) {
    PORTAL_CONFIG.cacheTtlMs = Number(yaml.site.cache_ttl_ms);
  }

  const catalog = yaml.catalog && typeof yaml.catalog === 'object' ? yaml.catalog : {};
  if (Array.isArray(catalog.excluded_repos) && catalog.excluded_repos.length) {
    PORTAL_CONFIG.excludedRepos = catalog.excluded_repos.map(String);
  }
  if (Array.isArray(catalog.excluded_health_hosts) && catalog.excluded_health_hosts.length) {
    PORTAL_CONFIG.excludedHealthHosts = catalog.excluded_health_hosts.map(String);
  }
  if (catalog.repos && typeof catalog.repos === 'object' && Object.keys(catalog.repos).length) {
    const converted = {};
    for (const [name, meta] of Object.entries(catalog.repos)) {
      if (!meta || typeof meta !== 'object') continue;
      const out = {};
      const str = (key, yamlKey) => {
        const v = pickString(meta[yamlKey]);
        if (v) out[key] = v;
      };
      str('displayName', 'display_name');
      str('fallbackDescription', 'fallback_description');
      str('docsTitle', 'docs_title');
      str('docsUrl', 'docs_url');
      str('icon', 'icon');
      str('iconLight', 'icon_light');
      str('previewImage', 'preview_image');
      str('previewImageLight', 'preview_image_light');
      str('category', 'category');
      if (typeof meta.featured === 'boolean') out.featured = meta.featured;
      if (Array.isArray(meta.platforms)) out.platforms = meta.platforms.map(String);
      if (Array.isArray(meta.topics)) out.topics = meta.topics.map(String);
      converted[name] = out;
    }
    if (Object.keys(converted).length) PORTAL_CONFIG.repoMeta = converted;
  }
}

export async function loadSiteConfig() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const generated = await import('./site-config.generated.js');
      applyConfig(generated.SITE_CONFIG_OVERRIDES);
    } catch {
      // No build-time generated overrides (unbuilt source tree):
      // PORTAL_CONFIG stays empty — there are no hub-side defaults;
      // build the site so _config.yml values are generated in.
    }
    return PORTAL_CONFIG;
  })();
  return loadPromise;
}
