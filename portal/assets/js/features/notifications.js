import { getDiscussionsData } from './giscus.js';
import { collectAnnouncements, renderNotificationList } from '../render.js';

// Header newspaper-icon link to the News page (like the status
// button), with an unread-count badge persisted in
// localStorage (seen announcement IDs). The News page itself
// (#news-list host) renders the full announcement list and marks
// everything currently listed as read on view.

const SEEN_KEY = 'helix_notifications_seen_v1';
let currentItems = [];

function loadSeen() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveSeen(seen) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // ignore storage errors (private mode): badge just won't persist
  }
}

function markSeen() {
  const seen = loadSeen();
  for (const item of currentItems) seen.add(item.id);
  saveSeen(seen);
}

function updateBadge() {
  const badge = document.getElementById('notifications-badge');
  const link = document.getElementById('notifications-link');
  if (!badge || !link) return;
  const seen = loadSeen();
  const unread = currentItems.filter((i) => !seen.has(i.id)).length;
  badge.hidden = unread === 0;
  badge.textContent = unread > 9 ? '9+' : String(unread);
  link.setAttribute(
    'aria-label',
    unread ? `News & Announcements (${unread} unread)` : 'News & Announcements'
  );
}

export function refreshNotifications() {
  const data = getDiscussionsData();
  const host = document.getElementById('news-list');
  if (host) {
    // On the News page: ALL announcements, full (unclamped) bodies,
    // and mark everything listed as read.
    currentItems = renderNotificationList(host, data, { clamp: false, limit: 1000 });
    markSeen();
  } else {
    currentItems = collectAnnouncements(data, 1000);
  }
  updateBadge();
  return currentItems;
}

export function initNotifications() {
  refreshNotifications();
}
