/**
 * HELIX Origin release announcer (standard: hub discussion routing).
 *
 * Announcement purpose threads: three standing threads in the
 * Announcements category — "Releases", "Docs", "General" (seeded by
 * the .github repo's seed workflow; created on demand if missing).
 * Eligible updates simply add COMMENTS to the matching thread:
 * releases -> Releases, docs pushes -> Docs, manual eligible
 * updates -> General. The portal surfaces the newest announcement
 * comments across those threads in the header notifications bell
 * and links release cards to the Releases thread.
 *
 * For every active org repo that is not excluded in assets/js/config.js,
 * fetch its latest stable (non-draft, non-prerelease) GitHub release
 * and comment it into the Releases thread, unless already announced.
 *
 * Dedupe is marker/URL based, so re-runs are idempotent: a release
 * is skipped when its announcement marker or URL already appears in
 * the Releases thread (or a legacy per-release announcement thread,
 * or any legacy Guestbook comment). Drafts and prereleases are
 * never announced. On the first run each project's current latest
 * stable release gets one comment, except releases previously
 * announced in the legacy guestbook (deduped).
 *
 * Usage:
 *   node scripts/announce-releases.mjs            # announce missing releases
 *   node scripts/announce-releases.mjs --dry-run  # report only, post nothing
 *
 * Requires a token (GH_TOKEN / PAT_TOKEN / GITHUB_TOKEN) that can write
 * Discussions comments in HELIX-Origin-Dev/.github. In CI the hub repo's
 * PAT_TOKEN secret provides this; never commit tokens.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORTAL_CONFIG } from '../assets/js/config.js';
import { applySiteConfig } from './lib/portal-config.mjs';

const DRY_RUN = process.argv.includes('--dry-run');
// Modes (env ANNOUNCE_MODE):
//  - release (default): comment latest stable release per org repo
//    into the Releases purpose thread. Targeted via ANNOUNCE_REPO
//    (+ optional ANNOUNCE_TAG) for per-repo release workflows;
//    scheduled runs announce all repos.
//  - docs: comment into the Docs purpose thread per docs push
//    (ANNOUNCE_REPO / ANNOUNCE_SHA / ANNOUNCE_MESSAGE / ANNOUNCE_URL).
//  - news: manual eligible-update comment into the General purpose
//    thread (ANNOUNCE_TITLE / ANNOUNCE_BODY / ANNOUNCE_ID).
// GitHub categories are exactly Announcements/General/Ideas/Polls/
// Q&A/Show and tell; Releases/Docs/General are standing purpose
// THREADS within Announcements receiving comments. All modes
// dedupe against existing comments (announcement markers).
const MODE = String(process.env.ANNOUNCE_MODE || 'release').toLowerCase();
const ONLY_REPO = String(process.env.ANNOUNCE_REPO || '').trim();
const ONLY_TAG = String(process.env.ANNOUNCE_TAG || '').trim();
const TOKEN = process.env.GH_TOKEN || process.env.PAT_TOKEN || process.env.GITHUB_TOKEN || '';
const API_BASE = 'https://api.github.com';
// _config.yml is authoritative for org/discussions/features config.
applySiteConfig(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const ORG = PORTAL_CONFIG.orgLogin;
const EXCLUDED = new Set(PORTAL_CONFIG.excludedRepos.map((r) => r.toLowerCase()));
const SUMMARY_MAX = 220;

if (PORTAL_CONFIG.releaseAnnouncements && PORTAL_CONFIG.releaseAnnouncements.enabled === false) {
  console.log('Release announcements disabled in config (releaseAnnouncements.enabled=false). Nothing to do.');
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

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (const ch of String(str)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

async function ghRest(url) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'HELIX-Origin-Portal-Announcer/1.0',
    Authorization: `Bearer ${TOKEN}`,
  };
  const res = await fetchWithRetry(url, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} for ${url}`);
  return res.json();
}

async function ghGraphQL(query, variables = {}) {
  const res = await fetchWithRetry(`${API_BASE}/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'HELIX-Origin-Portal-Announcer/1.0',
      Authorization: `Bearer ${TOKEN}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.errors) {
    const detail = (payload.errors || []).map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    if (payload.data) {
      console.warn(`WARN: GraphQL partial errors (${detail}) — using returned data.`);
      return payload.data;
    }
    throw new Error(`GitHub GraphQL error: ${detail}`);
  }
  return payload.data;
}

function extractSummary(body) {
  if (!body) return '';
  const lines = String(body).split(/\r?\n/).map((l) => l.trim());
  // Prefer the release body's blockquote summary (Electron release notes format).
  const quote = lines.find((l) => l.startsWith('>') && l.replace(/^>\s*/, '').length > 10);
  let text = quote ? quote.replace(/^>\s*/, '') : '';
  if (!text) {
    // Fallback: first prose line that is not a heading, table, hr, or changelog-only line.
    text =
      lines.find(
        (l) =>
          l.length > 20 &&
          !l.startsWith('#') &&
          !l.startsWith('|') &&
          !l.startsWith('---') &&
          !l.startsWith('**Full Changelog**') &&
          !l.startsWith('<!--')
      ) || '';
  }
  text = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  if (text.length > SUMMARY_MAX) text = `${text.slice(0, SUMMARY_MAX - 1).trimEnd()}…`;
  return text;
}

/** First prose paragraph (up to ~600 chars) — announcements must
 *  always carry a proper summary, never a bare one-liner. */
function extractParagraph(body, max = 600) {
  const parts = [];
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (parts.length) break;
      continue;
    }
    if (
      line.startsWith('#') ||
      line.startsWith('|') ||
      line.startsWith('---') ||
      line.startsWith('<!--') ||
      line.startsWith('**Full Changelog**')
    ) {
      if (parts.length) break;
      continue;
    }
    parts.push(line.replace(/^>\s*/, ''));
    if (parts.join(' ').length >= max) break;
  }
  let text = parts.join(' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
  return text;
}

/** Up to 5 bullet highlights from the release body (concise detail). */
function extractHighlights(body, maxItems = 5) {
  const items = [];
  for (const raw of String(body || '').split(/\r?\n/)) {
    const match = raw.trim().match(/^[-*]\s+(.*)$/);
    if (!match) continue;
    const text = match[1].replace(/\*\*/g, '').trim();
    if (text.length < 8) continue;
    items.push(text.length > 160 ? `${text.slice(0, 159).trimEnd()}…` : text);
    if (items.length >= maxItems) break;
  }
  return items;
}

async function fetchAllDiscussions(owner, name) {
  const query = `
    query($owner: String!, $name: String!, $cursor: String) {
      repository(owner: $owner, name: $name) {
        discussions(first: 100, after: $cursor, orderBy: { field: CREATED_AT, direction: ASC }) {
          pageInfo { hasNextPage endCursor }
          nodes { id number title url body category { name } }
        }
      }
    }`;
  const all = [];
  let cursor = null;
  for (;;) {
    const data = await ghGraphQL(query, { owner, name, cursor });
    const conn = data?.repository?.discussions;
    for (const d of conn?.nodes || []) all.push(d);
    if (!conn?.pageInfo?.hasNextPage) return all;
    cursor = conn.pageInfo.endCursor;
  }
}

async function fetchDiscussionCommentBodies(discussionId) {
  const query = `
    query($id: ID!, $cursor: String) {
      node(id: $id) {
        ... on Discussion {
          comments(first: 100, after: $cursor) {
            pageInfo { hasNextPage endCursor }
            nodes { body }
          }
        }
      }
    }`;
  const bodies = [];
  let cursor = null;
  for (;;) {
    const data = await ghGraphQL(query, { id: discussionId, cursor });
    const conn = data?.node?.comments;
    for (const c of conn?.nodes || []) bodies.push(String(c.body || ''));
    if (!conn?.pageInfo?.hasNextPage) return bodies;
    cursor = conn.pageInfo.endCursor;
  }
}

function buildAnnouncementBody({ repoName, displayName, release }) {
  const marker = `<!-- helix-release-announce:${ORG}/${repoName}@${release.tagName} -->`;
  // Detailed but concise: a proper summary paragraph (blockquote
  // summary when present, else the first prose paragraph), then
  // up to five bullet highlights from the release body. A bare
  // one-liner is never enough.
  let summary = extractSummary(release.body);
  const paragraph = extractParagraph(release.body);
  if (!summary || summary.length < 120) {
    if (paragraph.length > summary.length) summary = paragraph;
  }
  if (!summary) summary = `${displayName} ${release.tagName} is now available.`;
  const highlights = extractHighlights(release.body);
  const assets = (release.assets || []).filter(
    (a) => !/builder-debug\.yml$|\.blockmap$|^latest.*\.yml$/i.test(a.name || '')
  );
  const totalDownloads = (release.assets || []).reduce((sum, a) => sum + (a.download_count || 0), 0);
  const releasedDate = (release.publishedAt || '').slice(0, 10);
  // No role badge in the body: the portal renders the author's highest
  // actual role/group as a header pill from generated discussion data
  // (scripts/generate-guestbook.mjs).
  const parts = [marker, `## 🚀 ${release.name} is out!`, '', summary];
  if (highlights.length) {
    parts.push('', '**Highlights:**', ...highlights.map((h) => `- ${h}`));
  }
  parts.push(
    '',
    `**Released:** ${releasedDate} · **Assets:** ${assets.length} · **Downloads:** ${totalDownloads}`,
    '',
    `👉 [View the release](${release.htmlUrl}) and grab the latest build.`
  );
  return parts.join('\n');
}

async function fetchRepositoryCategories(owner, name) {
  const data = await ghGraphQL(
    `query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        id
        discussionCategories(first: 50) { nodes { id name } }
      }
    }`,
    { owner, name }
  );
  return {
    repositoryId: data?.repository?.id || null,
    categories: data?.repository?.discussionCategories?.nodes || [],
  };
}

/** Standing announcement purpose threads (site-side subcategories
 *  within the Announcements GitHub category). Seeded by the
 *  .github repo's seed workflow; the announcer creates one on
 *  demand if missing. Eligible updates simply add COMMENTS to the
 *  matching thread — no new thread per release. */
const PURPOSE_THREADS = {
  releases: {
    title: 'Releases',
    intro: [
      '# Releases',
      '',
      'Release announcements for HELIX Origin projects are posted here as comments — one comment per stable release.',
      '',
      'The newest announcement across the purpose threads is also shown on the portal. Per-release download links live on each project\'s GitHub releases page.',
      '',
      '> Powered by GitHub Discussions in HELIX-Origin-Dev/.github.',
    ].join('\n'),
  },
  docs: {
    title: 'Docs',
    intro: [
      '# Docs',
      '',
      'Documentation update announcements are posted here as comments whenever a project\'s docs change.',
      '',
      '> Powered by GitHub Discussions in HELIX-Origin-Dev/.github.',
    ].join('\n'),
  },
  general: {
    title: 'General',
    intro: [
      '# General',
      '',
      'General HELIX Origin announcements are posted here as comments.',
      '',
      '> Powered by GitHub Discussions in HELIX-Origin-Dev/.github.',
    ].join('\n'),
  },
};

async function ensurePurposeThread({ owner, name, repositoryId, category, key, allDiscussions }) {
  const def = PURPOSE_THREADS[key];
  const found = (allDiscussions || []).find(
    (d) =>
      d.title === def.title &&
      String(d.category?.name || '').toLowerCase() === String(category.name).toLowerCase()
  );
  if (found) return found;
  if (DRY_RUN) {
    console.log(`WOULD CREATE purpose thread "${def.title}" in ${category.name}`);
    return null;
  }
  const mutation = `
    mutation($repositoryId: ID!, $categoryId: ID!, $title: String!, $body: String!) {
      createDiscussion(input: {
        repositoryId: $repositoryId,
        categoryId: $categoryId,
        title: $title,
        body: $body
      }) {
        discussion { id number title url }
      }
    }`;
  const data = await ghGraphQL(mutation, {
    repositoryId,
    categoryId: category.id,
    title: def.title,
    body: def.intro,
  });
  const created = data?.createDiscussion?.discussion;
  if (!created) {
    throw new Error(`createDiscussion returned no discussion for "${def.title}": ${JSON.stringify(data).slice(0, 300)}`);
  }
  console.log(`CREATED purpose thread "${def.title}" -> ${created.url}`);
  return created;
}

async function postPurposeComment(thread, body) {
  const mutation = `
    mutation($discussionId: ID!, $body: String!) {
      addDiscussionComment(input: { discussionId: $discussionId, body: $body }) {
        comment { url }
      }
    }`;
  const data = await ghGraphQL(mutation, { discussionId: thread.id, body });
  const comment = data?.addDiscussionComment?.comment;
  if (!comment) {
    throw new Error(`addDiscussionComment returned no comment: ${JSON.stringify(data).slice(0, 300)}`);
  }
  return comment;
}

/** Docs/news standalone announcements (event-driven from sender
 *  workflows in each project repo via workflow_dispatch inputs):
 *  adds a comment to the Docs (docs mode) or General (news mode)
 *  purpose thread in Announcements. */
async function announceStandalone() {
  const [discussionsOwner, discussionsRepo] = String(PORTAL_CONFIG.giscus.repo).split('/');
  const raConfig = PORTAL_CONFIG.releaseAnnouncements || {};
  const announcementsCategoryName = raConfig.category || 'Announcements';

  let purposeKey;
  let heading;
  let body;
  let marker;

  if (MODE === 'docs') {
    const repoName = ONLY_REPO;
    if (!repoName) throw new Error('docs mode requires ANNOUNCE_REPO.');
    const sha = String(process.env.ANNOUNCE_SHA || '').trim();
    const meta = PORTAL_CONFIG.repoMeta[repoName] || {};
    const displayName = meta.displayName || repoName;
    // Full commit message (subject + body) as the announcement
    // summary — detailed but concise (capped at 1200 chars).
    // A subject-only one-liner is not enough detail on its own;
    // sender workflows pass the entire head-commit message.
    let message = String(process.env.ANNOUNCE_MESSAGE || 'Documentation updated').trim()
      || 'Documentation updated';
    if (message.length > 1200) message = `${message.slice(0, 1199).trimEnd()}…`;
    const commitUrl =
      String(process.env.ANNOUNCE_URL || '').trim() ||
      (sha ? `https://github.com/${ORG}/${repoName}/commit/${sha}` : '');
    // Stable dedupe id even without a SHA: hash the content instead
    // of a shared 'unknown' marker that would swallow every later
    // sha-less docs announcement.
    const markerId = sha || `msg-${fnv1aHex(`${repoName}:${message}:${commitUrl}`)}`;
    marker = `helix-docs-announce:${ORG}/${repoName}@${markerId}`;
    heading = `Documentation: ${displayName} docs updated${sha ? ` (${sha.slice(0, 7)})` : ''}`;
    purposeKey = 'docs';
    const docsParts = [`<!-- ${marker} -->`, `## 📚 ${displayName} documentation updated`, '', message];
    if (commitUrl) docsParts.push('', `**Commit:** ${commitUrl}`);
    if (meta.docsUrl) docsParts.push(`**Docs:** ${meta.docsUrl}`);
    body = docsParts.join('\n');
  } else {
    // news -> General purpose thread
    const newsTitle = String(process.env.ANNOUNCE_TITLE || '').trim();
    const text = String(process.env.ANNOUNCE_BODY || '').trim();
    const announcementId = String(process.env.ANNOUNCE_ID || '').trim();
    if (!newsTitle || !text || !announcementId) {
      throw new Error('news mode requires ANNOUNCE_TITLE, ANNOUNCE_BODY and ANNOUNCE_ID.');
    }
    if (text.length < 80) {
      console.warn(
        'WARNING: news announcement body is under 80 characters — announcements must be detailed (proper summary), not one-liners.'
      );
    }
    marker = `helix-news-announce:${announcementId}`;
    heading = newsTitle;
    purposeKey = 'general';
    body = [`<!-- ${marker} -->`, `## ${newsTitle}`, '', text].join('\n');
  }

  const { repositoryId, categories } = await fetchRepositoryCategories(discussionsOwner, discussionsRepo);
  const category = categories.find(
    (x) => String(x.name).toLowerCase() === announcementsCategoryName.toLowerCase()
  );
  if (!repositoryId || !category) {
    throw new Error(
      `Announcements category "${announcementsCategoryName}" (or repository id) not found on ${PORTAL_CONFIG.giscus.repo}.`
    );
  }

  const allDiscussions = await fetchAllDiscussions(discussionsOwner, discussionsRepo);
  const thread = await ensurePurposeThread({
    owner: discussionsOwner,
    name: discussionsRepo,
    repositoryId,
    category,
    key: purposeKey,
    allDiscussions,
  });

  if (thread) {
    const existingBodies = await fetchDiscussionCommentBodies(thread.id);
    if (existingBodies.some((b) => b.includes(marker))) {
      console.log(`SKIP (already announced): ${heading}`);
      return;
    }
  }

  if (DRY_RUN) {
    console.log(
      `WOULD COMMENT in purpose thread "${PURPOSE_THREADS[purposeKey].title}" [${category.name}]: ${heading}\n---\n${body}\n---`
    );
    return;
  }
  const comment = await postPurposeComment(thread, body);
  console.log(`COMMENTED in "${thread.title}": ${heading} -> ${comment.url}`);
}
async function main() {
  if (MODE === 'docs' || MODE === 'news') {
    await announceStandalone();
    return;
  }
  if (MODE !== 'release') {
    throw new Error(`Unknown ANNOUNCE_MODE "${MODE}" (expected release|docs|news).`);
  }
  const [discussionsOwner, discussionsRepo] = String(PORTAL_CONFIG.giscus.repo).split('/');
  const guestbookTitle = PORTAL_CONFIG.giscus.term;
  // Single discussion-list fetch per run: the guestbook lookup,
  // purpose-thread resolution, and legacy dedupe all reuse it
  // (previously the list was paginated twice back-to-back).
  const allDiscussions = await fetchAllDiscussions(discussionsOwner, discussionsRepo);
  const guestbook = allDiscussions.find((d) => d.title === guestbookTitle) || null;
  // Legacy-guestbook dedupe is best-effort only: after a discussion
  // reset the guestbook thread may not exist (yet) — announcement
  // threads themselves remain the dedupe source of truth.
  let existingBodies = [];
  if (guestbook) {
    console.log(
      `Guestbook thread: #${guestbook.number} "${guestbook.title}" (${guestbook.url})${DRY_RUN ? ' [dry-run]' : ''}`
    );
    existingBodies = await fetchDiscussionCommentBodies(guestbook.id);
  } else {
    console.log('Guestbook thread not found — skipping legacy guestbook dedupe (announcement threads still dedupe).');
  }

  const rawRepos = [];
  for (let page = 1; ; page++) {
    const batch = await ghRest(
      `${API_BASE}/orgs/${encodeURIComponent(ORG)}/repos?type=public&sort=updated&per_page=100&page=${page}`
    );
    rawRepos.push(...(batch || []));
    if (!batch || batch.length < 100) break;
  }
  const active = (rawRepos || []).filter(
    (r) => !EXCLUDED.has(String(r.name).toLowerCase()) && !r.archived && !r.disabled
  );

  const candidates = [];
  const repoPool = ONLY_REPO
    ? active.filter((r) => String(r.name).toLowerCase() === ONLY_REPO.toLowerCase())
    : active;
  if (ONLY_REPO && !repoPool.length) {
    throw new Error(`Targeted repo "${ONLY_REPO}" not found among active org repos.`);
  }
  let fetchFailed = 0;
  for (const repo of repoPool) {
    let rel;
    try {
      rel =
        ONLY_REPO && ONLY_TAG
          ? await ghRest(
              `${API_BASE}/repos/${encodeURIComponent(ORG)}/${encodeURIComponent(repo.name)}/releases/tags/${encodeURIComponent(ONLY_TAG)}`
            )
          : await ghRest(
              `${API_BASE}/repos/${encodeURIComponent(ORG)}/${encodeURIComponent(repo.name)}/releases/latest`
            );
    } catch (err) {
      // One repo's 500/rate-limit must not abort the whole pass.
      fetchFailed++;
      console.error(`FAILED repo fetch: ${repo.name}: ${err.message}`);
      continue;
    }
    if (!rel || rel.draft || rel.prerelease) continue; // stable releases only
    const meta = PORTAL_CONFIG.repoMeta[repo.name] || {};
    candidates.push({
      repoName: repo.name,
      displayName: meta.displayName || repo.name,
      release: {
        name: rel.name || rel.tag_name,
        tagName: rel.tag_name,
        publishedAt: rel.published_at || rel.created_at,
        htmlUrl: rel.html_url,
        body: rel.body || '',
        assets: rel.assets || [],
      },
    });
  }
  // Chronological order so a first-run backfill reads oldest → newest.
  candidates.sort((a, b) => Date.parse(a.release.publishedAt || 0) - Date.parse(b.release.publishedAt || 0));

  // Releases purpose thread: ONE standing thread in the
  // Announcements GitHub category (org categories are exactly
  // Announcements, General, Ideas, Polls, Q&A, Show and tell)
  // that simply receives one comment per stable release.
  // Releases/Docs/General are purpose subcategories by thread.
  // Dedupe: announcement marker / release URL in the Releases
  // thread's comments, any legacy per-release announcement
  // threads, or legacy guestbook comments when present.
  const raConfig = PORTAL_CONFIG.releaseAnnouncements || {};
  const announcementsCategoryName = raConfig.category || 'Announcements';

  const { repositoryId, categories: allCategories } = await fetchRepositoryCategories(
    discussionsOwner,
    discussionsRepo
  );
  const announcementsCat = allCategories.find(
    (x) => String(x.name).toLowerCase() === announcementsCategoryName.toLowerCase()
  );
  if (!repositoryId || !announcementsCat) {
    throw new Error(
      `Announcements category "${announcementsCategoryName}" (or repository id) not found on ${PORTAL_CONFIG.giscus.repo}.`
    );
  }

  const purposeThread = await ensurePurposeThread({
    owner: discussionsOwner,
    name: discussionsRepo,
    repositoryId,
    category: announcementsCat,
    key: 'releases',
    allDiscussions,
  });

  const dedupeBodies = [...existingBodies];
  if (purposeThread) {
    dedupeBodies.push(...(await fetchDiscussionCommentBodies(purposeThread.id)));
  }
  const legacyThreads = allDiscussions.filter(
    (d) =>
      String(d.category?.name || '').toLowerCase() === announcementsCategoryName.toLowerCase() &&
      d.title !== PURPOSE_THREADS.releases.title
  );
  const legacyAnnouncementBodies = legacyThreads.map(
    (d) => String(d.title || '') + '\n' + String(d.body || '')
  );
  // Also dedupe against legacy announcements posted as COMMENTS in
  // those threads (previously only title + opening-post body were
  // checked, so a comment-style legacy announcement re-announced).
  for (const d of legacyThreads) {
    try {
      legacyAnnouncementBodies.push(...(await fetchDiscussionCommentBodies(d.id)));
    } catch (err) {
      console.warn(`WARN: could not fetch legacy thread comments for "${d.title}" (${err.message}) — dedupe falls back to title/body for it.`);
    }
  }
  console.log(
    `Releases purpose thread: ${purposeThread ? `#${purposeThread.number} "${purposeThread.title}"` : '(would create)'} [${announcementsCat.name}]`
  );

  let posted = 0;
  let skipped = 0;
  let failed = 0;
  for (const c of candidates) {
    const marker = `helix-release-announce:${ORG}/${c.repoName}@${c.release.tagName}`;
    const already =
      dedupeBodies.some((b) => b.includes(marker) || b.includes(c.release.htmlUrl)) ||
      legacyAnnouncementBodies.some((b) => b.includes(marker) || b.includes(c.release.htmlUrl));
    if (already) {
      skipped += 1;
      console.log(`SKIP (already announced): ${c.repoName} ${c.release.tagName}`);
      continue;
    }
    const body = buildAnnouncementBody(c);
    if (DRY_RUN) {
      dedupeBodies.push(body); // keep dedupe accurate within this run
      posted += 1;
      console.log(`WOULD COMMENT in Releases thread: ${c.release.name}\n---\n${body}\n---`);
      continue;
    }
    try {
      const comment = await postPurposeComment(purposeThread, body);
      dedupeBodies.push(body); // keep dedupe accurate within this run
      posted += 1;
      console.log(`COMMENTED in Releases thread: ${c.repoName} ${c.release.tagName} -> ${comment.url}`);
    } catch (err) {
      failed += 1;
      console.error(`FAILED: ${c.repoName} ${c.release.tagName}: ${err.message}`);
    }
  }
  console.log(
    `${DRY_RUN ? 'Dry-run complete' : 'Announcement pass complete'}: ${posted} ${DRY_RUN ? 'to post' : 'posted'}, ${skipped} already announced, ${failed} failed${fetchFailed ? `, ${fetchFailed} repo fetch failed` : ''}.`
  );
  if (failed > 0 || fetchFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
