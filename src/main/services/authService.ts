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
import type { LewdZoneAuthState, LewdZoneUserProfile } from '../../shared/types';
import { LEWDZONE_BASE_URL } from '../../shared/lewdzoneParser';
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
