/**
 * Default configuration (fallback values only).
 *
 * `_config.yml` at the site root is the authoritative configuration
 * source: identity (`org:`, `portal:`), feature toggles (`features:`),
 * discussions host/giscus identity (`discussions:`), announcer
 * settings (`announcements:`), catalog curation (`catalog:` incl.
 * `repoMeta` equivalents under `catalog.repos`), and `site:` misc
 * settings are extracted at build time and merged over these
 * defaults (browser: assets/js/site-config.js; Node generators:
 * scripts/lib/portal-config.mjs). Configure your site in
 * _config.yml — edit this file only to change the shipped DEFAULTS.
 */

export const PORTAL_CONFIG = {
  orgLogin: '',
  orgDisplayName: '',
  portalDomain: '',
  healthWorkerUrl: '',
  healthDashboardUrl: '',
  wildcardDocsBase: '',
  cacheTtlMs: 5 * 60 * 1000, // 5-minute client-side cache for live GitHub API calls

  // Feature toggles (all default on; _config.yml `features:` wins).
  features: {
    discussions: true,
    announcements: true,
    repo_catalog: true,
    domain_health: true,
  },

  // Meta repositories automatically hidden from the public project
  // catalog & CI matrix (site override: catalog.excluded_repos).
  excludedRepos: ['.github'],

  // Portal hostnames excluded from the Domain Health table
  // (site override: catalog.excluded_health_hosts).
  excludedHealthHosts: [],

  // Giscus = GitHub login + posting transport ONLY. Defaults are
  // inert placeholders; the real repo/category IDs come from
  // _config.yml `discussions:` (see PORTAL_CONFIG overrides there).
  giscus: {
    repo: '',
    repoId: '',
    category: 'General',
    categoryId: '',
    mapping: 'specific',
    term: 'Instructions',
    strict: '1',
    reactionsEnabled: '1',
    emitMetadata: '0',
    inputPosition: 'top',
    lang: 'en',
  },

  // Announcement purpose threads (Releases/Docs/General in the
  // Announcements category) receive comments per eligible update.
  // Site override: _config.yml `announcements:` + features.announcements.
  releaseAnnouncements: {
    enabled: true,
    category: 'Announcements',
    limit: 20,
  },

  // Discussion model defaults (Primary > Sub > Thread): site
  // overrides live under _config.yml `discussions:` (threads/topics/
  // seeded_threads).
  discussionThreads: [
    { key: 'announcements', category: 'Announcements', listAll: true, limit: 20 },
    { key: 'qa', category: 'Q&A', listAll: true, limit: 50 },
    { key: 'general', category: 'General', listAll: true, limit: 50 },
  ],

  discussionTopics: [
    {
      name: 'Help & Support',
      keywords: ['help', 'support', 'how to', 'how do', 'question', 'install', 'setup', 'getting started', 'guide'],
    },
    {
      name: 'Troubleshooting',
      keywords: ['troubleshoot', 'bug', 'crash', 'error', 'broken', 'failed', 'failure', 'problem', 'issue', 'fix'],
    },
    {
      name: 'Feature Requests',
      keywords: ['feature request', 'feature', 'suggestion', 'idea', 'enhancement', 'roadmap', 'request'],
    },
  ],

  seededThreads: [
    { category: 'Q&A', title: 'Instructions' },
    { category: 'General', title: 'Instructions' },
    { category: 'Ideas', title: 'Instructions' },
    { category: 'Polls', title: 'Instructions' },
    { category: 'Show and tell', title: 'Instructions' },
    { category: 'Announcements', title: 'Releases' },
    { category: 'Announcements', title: 'Docs' },
    { category: 'Announcements', title: 'General' },
  ],

  // Discussion role badges (server-resolved actual roles, rendered
  // as header pills; site override: discussions.comment_badges).
  commentBadges: {
    enabled: true,
  },

  // Per-repository curation defaults to none: every repo is
  // discovered automatically. Site overrides: _config.yml
  // `catalog.repos` (display_name, featured, category,
  // fallback_description, docs_title, docs_url, icon, preview_image,
  // platforms, topics per repo).
  repoMeta: {},
};

export const LANGUAGE_COLORS = {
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
