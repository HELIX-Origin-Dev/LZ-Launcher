// Shared site-config loader for the Node generator scripts.
// Applies portal/_config.yml values (features + discussions host
// config + identity) into PORTAL_CONFIG (assets/js/site-config.js,
// which starts empty — there are no defaults) — the same merge the
// browser applies from the build-generated site-config module.
// Keep the two merges in sync when adding config sections.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PORTAL_CONFIG } from '../../assets/js/site-config.js';

const require = createRequire(import.meta.url);
const yaml = require('../../assets/js/vendor/js-yaml.min.js');

function pickString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function applySiteConfig(rootDir) {
  let cfg;
  try {
    cfg = yaml.load(fs.readFileSync(path.join(rootDir, '_config.yml'), 'utf8'));
  } catch {
    return PORTAL_CONFIG; // defaults unchanged
  }
  if (!cfg || typeof cfg !== 'object') return PORTAL_CONFIG;

  const orgLogin = pickString(cfg.org?.login);
  if (orgLogin) PORTAL_CONFIG.orgLogin = orgLogin;
  const orgDisplayName = pickString(cfg.org?.display_name);
  if (orgDisplayName) PORTAL_CONFIG.orgDisplayName = orgDisplayName;

  const portal = cfg.portal || {};
  const domain = pickString(portal.domain);
  if (domain) PORTAL_CONFIG.portalDomain = domain;
  const healthWorkerUrl = pickString(portal.health_worker_url);
  if (healthWorkerUrl) PORTAL_CONFIG.healthWorkerUrl = healthWorkerUrl;
  const healthDashboardUrl = pickString(portal.health_dashboard_url);
  if (healthDashboardUrl) PORTAL_CONFIG.healthDashboardUrl = healthDashboardUrl;
  const wildcardDocsBase = pickString(portal.wildcard_docs_base);
  if (wildcardDocsBase) PORTAL_CONFIG.wildcardDocsBase = wildcardDocsBase;

  // Feature toggles (all default true when absent).
  const features = cfg.features && typeof cfg.features === 'object' ? cfg.features : {};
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

  // Discussions host + giscus identity.
  const disc = cfg.discussions && typeof cfg.discussions === 'object' ? cfg.discussions : {};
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

  // Announcer settings (on/off lives in features.announcements).
  const ann = cfg.announcements && typeof cfg.announcements === 'object' ? cfg.announcements : {};
  PORTAL_CONFIG.releaseAnnouncements = PORTAL_CONFIG.releaseAnnouncements || {};
  const annCategory = pickString(ann.category);
  if (annCategory) PORTAL_CONFIG.releaseAnnouncements.category = annCategory;
  if (Number.isFinite(Number(ann.limit)) && Number(ann.limit) > 0) {
    PORTAL_CONFIG.releaseAnnouncements.limit = Number(ann.limit);
  }

  // Misc site settings.
  if (Number.isFinite(Number(cfg.site?.cache_ttl_ms)) && Number(cfg.site.cache_ttl_ms) > 0) {
    PORTAL_CONFIG.cacheTtlMs = Number(cfg.site.cache_ttl_ms);
  }

  // Repository catalog curation (repoMeta) + exclusion lists.
  const catalog = cfg.catalog && typeof cfg.catalog === 'object' ? cfg.catalog : {};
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
      str('abbreviation', 'abbreviation');
      if (typeof meta.featured === 'boolean') out.featured = meta.featured;
      if (Array.isArray(meta.platforms)) out.platforms = meta.platforms.map(String);
      if (Array.isArray(meta.topics)) out.topics = meta.topics.map(String);
      converted[name] = out;
    }
    if (Object.keys(converted).length) PORTAL_CONFIG.repoMeta = converted;
  }

  return PORTAL_CONFIG;
}
