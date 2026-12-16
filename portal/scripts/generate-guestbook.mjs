/**
 * HELIX Origin discussions generator (site-side).
 *
 * Fetches the org's discussion threads via GraphQL with the elevated
 * PAT_TOKEN and writes data/discussions.json for the portal to render:
 *   - announcements: the standing purpose threads (Releases / Docs /
 *                    General) in the Announcements GitHub category;
 *                    the site displays only the newest comment
 *                    across them, read-only
 *   - qa / general:  every thread in the Q&A / General primary
 *                    categories, each classified into a topic
 *                    subcategory (Primary > Sub > Thread model)
 * There is no single catch-all guestbook thread anymore: comments go
 * to the correct discussion by construction. (The legacy Guestbook
 * thread remains on GitHub with its comments; it is only consulted by
 * the announcer for dedupe of pre-routing announcements.)
 * Thread routing is config-driven (PORTAL_CONFIG.discussionThreads) so
 * comments land in the correct discussion by construction.
 * Each comment's author role is resolved server-side to their highest
 * ACTUAL role/group (org membership role -> org teams -> repo
 * permission -> association) and rendered by the portal as a header
 * pill. Nothing hardcoded; no role = no pill. Legacy synced badge
 * blockquotes are stripped from displayed bodies, and --clean-bodies
 * also removes them from the live comments on GitHub.
 *
 * Usage:
 *   node scripts/generate-guestbook.mjs                  # write data/discussions.json
 *   node scripts/generate-guestbook.mjs --clean-bodies   # also strip badge lines on GitHub
 *   node scripts/generate-guestbook.mjs --dry-run        # report only, write nothing
 *
 * data/discussions.json is generated at deploy time and gitignored,
 * exactly like data/status.json. Thread routing is deterministic:
 * every thread in the Q&A/General primaries is collected and
 * topic-classified; announcement purpose threads are found by
 * exact title (Releases/Docs/General) in Announcements.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORTAL_CONFIG } from '../assets/js/site-config.js';
import { applySiteConfig } from './lib/portal-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// _config.yml is authoritative for org/discussions/features config.
applySiteConfig(ROOT);
const OUT_FILE = path.join(ROOT, 'data', 'discussions.json');
const DRY_RUN = process.argv.includes('--dry-run');
const CLEAN_BODIES = process.argv.includes('--clean-bodies') && !DRY_RUN;

const TOKEN = process.env.GH_TOKEN || process.env.PAT_TOKEN || process.env.GITHUB_TOKEN || '';
const API_BASE = 'https://api.github.com';
const ORG = PORTAL_CONFIG.orgLogin;
const [DISCUSSIONS_OWNER, DISCUSSIONS_REPO] = String(PORTAL_CONFIG.giscus.repo).split('/');
const ANNOUNCEMENTS_CATEGORY =
  (PORTAL_CONFIG.releaseAnnouncements && PORTAL_CONFIG.releaseAnnouncements.category) || 'Announcements';
const ANNOUNCEMENTS_LIMIT =
  (PORTAL_CONFIG.releaseAnnouncements && PORTAL_CONFIG.releaseAnnouncements.limit) || 20;

if (PORTAL_CONFIG.commentBadges && PORTAL_CONFIG.commentBadges.enabled === false) {
  console.log('Discussion generation disabled in config (commentBadges.enabled=false).');
  process.exit(0);
}
if (PORTAL_CONFIG.features?.discussions === false) {
  console.log('Discussions disabled in _config.yml (features.discussions=false). Nothing to generate.');
  process.exit(0);
}
if (!TOKEN) {
  console.error('No token available. Set GH_TOKEN / PAT_TOKEN / GITHUB_TOKEN.');
  process.exit(1);
}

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
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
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

async function ghRest(url) {
  const res = await fetchWithRetry(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'HELIX-Origin-Portal-Discussions/1.0',
      Authorization: `Bearer ${TOKEN}`,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} for ${url}`);
  return res.json();
}

async function ghGraphQL(query, variables = {}) {
  const res = await fetchWithRetry(`${API_BASE}/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'HELIX-Origin-Portal-Discussions/1.0',
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.errors) {
    const detail = (payload.errors || []).map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    if (payload.data) {
      // Partial data with errors: warn and use what returned rather
      // than discarding the whole generation.
      console.warn(`WARN: GraphQL partial errors (${detail}) — using returned data.`);
      return payload.data;
    }
    throw new Error(`GitHub GraphQL error: ${detail}`);
  }
  return payload.data;
}

function teamRank(name) {
  if (/administrator/i.test(name)) return 95;
  if (/maintainer/i.test(name)) return 78;
  if (/moderator/i.test(name)) return 65;
  if (/contributor/i.test(name)) return 35;
  return 55;
}

let teamsCache = null;
async function listOrgTeams() {
  if (teamsCache) return teamsCache;
  try {
    teamsCache = [];
    for (let page = 1; ; page++) {
      const batch = await ghRest(
        `${API_BASE}/orgs/${encodeURIComponent(ORG)}/teams?per_page=100&page=${page}`
      );
      teamsCache.push(...(batch || []));
      if (!batch || batch.length < 100) break;
    }
  } catch (err) {
    console.error(`WARN: could not list org teams (${err.message}); continuing without team roles.`);
    teamsCache = [];
  }
  return teamsCache;
}

// Batched team membership: list each team's members ONCE into a
// login → [{rank,label}] map, instead of one REST probe per
// author per team. Returns null on any listing failure so callers
// fall back to the per-login probe path.
let teamMembersPromise = null;
let roleLookupFailures = 0;
function noteRoleFailure(err) {
  roleLookupFailures++;
  return null;
}

async function buildTeamMembersMap() {
  const map = new Map();
  for (const team of await listOrgTeams()) {
    for (let page = 1; ; page++) {
      const members = await ghRest(
        `${API_BASE}/orgs/${encodeURIComponent(ORG)}/teams/${encodeURIComponent(team.slug)}/members?per_page=100&page=${page}`
      );
      for (const m of members || []) {
        const login = String(m.login || '').toLowerCase();
        if (!login) continue;
        if (!map.has(login)) map.set(login, []);
        map.get(login).push({ rank: teamRank(team.name), label: team.name });
      }
      if (!members || members.length < 100) break;
    }
  }
  return map;
}

async function teamCandidatesFor(login) {
  if (!teamMembersPromise) {
    teamMembersPromise = buildTeamMembersMap().catch((err) => {
      console.warn(`WARN: batched team member listing failed (${err.message}); falling back to per-author probes.`);
      return null;
    });
  }
  const map = await teamMembersPromise;
  if (map) return map.get(String(login).toLowerCase()) || [];
  const out = [];
  for (const team of await listOrgTeams()) {
    const tm = await ghRest(
      `${API_BASE}/orgs/${encodeURIComponent(ORG)}/teams/${encodeURIComponent(team.slug)}/memberships/${encodeURIComponent(login)}`
    ).catch(noteRoleFailure);
    if (tm?.state === 'active') out.push({ rank: teamRank(team.name), label: team.name });
  }
  return out;
}

/** Highest actual role/group label for a login, or null when they hold none. */
async function resolveHighestRole(login, authorAssociation) {
  const candidates = [];
  const add = (rank, label) => candidates.push({ rank, label });

  const membership = await ghRest(
    `${API_BASE}/orgs/${encodeURIComponent(ORG)}/memberships/${encodeURIComponent(login)}`
  ).catch(noteRoleFailure);
  if (membership?.role === 'admin') add(100, 'Admin');
  else if (membership?.role === 'member') add(60, 'Member');

  for (const cand of await teamCandidatesFor(login)) add(cand.rank, cand.label);

  const perm = await ghRest(
    `${API_BASE}/repos/${encodeURIComponent(DISCUSSIONS_OWNER)}/${encodeURIComponent(DISCUSSIONS_REPO)}/collaborators/${encodeURIComponent(login)}/permission`
  ).catch(noteRoleFailure);
  const permMap = {
    admin: [100, 'Admin'],
    maintain: [80, 'Maintainer'],
    write: [50, 'Write'],
    triage: [45, 'Triage'],
    read: [40, 'Read'],
  };
  if (perm?.permission && permMap[perm.permission]) add(...permMap[perm.permission]);

  if (authorAssociation === 'OWNER') add(100, 'Owner');
  else if (authorAssociation === 'COLLABORATOR') add(45, 'Collaborator');
  else if (authorAssociation === 'MEMBER' && !membership) add(60, 'Member');

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.rank - a.rank);
  return candidates[0].label;
}

/** Remove a legacy synced badge block (marker line + badge blockquote line) from raw markdown. */
function stripBadgeFromBody(body) {
  const lines = String(body).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^<!-- helix-role-badge:(?!off)[a-z0-9-]+ -->$/.test(lines[i].trim())) {
      if (i + 1 < lines.length && /^>\s*.*HELIX/.test(lines[i + 1].trim())) i += 1;
      continue;
    }
    out.push(lines[i]);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Remove ALL badge blockquote elements from GitHub-rendered HTML. */
function stripBadgeFromHtml(html) {
  return String(html).replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/g, (whole, inner) =>
    /HELIX Origin/.test(inner) ? '' : whole
  );
}

async function fetchDiscussionList() {
  const query = `
    query($owner: String!, $name: String!, $cursor: String) {
      repository(owner: $owner, name: $name) {
        discussions(first: 100, after: $cursor, orderBy: { field: CREATED_AT, direction: ASC }) {
          pageInfo { hasNextPage endCursor }
          nodes { id number title url body bodyHTML createdAt category { id name slug } }
        }
      }
    }`;
  const all = [];
  let cursor = null;
  for (;;) {
    const data = await ghGraphQL(query, { owner: DISCUSSIONS_OWNER, name: DISCUSSIONS_REPO, cursor });
    const conn = data?.repository?.discussions;
    all.push(...(conn?.nodes || []));
    if (!conn?.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  return all;
}

async function fetchComments(discussionId) {
  const query = `
    query($id: ID!, $cursor: String) {
      node(id: $id) {
        ... on Discussion {
          comments(first: 100, after: $cursor) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id url body bodyHTML createdAt authorAssociation upvoteCount
              author { login url avatarUrl }
              replies(first: 100) {
                pageInfo { hasNextPage endCursor }
                nodes {
                  id url body bodyHTML createdAt authorAssociation upvoteCount
                  author { login url avatarUrl }
                }
              }
            }
          }
        }
      }
    }`;
  const comments = [];
  let cursor = null;
  for (;;) {
    const data = await ghGraphQL(query, { id: discussionId, cursor });
    const conn = data?.node?.comments;
    comments.push(...(conn?.nodes || []));
    if (!conn?.pageInfo?.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  // Replies beyond the first 100 per comment (previously dropped).
  for (const c of comments) {
    if (!c.replies?.pageInfo?.hasNextPage) continue;
    const rest = [];
    let replyCursor = c.replies.pageInfo.endCursor;
    for (;;) {
      const data = await ghGraphQL(
        `query($id: ID!, $cursor: String) {
          node(id: $id) {
            ... on DiscussionComment {
              replies(first: 100, after: $cursor) {
                pageInfo { hasNextPage endCursor }
                nodes {
                  id url body bodyHTML createdAt authorAssociation upvoteCount
                  author { login url avatarUrl }
                }
              }
            }
          }
        }`,
        { id: c.id, cursor: replyCursor }
      );
      const conn = data?.node?.replies;
      rest.push(...(conn?.nodes || []));
      if (!conn?.pageInfo?.hasNextPage) break;
      replyCursor = conn.pageInfo.endCursor;
    }
    c.replies = { nodes: [...(c.replies.nodes || []), ...rest] };
  }
  return comments;
}

async function cleanCommentBody(comment) {
  const mutation = `
    mutation($id: ID!, $body: String!) {
      updateDiscussionComment(input: { commentId: $id, body: $body }) {
        comment { id url }
      }
    }`;
  await ghGraphQL(mutation, { id: comment.id, body: stripBadgeFromBody(comment.body) });
}

const roleCache = new Map();
async function resolveRole(login, assoc) {
  const key = `${login}|${assoc}`;
  if (!roleCache.has(key)) roleCache.set(key, login ? await resolveHighestRole(login, assoc) : null);
  return roleCache.get(key);
}

let cleanedCount = 0;
async function shapeComment(c) {
  const login = String(c.author?.login || '');
  const optedOut = String(c.body || '').includes('<!-- helix-role-badge:off -->');
  const role = optedOut ? null : await resolveRole(login, c.authorAssociation);
  if (CLEAN_BODIES && !optedOut && /helix-role-badge:(?!off)/.test(String(c.body || ''))) {
    await cleanCommentBody(c);
    cleanedCount += 1;
    console.log(`CLEANED badge lines: ${c.url}`);
  }
  return {
    id: c.id,
    author: { login, url: c.author?.url || '', avatarUrl: c.author?.avatarUrl || '' },
    role,
    association: c.authorAssociation || null,
    bodyHTML: stripBadgeFromHtml(String(c.bodyHTML || '')),
    createdAt: c.createdAt || null,
    url: c.url || '',
    upvotes: c.upvoteCount || 0,
    replies: [],
  };
}

function htmlToExcerpt(html, max = 160) {
  const text = String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const TOPIC_PREFIX_MAP = [
  [/^\s*\[.*(troubleshoot|bug|crash|error).*\]/i, 'Troubleshooting'],
  [/^\s*\[.*(feature|request|suggestion|idea).*\]/i, 'Feature Requests'],
  [/^\s*\[.*(help|support|question|how).*\]/i, 'Help & Support'],
];

/** Topic subcategory for Q&A/General threads (Primary > Sub > Thread
 *  model): explicit [prefix] in the title wins, then keyword match
 *  against the TITLE only (config discussionTopics), else the
 *  General fallback. Title-only keeps seeded boilerplate bodies
 *  from misclassifying threads (the single seeded Q&A thread
 *  land in the General topic). */
function classifyTopic(summary) {
  const title = String(summary.title || '');
  for (const [re, topic] of TOPIC_PREFIX_MAP) {
    if (re.test(title)) return topic;
  }
  const topics = (PORTAL_CONFIG.discussionTopics || []).filter((t) => t && t.name && t.name !== 'General');
  if (topics.length) {
    const haystack = title.toLowerCase();
    for (const t of topics) {
      const keywords = (t.keywords || []).map((k) => String(k).toLowerCase()).filter(Boolean);
      if (keywords.some((k) => haystack.includes(k))) return t.name;
    }
    return 'General';
  }
  return 'General';
}

/** Site-side announcement purpose (GitHub categories have no
 *  subcategories; the org categories are Announcements, General,
 *  Ideas, Polls, Q&A, Show and tell). Announcements are three
 *  standing purpose THREADS — Releases, Docs, General — that
 *  receive comments per eligible update, so purpose is keyed to
 *  the thread title first, then announcer markers for legacy
 *  per-release threads. */
function classifyAnnouncementPurpose(summary) {
  const body = String(summary.body || '');
  const title = String(summary.title || '');
  if (/^\s*releases?\s*$/i.test(title)) return 'Releases';
  if (/^\s*(docs|documentation)\b/i.test(title)) return 'Docs';
  if (/^\s*general\b/i.test(title)) return 'General';
  if (body.includes('helix-release-announce:')) return 'Releases';
  if (body.includes('helix-docs-announce:')) return 'Docs';
  if (body.includes('helix-news-announce:')) return 'General';
  return 'General';
}

async function shapeThread(summary) {
  const comments = await fetchComments(summary.id);
  const shaped = [];
  for (const c of comments) {
    const item = await shapeComment(c);
    for (const r of c.replies?.nodes || []) {
      item.replies.push(await shapeComment(r));
    }
    shaped.push(item);
  }
  const flat = shaped.flatMap((c) => [c, ...c.replies]);
  const last = flat[flat.length - 1] || null;
  return {
    number: summary.number,
    title: summary.title,
    url: summary.url,
    category: summary.category?.name || null,
    categoryId: summary.category?.id || null,
    categorySlug: summary.category?.slug || null,
    seeded: (PORTAL_CONFIG.seededThreads || []).some(
      (s) =>
        String(s.category || '').toLowerCase() === String(summary.category?.name || '').toLowerCase() &&
        s.title === summary.title
    ),
    bodyHTML: stripBadgeFromHtml(String(summary.bodyHTML || '')),
    // Site-side purpose subcategory for Announcements threads
    // (Releases/Documentation/News/General); for other primaries
    // purpose is the GitHub category name itself.
    purpose:
      String(summary.category?.name || '') === 'Announcements'
        ? classifyAnnouncementPurpose(summary)
        : summary.category?.name || null,
    topic: classifyTopic(summary),
    createdAt: summary.createdAt || null,
    commentCount: flat.length,
    latestComment: last
      ? {
          author: last.author.login,
          role: last.role,
          excerpt: htmlToExcerpt(last.bodyHTML),
          createdAt: last.createdAt,
          url: last.url,
        }
      : null,
    comments: shaped,
  };
}

async function main() {
  const all = await fetchDiscussionList();
  const threadDefs =
    PORTAL_CONFIG.discussionThreads && PORTAL_CONFIG.discussionThreads.length
      ? PORTAL_CONFIG.discussionThreads
      : [
          {
            key: 'announcements',
            category: ANNOUNCEMENTS_CATEGORY,
            listAll: true,
            limit: ANNOUNCEMENTS_LIMIT,
          },
          { key: 'qa', category: 'Q&A', listAll: true, limit: 50 },
          { key: 'general', category: 'General', listAll: true, limit: 50 },
        ];

  const threads = {};
  for (const def of threadDefs) {
    if (def.perProject) {
      const qaThreads = [];
      for (const [repoKey, meta] of Object.entries(PORTAL_CONFIG.repoMeta || {})) {
        const wantedTitle = `${meta.displayName} — Q&A`;
        const found = all.find(
          (d) =>
            d.title === wantedTitle &&
            String(d.category?.name || '').toLowerCase() === String(def.category).toLowerCase()
        );
        if (!found) {
          console.log(`WARN: Q&A thread "${wantedTitle}" not found yet (seed pending) — skipping ${repoKey}.`);
          continue;
        }
        qaThreads.push({ project: repoKey, projectName: meta.displayName, ...(await shapeThread(found)) });
      }
      threads[def.key] = qaThreads;
      console.log(`Thread group ${def.key} (${def.category}): ${qaThreads.length} thread(s)`);
      continue;
    }

    if (def.listAll) {
      // Announcement subcategories are real GitHub categories
      // (def.categories, e.g. Releases/Documentation/Announcements);
      // the site displays only the latest thread across all of them.
      const wantedCategories = new Set(
        (def.categories && def.categories.length ? def.categories : [def.category])
          .filter(Boolean)
          .map((c) => String(c).toLowerCase())
      );
      const filtered = all.filter((d) =>
        wantedCategories.has(String(d.category?.name || '').toLowerCase())
      );
      // Mandatory threads (seeded explainers + standing purpose
      // threads) are ALWAYS kept, then newest-first fills the rest
      // of the limit. Previously slice(-limit) could push the
      // oldest purpose threads out once enough newer discussions
      // existed, silently emptying the notifications dropdown.
      const limit = def.limit || ANNOUNCEMENTS_LIMIT;
      const seeded = PORTAL_CONFIG.seededThreads || [];
      const isSeeded = (d) =>
        seeded.some(
          (s) => wantedCategories.has(String(s.category || '').toLowerCase()) && s.title === d.title
        );
      const mandatory = filtered.filter(isSeeded);
      if (mandatory.length > limit) {
        console.warn(`WARN: ${mandatory.length} seeded/purpose threads exceed limit ${limit} for ${def.key} — keeping all mandatory threads.`);
      }
      const rest = filtered.filter((d) => !isSeeded(d));
      const room = Math.max(0, limit - mandatory.length);
      const summaries = [...mandatory, ...rest.slice(-room)].sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      );
      const shaped = [];
      for (const s of summaries) {
        shaped.push(await shapeThread(s));
      }
      threads[def.key] = shaped;
      console.log(
        `Thread group ${def.key} (${[...wantedCategories].join(', ')}): ${shaped.length} thread(s)`
      );
      continue;
    }

    const summary = all.find(
      (d) =>
        d.title === def.title &&
        String(d.category?.name || '').toLowerCase() === String(def.category).toLowerCase()
    );
    if (!summary) {
      throw new Error(
        `Thread "${def.title}" (${def.category}) not found on ${PORTAL_CONFIG.giscus.repo}. Refusing to guess or create a duplicate.`
      );
    }
    threads[def.key] = await shapeThread(summary);
    console.log(`Thread ${def.key}: #${summary.number} "${summary.title}" (${summary.category?.name})`);
  }

  if (roleLookupFailures) {
    console.warn(
      `WARN: ${roleLookupFailures} role lookup(s) failed — some role pills may be missing or wrong (check PAT_TOKEN scopes / rate limits).`
    );
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    threads,
  };

  if (DRY_RUN) {
    console.log(`[dry-run] Would write ${OUT_FILE} (${Object.keys(threads).join(', ')}). Nothing written.`);
  } else {
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    console.log(
      `Wrote data/discussions.json (${cleanedCount} bod${cleanedCount === 1 ? 'y' : 'ies'} cleaned).`
    );
  }
}

main().catch((err) => {
  console.error(err);
  if (DRY_RUN) process.exit(1);
  // Degrade instead of blocking the deploy (see update-status.mjs):
  // keep the last valid snapshot when present, else write a minimal
  // valid payload so the portal builds and its live fallbacks apply.
  console.log(`::warning::discussions generation failed (${err.message}) — degrading instead of blocking the deploy.`);
  try {
    if (fs.existsSync(OUT_FILE)) {
      const existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
      if (existing && existing.threads) {
        console.log('::warning::Keeping existing data/discussions.json snapshot.');
        process.exit(0);
      }
    }
    fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
    fs.writeFileSync(
      OUT_FILE,
      `${JSON.stringify(
        { generatedAt: new Date().toISOString(), threads: { announcements: [], qa: [], general: [] }, degraded: true },
        null,
        2
      )}\n`,
      'utf8'
    );
    console.log('::warning::Wrote minimal degraded data/discussions.json.');
  } catch (writeErr) {
    console.error(writeErr);
    process.exit(1);
  }
});
