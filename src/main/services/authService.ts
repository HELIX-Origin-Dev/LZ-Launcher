/**
 * LewdZone account session (Auth.js credentials), password-only.
 *
 * The password is **never stored**: sign-in runs the Auth.js
 * credentials callback inside the persistent `persist:lz` session
 * partition and the resulting session cookie lives there. The only
 * persisted credential-adjacent data is a username hint, encrypted
 * via async `safeStorage` into the adapter's vault file (never the
 * password, never a session token). Session-token import from the
 * backup app is deliberately not revived (org auth standard).
 *
 * AdShield attachment lands with the adblocker service (Phase 2);
 * `hardenSessionPermissions` applies immediately.
 */
import { app, safeStorage, session, type Session } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  GameCommentSubmission,
  GameRequestItem,
  GameRequestUserState,
  GameRequestVoteResult,
  GameRequestStatus,
  GameReviewSubmission,
  GameReviewSummary,
  GameSummary,
  LewdZoneAuthState,
  LewdZoneGameUserState,
  LewdZoneNotification,
  LewdZoneUserProfile,
  ProfileListItem,
} from '../../shared/types';
import {
  LEWDZONE_BASE_URL,
  parseGameRequestsHtml,
  parseProfileCollectionHtml,
  parseProfileListsHtml,
} from '../../shared/lewdzoneParser';
import { DESKTOP_CHROME_USER_AGENT } from './httpUtils';
import { hardenSessionPermissions } from './security';
import { attachAdBlockerToSession } from './adblocker';
import { getAppDirectories } from './appDirectories';

export const LZ_PARTITION = 'persist:lz';

interface AuthVaultHint {
  userId?: string;
  lastUsername?: string;
}

const listeners = new Set<(state: LewdZoneAuthState) => void>();
let cachedState: LewdZoneAuthState = { isAuthenticated: false, user: null };
let sessionInitialized = false;
let onAuthChangedCallback: (() => void) | undefined;

/** Desktop-Chrome base + dynamic `<name-slug>/<version>` app token. */
export function userAgent(): string {
  const slug = app.getName().trim().toLowerCase().replace(/\s+/g, '-');
  return `${DESKTOP_CHROME_USER_AGENT} ${slug}/${app.getVersion()}`;
}

function emitState(): void {
  const snapshot: LewdZoneAuthState = {
    isAuthenticated: cachedState.isAuthenticated,
    user: cachedState.user ? { ...cachedState.user } : null,
  };
  for (const cb of listeners) cb(snapshot);
}

function getUsername(value?: string | null): string | undefined {
  const username = value?.trim();
  return username && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username) ? username : undefined;
}

function hintFilePath(): string {
  return getAppDirectories().vaultFile;
}

async function saveAccountHint(hint: AuthVaultHint): Promise<void> {
  try {
    const file = hintFilePath();
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const raw = JSON.stringify(hint);
    const payload = (await safeStorage.isAsyncEncryptionAvailable())
      ? { encrypted: true, data: (await safeStorage.encryptStringAsync(raw)).toString('base64') }
      : { encrypted: false, data: Buffer.from(raw, 'utf8').toString('base64') };
    await fsp.writeFile(file, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save LewdZone account hint:', err);
  }
}

async function loadAccountHint(): Promise<AuthVaultHint | null> {
  try {
    const stored = JSON.parse(await fsp.readFile(hintFilePath(), 'utf8')) as {
      encrypted?: boolean;
      data?: string;
    };
    if (typeof stored.data !== 'string') {
      throw new Error('LewdZone account hint has an invalid format.');
    }
    let raw: string;
    if (stored.encrypted) {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
      const decrypted = await safeStorage.decryptStringAsync(Buffer.from(stored.data, 'base64'));
      raw = decrypted.result;
      if (decrypted.shouldReEncrypt) {
        const hint = JSON.parse(raw) as AuthVaultHint;
        void saveAccountHint({ userId: hint.userId, lastUsername: getUsername(hint.lastUsername) });
      }
    } else {
      raw = Buffer.from(stored.data, 'base64').toString('utf8');
    }
    const hint = JSON.parse(raw) as AuthVaultHint;
    return {
      userId: typeof hint.userId === 'string' ? hint.userId : undefined,
      lastUsername: getUsername(hint.lastUsername),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('Could not read LewdZone account hint:', err);
    }
    return null;
  }
}

export function setAuthServiceContext(opts: { onSessionChanged?: () => void }): void {
  if (opts.onSessionChanged) onAuthChangedCallback = opts.onSessionChanged;
}

export function getAuthSession(): Session {
  const sess = session.fromPartition(LZ_PARTITION);
  if (!sessionInitialized) {
    sessionInitialized = true;
    sess.setUserAgent(userAgent(), 'en-US,en;q=0.9');
    hardenSessionPermissions(sess);
    attachAdBlockerToSession(sess);
  }
  return sess;
}

export function onAuthStateChanged(cb: (state: LewdZoneAuthState) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getAuthState(): LewdZoneAuthState {
  return {
    isAuthenticated: cachedState.isAuthenticated,
    user: cachedState.user ? { ...cachedState.user } : null,
  };
}

export async function fetchWithLzSession(url: string, init?: RequestInit): Promise<Response> {
  const sess = getAuthSession();
  const headers = new Headers(init?.headers || {});
  if (!headers.has('User-Agent')) headers.set('User-Agent', userAgent());
  if (!headers.has('Accept-Language')) headers.set('Accept-Language', 'en-US,en;q=0.9');
  if (!headers.has('Referer')) headers.set('Referer', `${LEWDZONE_BASE_URL}/`);

  return sess.fetch(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(25_000),
    headers,
  });
}

export interface BrokenLinkReportPayload {
  versionId: number;
  platform: string;
  reason: string;
  host?: string;
  details?: string;
}

export async function submitBrokenLinkReport(
  payload: BrokenLinkReportPayload
): Promise<{ ok: boolean; message: string }> {
  if (!cachedState.isAuthenticated) {
    return { ok: false, message: 'Sign in to your LewdZone account to submit broken link reports.' };
  }
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/link-reports`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: LEWDZONE_BASE_URL,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (res.status === 409) {
    return { ok: true, message: json.message || 'This mirror issue has already been reported recently.' };
  }
  if (!res.ok) {
    return { ok: false, message: json.error || json.message || `Report failed (HTTP ${res.status}).` };
  }
  return { ok: true, message: json.message || 'Broken link report submitted. Thank you!' };
}

export async function refreshAuthState(): Promise<LewdZoneAuthState> {
  const prevAuth = cachedState.isAuthenticated;
  const prevId = cachedState.user?.id || '';
  try {
    const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/auth/session`, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) {
      return getAuthState();
    }
    const payload = (await res.json()) as {
      user?: {
        id?: string | number;
        username?: string | null;
        displayName?: string | null;
        name?: string | null;
        email?: string | null;
        image?: string | null;
      };
    } | null;

    if (
      payload?.user &&
      (payload.user.id ||
        payload.user.email ||
        payload.user.username ||
        payload.user.displayName ||
        payload.user.name)
    ) {
      const id = String(
        payload.user.id ??
          payload.user.email ??
          payload.user.name ??
          payload.user.username ??
          payload.user.displayName
      );
      const sessionUsername =
        getUsername(payload.user.displayName) ||
        getUsername(payload.user.username) ||
        getUsername(payload.user.name);
      const hint = sessionUsername ? null : await loadAccountHint();
      const user: LewdZoneUserProfile = {
        id,
        name: sessionUsername || (hint?.userId === id ? hint.lastUsername : undefined) || 'LewdZone Member',
        email: payload.user.email ? String(payload.user.email) : undefined,
        image: payload.user.image ? String(payload.user.image) : undefined,
        profileUrl: `${LEWDZONE_BASE_URL}/profile/`,
      };
      cachedState = { isAuthenticated: true, user };
    } else {
      cachedState = { isAuthenticated: false, user: null };
    }
  } catch {
    return getAuthState();
  }

  if (prevAuth !== cachedState.isAuthenticated || prevId !== (cachedState.user?.id || '')) {
    onAuthChangedCallback?.();
  }
  emitState();
  return getAuthState();
}

export async function loginWithCredentials(
  usernameOrEmail: string,
  password: string
): Promise<LewdZoneAuthState> {
  const identifier = usernameOrEmail.trim();
  if (!identifier || !password) {
    throw new Error('Username/email and password are required.');
  }

  const csrfRes = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  });
  if (!csrfRes.ok) {
    throw new Error(`Could not start sign-in (HTTP ${csrfRes.status}).`);
  }
  const csrfJson = (await csrfRes.json()) as { csrfToken?: string };
  const csrfToken = csrfJson?.csrfToken || '';
  if (!csrfToken) {
    throw new Error('LewdZone did not provide a sign-in CSRF token.');
  }

  const form = new URLSearchParams({
    email: identifier,
    password,
    csrfToken,
    callbackUrl: `${LEWDZONE_BASE_URL}/`,
    json: 'true',
  });

  const postRes = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Auth-Return-Redirect': '1',
      Origin: LEWDZONE_BASE_URL,
      Referer: `${LEWDZONE_BASE_URL}/login/`,
    },
    body: form.toString(),
  });

  const bodyText = await postRes.text();
  const redirectUrl = ((): string => {
    try {
      const parsed = JSON.parse(bodyText) as { url?: string };
      return parsed?.url || '';
    } catch {
      return postRes.url || '';
    }
  })();

  if (redirectUrl) {
    try {
      const u = new URL(redirectUrl, LEWDZONE_BASE_URL);
      const errCode = u.searchParams.get('error');
      if (errCode) {
        if (errCode === 'CredentialsSignin') {
          throw new Error('Invalid email/username or password.');
        }
        throw new Error(`Sign-in failed (${errCode}). Check your LewdZone credentials and try again.`);
      }
    } catch (err) {
      if (err instanceof Error && (err.message.includes('Sign-in') || err.message.includes('Invalid'))) {
        throw err;
      }
    }
  }

  const nextState = await refreshAuthState();
  if (!nextState.isAuthenticated) {
    throw new Error('Invalid credentials or verification required.');
  }

  const username = getUsername(identifier);
  const displayName =
    (nextState.user?.name !== 'LewdZone Member' ? getUsername(nextState.user?.name) : undefined) ||
    username;
  if (displayName && nextState.user && displayName !== nextState.user.name) {
    cachedState = { ...nextState, user: { ...nextState.user, name: displayName } };
    emitState();
  }
  await saveAccountHint({ userId: nextState.user?.id, lastUsername: username });
  return getAuthState();
}

export async function logoutLewdZone(): Promise<LewdZoneAuthState> {
  try {
    const csrfRes = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
    });
    const csrfJson = (await csrfRes.json().catch(() => ({}))) as { csrfToken?: string };
    if (csrfJson?.csrfToken) {
      await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/auth/signout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: LEWDZONE_BASE_URL,
          Referer: `${LEWDZONE_BASE_URL}/`,
        },
        body: new URLSearchParams({
          csrfToken: csrfJson.csrfToken,
          callbackUrl: `${LEWDZONE_BASE_URL}/`,
          json: 'true',
        }).toString(),
      });
    }
  } catch {
    // ignore remote signout errors; clear local session below
  }

  await getAuthSession().clearStorageData({ storages: ['cookies'] });
  cachedState = { isAuthenticated: false, user: null };
  onAuthChangedCallback?.();
  emitState();
  return getAuthState();
}

// ── Remote profile / community backend (backup semantics ported) ──────────
// All calls ride the persist:lz session; unauthenticated calls return
// empty shapes (reads) or throw the sign-in-required error (writes).

export async function fetchRemoteGameStates(gameIds: number[]): Promise<LewdZoneGameUserState> {
  const cleanIds = [...new Set(gameIds.filter((n) => Number.isFinite(n) && n > 0))];
  if (cleanIds.length === 0 || !cachedState.isAuthenticated) {
    return { favorites: {}, shelves: {} };
  }

  try {
    const res = await fetchWithLzSession(
      `${LEWDZONE_BASE_URL}/api/user/game-state?ids=${cleanIds.join(',')}`,
      { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } }
    );
    if (!res.ok) return { favorites: {}, shelves: {} };
    const data = (await res.json()) as {
      favorites?: number[];
      shelves?: Record<string, string>;
    };
    const favorites: Record<number, boolean> = {};
    for (const id of data.favorites || []) {
      favorites[Number(id)] = true;
    }
    const shelves: Record<number, string> = {};
    for (const [k, v] of Object.entries(data.shelves || {})) {
      shelves[Number(k)] = String(v);
    }
    return { favorites, shelves };
  } catch {
    return { favorites: {}, shelves: {} };
  }
}

export async function toggleRemoteFavorite(
  gameId: number
): Promise<{ ok: boolean; isFavorited: boolean }> {
  if (!cachedState.isAuthenticated) {
    throw new Error('Sign in to your LewdZone account to manage remote favorites.');
  }
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/favorites/toggle`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: LEWDZONE_BASE_URL,
    },
    body: JSON.stringify({ game_id: gameId }),
  });
  if (!res.ok) {
    throw new Error(`LewdZone favorites API returned HTTP ${res.status}.`);
  }
  const json = (await res.json()) as { is_favorited?: boolean };
  return { ok: true, isFavorited: Boolean(json?.is_favorited) };
}

export async function fetchProfileCollection(
  kind: 'favorites' | 'library' | 'history'
): Promise<GameSummary[]> {
  if (!cachedState.isAuthenticated) {
    return [];
  }
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/profile/${kind}/`, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Cache-Control': 'no-cache',
    },
  });
  if (!res.ok) {
    throw new Error(`Failed to load LewdZone profile ${kind} (HTTP ${res.status}).`);
  }
  const html = await res.text();
  return parseProfileCollectionHtml(html);
}

export async function fetchProfileLists(): Promise<ProfileListItem[]> {
  if (!cachedState.isAuthenticated) {
    throw new Error('Sign in to your LewdZone account to view your lists.');
  }
  const headers = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  };
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/profile/lists/`, { headers });
  if (!res.ok) {
    throw new Error(`Failed to load LewdZone profile lists (HTTP ${res.status}).`);
  }
  const finalPath = res.url ? new URL(res.url).pathname : '';
  if (finalPath.startsWith('/login')) {
    throw new Error('LewdZone redirected to sign-in. Please refresh your account session.');
  }
  const lists = parseProfileListsHtml(await res.text());

  // `/profile/lists/` may redirect to the profile hub; saved community
  // lists may only surface there. Fetch the hub exactly once (unless the
  // primary response already was the hub) and merge what was missed.
  const alreadyHub = finalPath.replace(/\/+$/, '').endsWith('/profile');
  if (alreadyHub) return lists;
  try {
    const hubRes = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/profile/`, { headers });
    if (!hubRes.ok) return lists;
    const hubPath = hubRes.url ? new URL(hubRes.url).pathname : '';
    if (hubPath.startsWith('/login')) return lists;
    const hubLists = parseProfileListsHtml(await hubRes.text());
    const seen = new Set(lists.map((item) => item.id.toLowerCase()));
    for (const item of hubLists) {
      if (!seen.has(item.id.toLowerCase())) {
        seen.add(item.id.toLowerCase());
        lists.push(item);
      }
    }
    return lists;
  } catch {
    return lists;
  }
}

export async function submitGameComment(
  gameId: number,
  body: string
): Promise<GameCommentSubmission> {
  if (!cachedState.isAuthenticated) {
    throw new Error('Sign in to your LewdZone account to comment.');
  }
  if (!Number.isInteger(gameId) || gameId <= 0) {
    throw new Error('A valid game is required to submit a comment.');
  }
  const cleanBody = body.trim();
  if (!cleanBody) {
    throw new Error('Write a comment before submitting.');
  }

  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/comments`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: LEWDZONE_BASE_URL,
    },
    body: JSON.stringify({ body: cleanBody, gameId }),
  });
  const json = (await res.json()) as {
    code?: string;
    error?: string;
    held?: boolean;
    message?: string;
    comment?: { id?: number };
  };
  if (!res.ok) {
    const errorCode = json.code || json.error;
    if (res.status === 403 && errorCode === 'username_required') {
      throw new Error('Set a username on your LewdZone account before commenting.');
    }
    throw new Error(json.message || json.error || `Comment submission failed (HTTP ${res.status}).`);
  }

  const commentId = Number(json.comment?.id);
  return {
    held: Boolean(json.held),
    message: json.message,
    commentId: Number.isInteger(commentId) && commentId > 0 ? commentId : undefined,
  };
}

export async function fetchGameReviews(gameId: number): Promise<GameReviewSummary> {
  if (!Number.isInteger(gameId) || gameId <= 0) {
    throw new Error('A valid game is required to load reviews.');
  }
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`, {
    headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
  });
  if (!res.ok) {
    throw new Error(`Could not load LewdZone reviews (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as {
    overview?: { average?: number; totalCount?: number };
    reviewCount?: number;
    userRating?: number | null;
  };
  const rating = Number(json.userRating);
  return {
    average: Number(json.overview?.average || 0),
    totalCount: Number(json.overview?.totalCount || 0),
    reviewCount: Number(json.reviewCount || 0),
    userRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
  };
}

export async function fetchGameRequests(
  status: GameRequestStatus,
  sort: 'votes' | 'new' = 'votes'
): Promise<GameRequestItem[]> {
  if (!['open', 'accepted', 'done', 'closed'].includes(status)) {
    throw new Error('Choose a valid request status.');
  }
  const query = new URLSearchParams();
  if (status !== 'open') query.set('status', status);
  if (sort === 'new') query.set('sort', 'new');
  const suffix = query.toString();
  const res = await fetchWithLzSession(
    `${LEWDZONE_BASE_URL}/requests/${suffix ? `?${suffix}` : ''}`,
    {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Cache-Control': 'no-cache',
      },
    }
  );
  if (!res.ok) {
    throw new Error(`Could not load LewdZone requests (HTTP ${res.status}).`);
  }
  return parseGameRequestsHtml(await res.text(), status);
}

export async function fetchRequestUserState(requestIds: number[]): Promise<GameRequestUserState> {
  const ids = [...new Set(requestIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!cachedState.isAuthenticated) {
    return { signedIn: false, voted: [], mine: [] };
  }
  if (ids.length === 0) {
    return { signedIn: true, voted: [], mine: [] };
  }
  const res = await fetchWithLzSession(
    `${LEWDZONE_BASE_URL}/api/requests/me?ids=${encodeURIComponent(ids.join(','))}`,
    { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } }
  );
  if (!res.ok) {
    throw new Error(`Could not load request vote state (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as {
    signedIn?: boolean;
    voted?: number[];
    mine?: number[];
  };
  return {
    signedIn: Boolean(json.signedIn),
    voted: (json.voted || []).filter((id) => Number.isInteger(id) && id > 0),
    mine: (json.mine || []).filter((id) => Number.isInteger(id) && id > 0),
  };
}

export async function voteForGameRequest(requestId: number): Promise<GameRequestVoteResult> {
  if (!cachedState.isAuthenticated) {
    throw new Error('Sign in to your LewdZone account to vote for requests.');
  }
  if (!Number.isInteger(requestId) || requestId <= 0) {
    throw new Error('A valid request is required to vote.');
  }
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/requests/${requestId}/vote`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: LEWDZONE_BASE_URL,
    },
    body: JSON.stringify({}),
  });
  const json = (await res.json()) as { error?: string; message?: string; voted?: boolean; votes?: number };
  if (!res.ok) {
    throw new Error(json.message || json.error || `Request vote failed (HTTP ${res.status}).`);
  }
  const votes = Number(json.votes);
  if (typeof json.voted !== 'boolean' || !Number.isInteger(votes) || votes < 0) {
    throw new Error('LewdZone returned an invalid request vote result.');
  }
  return { voted: json.voted, votes };
}

export async function submitGameReview(
  gameId: number,
  score: number,
  review?: string
): Promise<GameReviewSubmission> {
  if (!cachedState.isAuthenticated) {
    throw new Error('Sign in to your LewdZone account to rate or review this game.');
  }
  if (!Number.isInteger(gameId) || gameId <= 0) {
    throw new Error('A valid game is required to submit a review.');
  }
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }

  const payload: { score: number; review?: string } = { score };
  const cleanReview = review?.trim();
  if (cleanReview) payload.review = cleanReview;
  const res = await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: LEWDZONE_BASE_URL,
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as {
    code?: string;
    error?: string;
    message?: string;
    userRating?: number;
  };
  if (!res.ok) {
    const errorCode = json.code || json.error;
    if (res.status === 403 && errorCode === 'username_required') {
      throw new Error('Set a username on your LewdZone account before submitting a review.');
    }
    throw new Error(json.message || json.error || `Review submission failed (HTTP ${res.status}).`);
  }

  const responseRating = Number(json.userRating);
  return {
    userRating:
      Number.isInteger(responseRating) && responseRating >= 1 && responseRating <= 5
        ? responseRating
        : score,
    message: json.message,
  };
}

export async function fetchNotifications(
  limit = 20
): Promise<{ notifications: LewdZoneNotification[]; unreadCount: number }> {
  if (!cachedState.isAuthenticated) {
    return { notifications: [], unreadCount: 0 };
  }
  try {
    const res = await fetchWithLzSession(
      `${LEWDZONE_BASE_URL}/api/notifications?limit=${encodeURIComponent(String(limit))}`,
      { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } }
    );
    if (!res.ok) return { notifications: [], unreadCount: 0 };
    const json = (await res.json()) as {
      unreadCount?: number;
      notifications?: Array<{
        id?: number;
        title?: string;
        message?: string;
        body?: string;
        url?: string;
        href?: string;
        isRead?: boolean;
        createdAt?: string;
      }>;
    };
    const notifications: LewdZoneNotification[] = (json.notifications || []).map((n) => ({
      id: Number(n.id || 0),
      title: n.title ? String(n.title) : undefined,
      message: n.message ? String(n.message) : n.body ? String(n.body) : undefined,
      url: n.url || n.href || undefined,
      isRead: Boolean(n.isRead),
      createdAt: String(n.createdAt || ''),
    }));
    return {
      notifications,
      unreadCount: Number(json.unreadCount ?? notifications.filter((n) => !n.isRead).length),
    };
  } catch {
    return { notifications: [], unreadCount: 0 };
  }
}

export async function markNotificationsRead(): Promise<void> {
  if (!cachedState.isAuthenticated) return;
  await fetchWithLzSession(`${LEWDZONE_BASE_URL}/api/notifications/mark-read`, {
    method: 'POST',
    headers: { Origin: LEWDZONE_BASE_URL },
  }).catch(() => undefined);
}
