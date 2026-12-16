import { PORTAL_CONFIG } from '../site-config.js';
import { getActiveTheme, giscusThemeFor } from '../theme.js';

// Giscus comment box: retained ONLY as the GitHub sign-in + comment
// transport (its timeline is hidden by the custom themes). Thread
// display and routing live in render.js + the generated
// data/discussions.json snapshot; this module owns pointing the
// box at the right discussion thread and (re)mounting it there.
//
// Hybrid model: the sidebar selects the active category, and the
// comment box posts into that category's dedicated discussion
// thread (or the viewed user thread). Target changes REMOUNT the
// widget with fresh data-term/category/category-id: runtime
// setConfig retargeting did not update giscus's search category,
// so posts created duplicate threads instead of finding the
// existing dedicated thread (observed live). The giscus session
// token persists in its own localStorage origin across remounts,
// so users stay signed in.

let discussionsData = null;

export function setDiscussionsData(data) {
  discussionsData = data;
}

export function getDiscussionsData() {
  return discussionsData;
}

let mountedGiscusKey = null;

export function mountGiscus(thread) {
  const host = document.getElementById('giscus-container');
  if (!host) return;
  const key = thread ? `${thread.category || ''}:${thread.title}` : null;
  if (key && key === mountedGiscusKey && host.querySelector('iframe,script')) return;
  if (!key && host.querySelector('script')) return;
  mountedGiscusKey = key;
  host.textContent = '';

  const g = PORTAL_CONFIG.giscus;
  const script = document.createElement('script');
  script.src = 'https://giscus.app/client.js';
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.setAttribute('data-repo', g.repo);
  script.setAttribute('data-repo-id', g.repoId);
  script.setAttribute('data-category', thread?.category || g.category);
  if (thread?.categoryId) {
    script.setAttribute('data-category-id', thread.categoryId);
  } else if (!thread) {
    script.setAttribute('data-category-id', g.categoryId);
  }
  script.setAttribute('data-mapping', g.mapping);
  script.setAttribute('data-term', thread?.title || g.term);
  script.setAttribute('data-strict', g.strict);
  script.setAttribute('data-reactions-enabled', g.reactionsEnabled);
  script.setAttribute('data-emit-metadata', g.emitMetadata);
  script.setAttribute('data-input-position', g.inputPosition);
  script.setAttribute('data-theme', giscusThemeFor(getActiveTheme()));
  script.setAttribute('data-lang', g.lang);
  script.setAttribute('data-loading', 'lazy');
  // If the widget script fails (network/CSP/outage), don't wedge on
  // the mounted key forever: clear it so the next sync remounts.
  script.onerror = () => {
    if (mountedGiscusKey === key) mountedGiscusKey = null;
  };
  host.appendChild(script);
  if (key) {
    setTimeout(() => {
      if (mountedGiscusKey === key && !host.querySelector('iframe.giscus-frame')) {
        mountedGiscusKey = null;
      }
    }, 5000);
  }
}

function newDiscussionUrl(thread) {
  const slug =
    thread.categorySlug ||
    String(thread.category || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const base = `https://github.com/${PORTAL_CONFIG.giscus.repo}/discussions/new`;
  return slug ? `${base}?category=${encodeURIComponent(slug)}` : base;
}

/** The thread site comments actually post into: the dedicated
 *  discussion thread for the selected primary category
 *  ("<Primary> discussion", else the primary's first non-seeded
 *  thread) when a seeded explainer is viewed; otherwise the
 *  viewed thread itself. */
function commentTargetFor(thread) {
  if (!thread.seeded) return thread;
  const primary = thread.primary || thread.category;
  const pool = [
    ...(discussionsData?.threads?.qa || []).map((t) => ({ ...t, primary: 'Q&A' })),
    ...(discussionsData?.threads?.general || []).map((t) => ({ ...t, primary: 'General' })),
  ].filter((t) => t.primary === primary);
  // Prefer the dedicated thread actually carrying comments if a
  // duplicate was ever created (giscus created one live when
  // setConfig retargeting failed to find the seeded thread).
  const dedicated = pool
    .filter((t) => t.title === `${primary} discussion`)
    .sort(
      (a, b) =>
        (b.commentCount || 0) - (a.commentCount || 0) ||
        Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)
    );
  if (dedicated[0]) return dedicated[0];
  const firstUserThread = pool.find((t) => !t.seeded);
  if (firstUserThread) return firstUserThread;
  // No discussion thread exists in this category yet. Return null
  // (do NOT synthesize a target): syncGiscusThread then shows the
  // "start a new discussion" row and aims the sign-in box at the
  // explainer itself. Synthesizing a "<Primary> discussion" title
  // here previously made that row unreachable (dead code) and
  // risked giscus creating a duplicate thread.
  return null;
}

/** Points the comment UI at the selected discussion.
 *  The giscus box (GitHub login + posting transport) is ALWAYS
 *  visible — users must have a way to sign in or they can never
 *  comment. Seeded explainer threads are read-only for
 *  non-maintainers: when one is viewed, the box retargets to
 *  the dedicated discussion thread for that primary category;
 *  if none exists yet, the box stays aimed at the explainer
 *  (sign-in still works) and the "start a new discussion" link
 *  is shown alongside. The widget remounts with fresh
 *  term/category attrs per target (setConfig retargeting created
 *  duplicate threads live — see module note). */
export function syncGiscusThread(thread) {
  if (!thread) return;

  const loginBlock = document.getElementById('giscus-login-block');
  const newRow = document.getElementById('new-discussion-row');
  const viewedSeeded = Boolean(thread.seeded);
  const target = commentTargetFor(thread);
  const noDedicatedYet = viewedSeeded && !target;

  if (loginBlock) loginBlock.hidden = false;
  if (newRow) {
    newRow.hidden = !noDedicatedYet;
    if (noDedicatedYet) {
      const label = thread.primary || thread.category || 'this category';
      const note = document.getElementById('new-discussion-note');
      if (note) {
        note.textContent = `“${thread.title}” is a seeded thread — read-only for non-maintainers, and no discussion thread exists in ${label} yet. Start the first one:`;
      }
      const link = document.getElementById('new-discussion-link');
      if (link) {
        link.href = newDiscussionUrl(thread);
        link.textContent = `Start a new discussion in ${label}`;
      }
    }
  }

  // Fall back to the viewed thread itself when no dedicated
  // thread exists yet so the sign-in button is always present.
  thread = target || thread;

  const note = document.getElementById('giscus-signin-note');
  if (note) {
    note.textContent = noDedicatedYet
      ? `Sign in with GitHub (seeded thread — read-only for non-maintainers):`
      : `Commenting in “${thread.title}” — sign in with GitHub:`;
  }

  mountGiscus(thread);
}

export function handleDiscussionSelect(thread) {
  syncGiscusThread(thread);
}

export function releasesThread() {
  // Standing Releases purpose thread in Announcements (release
  // announcements are comments posted into it).
  const threads = discussionsData?.threads?.announcements || [];
  return (
    threads.find((t) => t.purpose === 'Releases') ||
    threads.find((t) => t.title === 'Releases') ||
    null
  );
}
