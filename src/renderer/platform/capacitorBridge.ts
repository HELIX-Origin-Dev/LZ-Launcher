/**
 * Capacitor (Android) implementation of `window.desktop` (`DesktopBridge`).
 *
 * Allows the full LZ Launcher renderer to run standalone on Android without an
 * Electron main process, delegating HTTP requests to `CapacitorHttp` (free of
 * browser CORS limits), keystore secrets to `HelixSecureStorage`, login /
 * interactive mirror sessions to `HelixSafeBrowser`, and APK/ZIP/APKS/XAPK
 * downloads + installs + custom/OEM launcher Hidden Apps shortcuts to
 * `HelixAndroidGames`.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import type { DesktopBridge, ImportLocalPayload } from '../../shared/ipc';
import { DEFAULT_MIRROR_PRIORITY, getHostMeta, isSupportedHost } from '../../shared/hosts';
import {
  LEWDZONE_BASE_URL,
  buildCatalogUrl,
  mergeMirrorLists,
  parseAzGamesHtml,
  parseBlogHtml,
  parseBlogPostHtml,
  parseCatalogHtml,
  parseCatalogTagsHtml,
  parseDevelopersHtml,
  parseGameDetailHtml,
  parseGameRequestsHtml,
  parseHomeFeaturedHtml,
  parseHomeRailsHtml,
  parseLeaderboardHtml,
  parsePlatformsPayload,
  parseProfileCollectionHtml,
  parseProfileListsHtml,
  parseSiteDiscordUrl,
  resolveLewdZoneUrl,
} from '../../shared/lewdzoneParser';
import { CURATED_TAGS } from '../../shared/tags';
import {
  GO_API_URL,
  extractTokenFromHref,
  sanitizeRevealedUrl,
  type TransferRevealResponse,
  type TransferStartResponse,
} from '../../shared/transfer';
import type {
  AdBlockStats,
  AppSettings,
  DownloadTask,
  ExtraLink,
  GameDetail,
  GameRequestItem,
  GameRequestStatus,
  GameRequestUserState,
  GameRequestVoteResult,
  HostVaultSummary,
  LewdZoneAuthState,
  LewdZoneGameUserState,
  LewdZoneNotification,
  LewdZoneUserProfile,
  LibraryCollection,
  LibraryGame,
  MirrorHealthRecord,
  MirrorLink,
  MirrorPlatform,
  ProfileListItem,
  QuickSearchItem,
  TagItem,
} from '../../shared/types';
import {
  HelixAndroidGames,
  HelixSafeBrowser,
  HelixSecureStorage,
} from './nativePlugins';

const SETTINGS_KEY = 'lz.settings.v1';
const LIBRARY_KEY = 'lz.library.v1';
const COLLECTIONS_KEY = 'lz.collections.v1';
const PENDING_META_KEY = 'lz.pending.meta.v1';
const AUTH_CACHE_KEY = 'lz.auth.cache.v1';
const HEALTH_CACHE_KEY = 'lz.mirror.health.v1';

const SLOT_PIN = 'lz.pin.v1';
const SLOT_AUTH_HINT = 'lz.auth.hint.v1';
const SLOT_PIXELDRAIN = 'lz.vault.pixeldrain.v1';
const SLOT_GOFILE = 'lz.vault.gofile.v1';
const SLOT_FILEKNOT = 'lz.vault.fileknot.v1';
const SLOT_TRANSFAZE = 'lz.vault.transfaze.v1';

const PBKDF2_ITERATIONS = 100_000;
const FALLBACK_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const DEFAULT_COLLECTIONS: LibraryCollection[] = [
  { id: 'playing', name: 'Playing', color: '#22c55e', createdAt: 1 },
  { id: 'backlog', name: 'Backlog', color: '#38bdf8', createdAt: 2 },
  { id: 'completed', name: 'Completed', color: '#a855f7', createdAt: 3 },
];

type EventKey =
  | 'authChanged'
  | 'downloadsUpdated'
  | 'libraryUpdated'
  | 'collectionsUpdated'
  | 'runningUpdated'
  | 'adblockUpdated'
  | 'bossKey'
  | 'lockRequested';

type AnyListener = (payload: never) => void;
const eventBus = new Map<EventKey, Set<AnyListener>>();

function emit(key: EventKey, payload: unknown): void {
  eventBus.get(key)?.forEach((cb) => cb(payload as never));
}

function subscribe<T>(key: EventKey): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    let set = eventBus.get(key);
    if (!set) {
      set = new Set();
      eventBus.set(key, set);
    }
    const fn = cb as AnyListener;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };
}

function defaultSettings(): AppSettings {
  return {
    libraryDir: 'app-sandbox/games',
    downloadsDir: 'app-sandbox/downloads',
    defaultPlatform: 'Android',
    autoDeleteArchives: true,
    adBlockEnabled: false,
    sfwBlurCovers: false,
    minimizeToTray: false,
    desktopNotifications: false,
    autoCheckUpdatesOnLaunch: true,
    scheduledUpdates: [],
    accentPreset: 'crimson',
    viewMode: 'grid',
    privacyPinEnabled: false,
    globalExcludedTags: [],
    mirrorPriority: [...DEFAULT_MIRROR_PRIORITY],
    maxConcurrentDownloads: 2,
    speedLimitKBps: 0,
    hideInstalledGamesPrompt: false,
  };
}

async function loadJson<T>(key: string, fallback: T): Promise<T> {
  const { value } = await Preferences.get({ key });
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function saveJson<T>(key: string, value: T): Promise<void> {
  await Preferences.set({ key, value: JSON.stringify(value) });
}

async function loadSettings(): Promise<AppSettings> {
  const stored = await loadJson<Partial<AppSettings>>(SETTINGS_KEY, {});
  const defaults = defaultSettings();
  const savedPriority = Array.isArray(stored.mirrorPriority)
    ? stored.mirrorPriority.filter((slug) => isSupportedHost(slug))
    : [];
  for (const slug of DEFAULT_MIRROR_PRIORITY) {
    if (!savedPriority.includes(slug)) savedPriority.push(slug);
  }
  return {
    ...defaults,
    ...stored,
    mirrorPriority: savedPriority.length > 0 ? savedPriority : defaults.mirrorPriority,
  };
}

async function loadLibraryMap(): Promise<Record<string, LibraryGame>> {
  return loadJson<Record<string, LibraryGame>>(LIBRARY_KEY, {});
}

async function saveLibraryMap(map: Record<string, LibraryGame>): Promise<void> {
  await saveJson(LIBRARY_KEY, map);
  emit('libraryUpdated', Object.values(map).sort((a, b) => b.installedAt - a.installedAt));
}

async function loadCollections(): Promise<LibraryCollection[]> {
  const stored = await loadJson<LibraryCollection[] | null>(COLLECTIONS_KEY, null);
  return Array.isArray(stored) && stored.length > 0 ? stored : [...DEFAULT_COLLECTIONS];
}

// ── PIN hashing via WebCrypto PBKDF2-SHA256 ──────────────────────────────

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    base,
    256
  );
  return new Uint8Array(bits);
}

async function hashPin(pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePinHash(pin, salt);
  return `pbkdf2-sha256$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

async function verifyStoredPin(pin: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2-sha256') return false;
  const [, saltHex, expectedHex] = parts;
  if (
    !/^[0-9a-f]+$/i.test(saltHex) ||
    !/^[0-9a-f]+$/i.test(expectedHex) ||
    expectedHex.length % 2 !== 0
  ) {
    return false;
  }
  const actual = await derivePinHash(pin, hexToBytes(saltHex));
  return timingSafeEqual(actual, hexToBytes(expectedHex));
}

// ── Network & Session Helpers ────────────────────────────────────────────

interface HttpReply {
  status: number;
  url: string;
  text: string;
  headers: Record<string, string>;
}

const memCache = new Map<string, { value: unknown; expiresAt: number }>();

function memGet<T>(key: string): T | null {
  const hit = memCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function memSet<T>(key: string, value: T, ttlMs: number): void {
  memCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function httpRequest(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    data?: string;
    withLzSession?: boolean;
  } = {}
): Promise<HttpReply> {
  const useSession = init.withLzSession !== false && url.startsWith(LEWDZONE_BASE_URL);
  const session = useSession
    ? await HelixSafeBrowser.getSessionInfo({ url }).catch(() => ({
        userAgent: FALLBACK_UA,
        cookieHeader: '',
      }))
    : { userAgent: FALLBACK_UA, cookieHeader: '' };

  const headers: Record<string, string> = {
    'User-Agent': session.userAgent || FALLBACK_UA,
    'Accept-Language': 'en-US,en;q=0.9',
    ...(useSession ? { Referer: `${LEWDZONE_BASE_URL}/` } : {}),
    ...(init.headers ?? {}),
  };
  if (useSession && session.cookieHeader && !headers['Cookie']) {
    headers['Cookie'] = session.cookieHeader;
  }

  const res = await CapacitorHttp.request({
    url,
    method: init.method ?? 'GET',
    headers,
    data: init.data,
    responseType: 'text',
  });
  const text =
    typeof res.data === 'string'
      ? res.data
      : res.data === undefined || res.data === null
        ? ''
        : JSON.stringify(res.data);

  return {
    status: res.status,
    url: res.url || url,
    text,
    headers: res.headers ?? {},
  };
}

async function fetchHtml(url: string): Promise<string> {
  const res = await httpRequest(url, {
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });
  if (res.status < 200 || res.status >= 400) {
    throw new Error(`HTTP ${res.status} loading ${url}`);
  }
  return res.text;
}

async function fetchJson<T>(url: string, init?: { method?: string; headers?: Record<string, string>; data?: string }): Promise<{ status: number; ok: boolean; url: string; data: T }> {
  const res = await httpRequest(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  let data: T;
  try {
    data = (res.text ? JSON.parse(res.text) : {}) as T;
  } catch {
    data = {} as T;
  }
  return {
    status: res.status,
    ok: res.status >= 200 && res.status < 400,
    url: res.url,
    data,
  };
}

// ── Auth State ───────────────────────────────────────────────────────────

let cachedAuth: LewdZoneAuthState = { isAuthenticated: false, user: null };

async function setAuthState(next: LewdZoneAuthState): Promise<void> {
  cachedAuth = next;
  await saveJson(AUTH_CACHE_KEY, next);
  emit('authChanged', next);
}

function getUsername(value?: string | null): string | undefined {
  const trimmed = (value || '').trim();
  return trimmed && !trimmed.includes('@') ? trimmed : undefined;
}

async function refreshAuthState(): Promise<LewdZoneAuthState> {
  try {
    const res = await fetchJson<{
      user?: {
        id?: string | number;
        username?: string | null;
        displayName?: string | null;
        name?: string | null;
        email?: string | null;
        image?: string | null;
      };
    }>(`${LEWDZONE_BASE_URL}/api/auth/session`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return cachedAuth;
    const payload = res.data;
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
      const hintRaw = await HelixSecureStorage.getSecret({ key: SLOT_AUTH_HINT }).catch(() => ({ value: null }));
      let hintName: string | undefined;
      if (hintRaw.value) {
        try {
          const parsed = JSON.parse(hintRaw.value) as { userId?: string; lastUsername?: string };
          if (parsed.userId === id) hintName = parsed.lastUsername;
        } catch {
          // ignore malformed hint
        }
      }
      const sessionUsername =
        getUsername(payload.user.displayName) ||
        getUsername(payload.user.username) ||
        getUsername(payload.user.name);
      const user: LewdZoneUserProfile = {
        id,
        name: sessionUsername || hintName || 'LewdZone Member',
        email: payload.user.email ? String(payload.user.email) : undefined,
        image: payload.user.image ? String(payload.user.image) : undefined,
        profileUrl: `${LEWDZONE_BASE_URL}/profile/`,
      };
      await setAuthState({ isAuthenticated: true, user });
      return cachedAuth;
    }
    await setAuthState({ isAuthenticated: false, user: null });
    return cachedAuth;
  } catch {
    return cachedAuth;
  }
}

// ── Pending Install Metadata & Mirror Health ─────────────────────────────

interface PendingInstallMeta {
  slug: string;
  title: string;
  developer: string;
  engine: string;
  coverUrl: string;
  version: string;
  tags: string[];
  packageName?: string;
}

const pendingInstallBySlug = new Map<string, PendingInstallMeta>();
const transientResolvingTasks = new Map<string, DownloadTask>();
let nativeTasksCache: DownloadTask[] = [];
let mirrorHealthCache: Record<string, MirrorHealthRecord> = {};

function mergedDownloadTasks(): DownloadTask[] {
  return [...transientResolvingTasks.values(), ...nativeTasksCache];
}

function broadcastDownloads(): void {
  emit('downloadsUpdated', mergedDownloadTasks());
}

async function persistPendingMeta(meta: PendingInstallMeta): Promise<void> {
  pendingInstallBySlug.set(meta.slug, meta);
  const stored = await loadJson<Record<string, PendingInstallMeta>>(PENDING_META_KEY, {});
  stored[meta.slug] = meta;
  await saveJson(PENDING_META_KEY, stored);
}

async function recordInstalledGame(slug: string, packageName: string): Promise<void> {
  if (!slug || !packageName) return;
  const storedMeta = await loadJson<Record<string, PendingInstallMeta>>(PENDING_META_KEY, {});
  const meta = pendingInstallBySlug.get(slug) ?? storedMeta[slug];
  const lib = await loadLibraryMap();
  const existing = lib[slug];
  const next: LibraryGame = {
    slug,
    title: meta?.title || existing?.title || slug,
    developer: meta?.developer || existing?.developer || 'LewdZone',
    engine: meta?.engine || existing?.engine || 'Android APK',
    coverUrl: meta?.coverUrl || existing?.coverUrl || '',
    installedVersion: meta?.version || existing?.installedVersion || '1.0',
    latestKnownVersion: meta?.version || existing?.latestKnownVersion,
    hasUpdate: false,
    managedByLauncher: true,
    installDir: existing?.installDir || `android-package://${packageName}`,
    executablePath: packageName,
    executableType: 'apk',
    platform: 'android',
    androidPackageName: packageName,
    installedAt: existing?.installedAt || Date.now(),
    playtimeSeconds: existing?.playtimeSeconds || 0,
    favorite: existing?.favorite || false,
    collections: existing?.collections || [],
    tags: meta?.tags || existing?.tags || [],
  };
  lib[slug] = next;
  await saveLibraryMap(lib);

  const settings = await loadSettings();
  if (settings.hideInstalledGamesPrompt) {
    await HelixAndroidGames.openHiddenAppsMenu({ packageName }).catch(() => undefined);
  }
}

async function setMirrorHealth(mirror: MirrorLink, status: MirrorHealthRecord['status'], detail?: string): Promise<void> {
  const key = `${mirror.host}:${mirror.platform}:${mirror.variant}`;
  mirrorHealthCache[key] = { key, host: mirror.host, status, detail, updatedAt: Date.now() };
  await saveJson(HEALTH_CACHE_KEY, mirrorHealthCache).catch(() => undefined);
}

function rankAndroidMirrors(
  mirrors: MirrorLink[],
  preferredPlatform: MirrorPlatform,
  priorityOrder: string[],
  variantFilter?: string
): MirrorLink[] {
  const pool = mirrors.filter((m) => m.platform === preferredPlatform && m.tier !== 'dead');
  const filtered = variantFilter
    ? pool.filter((m) => m.variant.toLowerCase() === variantFilter.toLowerCase())
    : pool;
  const target = filtered.length > 0 ? filtered : pool;

  const score = (m: MirrorLink): number => {
    const idx = priorityOrder.indexOf(m.host);
    const hostScore = idx === -1 ? 500 : idx * 10;
    const tierPenalty = m.tier === 'native' ? 0 : 1000;
    const splitPenalty = !variantFilter && m.splitPart ? 2000 : 0;
    const patchPenalty = !variantFilter && /update only|patch|dlc|compressed/i.test(m.variant) ? 1500 : 0;
    return hostScore + tierPenalty + splitPenalty + patchPenalty;
  };
  return [...target].sort((a, b) => score(a) - score(b));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractResponseCookies(headers: Record<string, string>): string {
  const raw = headers['set-cookie'] || headers['Set-Cookie'] || '';
  if (!raw) return '';
  return raw
    .split(/,(?=[^;,=\s]+=[^;,]+)/g)
    .map((chunk) => chunk.split(';')[0].trim())
    .filter((pair) => pair.includes('='))
    .join('; ');
}

function looksLikeBotGate(status: number, html: string): boolean {
  return status === 403 || status === 503 || /cf-turnstile|just a moment|g-recaptcha|hcaptcha/i.test(html);
}

async function resolveAnonzipAndroid(
  url: string,
  onStatus: (stage: DownloadTask['stage'], msg: string) => void
): Promise<{ url: string; fileName?: string; cookieHeader?: string }> {
  onStatus('resolving_host', 'Loading Anonzip mirror page...');
  const res = await httpRequest(url, { withLzSession: false });
  if (res.status === 404) throw new Error('File removed or expired on Anonzip (404).');
  const ct = (res.headers['content-type'] || res.headers['Content-Type'] || '').toLowerCase();
  if (ct && !ct.includes('text/html')) {
    return { url: res.url || url };
  }
  if (looksLikeBotGate(res.status, res.text)) {
    throw new Error('Anonzip requested browser verification; try another in-app mirror.');
  }
  const hrefM =
    res.text.match(/<a[^>]*id=["']go["'][^>]*href=["']([^"']+)["']/i) ||
    res.text.match(/<a[^>]*href=["']([^"']+)["'][^>]*id=["']go["']/i);
  if (!hrefM) {
    throw new Error('Could not locate Anonzip direct download link.');
  }
  const waitM =
    res.text.match(/id=["']go["'][^>]*data-wait=["'](\d+)["']/i) ||
    res.text.match(/data-wait=["'](\d+)["']/i);
  const waitSec = waitM ? Math.min(30, parseInt(waitM[1], 10)) : 10;
  for (let s = waitSec + 1; s > 0; s--) {
    onStatus('resolving_host', `Waiting for Anonzip download slot (${s}s)...`);
    await sleep(1000);
  }
  const nameM = res.text.match(/<h1[^>]*class=["']fname["'][^>]*>([^<]+)<\/h1>/i);
  const cookies = extractResponseCookies(res.headers);
  return {
    url: new URL(hrefM[1], res.url || url).toString(),
    fileName: nameM ? nameM[1].trim() : undefined,
    cookieHeader: cookies || undefined,
  };
}

async function resolveFileKnotAndroid(
  url: string,
  onStatus: (stage: DownloadTask['stage'], msg: string) => void
): Promise<{ url: string; fileName?: string; cookieHeader?: string }> {
  onStatus('resolving_host', 'Loading FileKnot official mirror...');
  const saved = await HelixSecureStorage.getSecret({ key: SLOT_FILEKNOT }).catch(() => ({ value: null }));
  const userCookie = saved.value || '';
  const res = await httpRequest(url, {
    withLzSession: false,
    headers: userCookie ? { Cookie: userCookie } : undefined,
  });
  if (res.status === 404) throw new Error('File not found on FileKnot (404).');
  const ct = (res.headers['content-type'] || res.headers['Content-Type'] || '').toLowerCase();
  if (ct && !ct.includes('text/html')) {
    return { url: res.url || url, cookieHeader: userCookie || undefined };
  }
  if (looksLikeBotGate(res.status, res.text)) {
    throw new Error('FileKnot requested human verification; try Pixeldrain or Gofile.');
  }
  const nextM = res.text.match(/var\s+nextLink\s*=\s*"([^"]+)"/);
  if (!nextM) {
    throw new Error('FileKnot download link not found on mirror page.');
  }
  const nextLink = nextM[1].replace(/\\\//g, '/');
  const secM = res.text.match(/var\s+seconds\s*=\s*(\d+)/);
  const waitSec = secM ? Math.min(35, Math.max(1, parseInt(secM[1], 10))) : 15;
  for (let s = waitSec + 1; s > 0; s--) {
    onStatus('resolving_host', `Waiting for FileKnot download timer (${s}s)...`);
    await sleep(1000);
  }
  const cookies = [userCookie, extractResponseCookies(res.headers)].filter(Boolean).join('; ');
  return {
    url: new URL(nextLink, res.url || url).toString(),
    cookieHeader: cookies || undefined,
  };
}

async function resolveTransfazeAndroid(
  url: string,
  onStatus: (stage: DownloadTask['stage'], msg: string) => void
): Promise<{ url: string; fileName?: string; cookieHeader?: string }> {
  onStatus('resolving_host', 'Loading Transfaze official mirror...');
  const saved = await HelixSecureStorage.getSecret({ key: SLOT_TRANSFAZE }).catch(() => ({ value: null }));
  const userCookie = saved.value || '';
  const res = await httpRequest(url, {
    withLzSession: false,
    headers: userCookie ? { Cookie: userCookie } : undefined,
  });
  if (res.status === 404 || /File Not Found/i.test(res.text)) {
    throw new Error('File not found on Transfaze.');
  }
  if (looksLikeBotGate(res.status, res.text)) {
    throw new Error('Transfaze requested human verification; try Pixeldrain or Gofile.');
  }
  const cookies = [userCookie, extractResponseCookies(res.headers)].filter(Boolean).join('; ');
  const idM = res.text.match(/name=["']id["'][^>]*value=["']([^"']+)["']/i);
  const fnameM = res.text.match(/name=["']fname["'][^>]*value=["']([^"']*)["']/i);
  if (!idM) {
    throw new Error('Transfaze step-1 download form was not found.');
  }

  onStatus('resolving_host', 'Requesting Transfaze download ticket...');
  const step2Res = await httpRequest(res.url || url, {
    method: 'POST',
    withLzSession: false,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: res.url || url,
      ...(cookies ? { Cookie: cookies } : {}),
    },
    data: new URLSearchParams({
      op: 'download1',
      usr_login: '',
      id: idM[1],
      fname: fnameM ? fnameM[1] : '',
      referer: '',
      method_free: 'Free Download',
    }).toString(),
  });
  if (looksLikeBotGate(step2Res.status, step2Res.text) || /captcha/i.test(step2Res.text)) {
    throw new Error('Transfaze step 2 requested CAPTCHA verification; try Pixeldrain or Gofile.');
  }
  const cookies2 = [cookies, extractResponseCookies(step2Res.headers)].filter(Boolean).join('; ');
  const directM = step2Res.text.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i);
  if (directM) {
    return {
      url: directM[1],
      fileName: fnameM?.[1] || undefined,
      cookieHeader: cookies2 || undefined,
    };
  }
  const randM = step2Res.text.match(/name=["']rand["'][^>]*value=["']([^"']+)["']/i);
  if (!randM) {
    throw new Error('Transfaze direct link was not returned.');
  }
  const countdownM = step2Res.text.match(/<span[^>]*class=["']seconds["'][^>]*>(\d+)<\/span>/i);
  const waitSec = countdownM ? Math.min(45, parseInt(countdownM[1], 10)) : 10;
  for (let s = waitSec + 1; s > 0; s--) {
    onStatus('resolving_host', `Waiting for Transfaze timer (${s}s)...`);
    await sleep(1000);
  }
  const step3Res = await httpRequest(res.url || url, {
    method: 'POST',
    withLzSession: false,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: res.url || url,
      ...(cookies2 ? { Cookie: cookies2 } : {}),
    },
    data: new URLSearchParams({
      op: 'download2',
      id: idM[1],
      rand: randM[1],
      referer: res.url || url,
      method_free: 'Free Download',
      method_premium: '',
    }).toString(),
  });
  const finalM =
    step3Res.text.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i) ||
    step3Res.text.match(/<a[^>]*id=["']downloadbtn["'][^>]*href=["']([^"']+)["']/i);
  if (finalM) {
    return {
      url: new URL(finalM[1], res.url || url).toString(),
      fileName: fnameM?.[1] || undefined,
      cookieHeader: cookies2 || undefined,
    };
  }
  if (step3Res.url && step3Res.url !== (res.url || url) && /\.(apk|apks|xapk|zip)(\?|#|$)/i.test(step3Res.url)) {
    return {
      url: step3Res.url,
      fileName: fnameM?.[1] || undefined,
      cookieHeader: cookies2 || undefined,
    };
  }
  throw new Error('Could not resolve direct stream from Transfaze.');
}

async function resolveTransferLinkForAndroid(
  mirror: MirrorLink,
  onStatus: (stage: DownloadTask['stage'], msg: string) => void
): Promise<{ url: string; fileName?: string; cookieHeader?: string }> {
  if (!isSupportedHost(mirror.host)) {
    throw new Error(`${mirror.hostLabel || mirror.host} is not a supported in-app download provider.`);
  }

  let targetUrl = mirror.directUrl || '';
  const token = mirror.token || (targetUrl ? extractTokenFromHref(targetUrl) || undefined : undefined);

  if (!targetUrl && token) {
    onStatus('resolving_transfer', 'Contacting LewdZone transfer gate...');
    const startRes = await fetchJson<TransferStartResponse>(GO_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: LEWDZONE_BASE_URL,
        Referer: `${LEWDZONE_BASE_URL}/go/`,
      },
      data: JSON.stringify({ action: 'start', token }),
    });
    const start = startRes.data;
    if (!start.ok || start.captcha || !start.ticket) {
      throw new Error(
        start.captcha
          ? 'Mirror requested human CAPTCHA verification at LewdZone transfer gate.'
          : start.error || 'LewdZone transfer gate could not start this mirror.'
      );
    }

    const waitSec = Math.max(1, Number(start.wait ?? 9));
    for (let s = waitSec + 1; s > 0; s--) {
      onStatus('waiting_transfer', `Waiting for ${mirror.hostLabel} link (${s}s)...`);
      await sleep(1000);
    }

    for (let attempt = 0; attempt <= 4; attempt++) {
      const rev = await fetchJson<TransferRevealResponse>(GO_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: LEWDZONE_BASE_URL,
          Referer: `${LEWDZONE_BASE_URL}/go/`,
        },
        data: JSON.stringify({ action: 'reveal', token, ticket: start.ticket }),
      });
      if (rev.data.ok && rev.data.url) {
        targetUrl = sanitizeRevealedUrl(rev.data.url);
        break;
      }
      if (rev.data.retry_in && attempt < 4) {
        await sleep((Number(rev.data.retry_in) + 1) * 1000);
        continue;
      }
      throw new Error(rev.data.error || 'Could not reveal destination mirror URL.');
    }
  }

  if (!targetUrl) {
    throw new Error('Mirror does not contain a valid URL.');
  }

  const host = mirror.host.toLowerCase();
  if (host === 'pixeldrain' || /pixeldrain\.com/i.test(targetUrl)) {
    const match = targetUrl.match(/pixeldrain\.com\/(?:u|l)\/([A-Za-z0-9_-]+)/i);
    if (match) {
      const id = match[1];
      if (targetUrl.includes('/l/')) {
        const listRes = await httpRequest(`https://pixeldrain.com/api/list/${id}`, { withLzSession: false });
        if (listRes.status >= 200 && listRes.status < 400) {
          const parsed = JSON.parse(listRes.text) as { files?: Array<{ id: string; name: string }> };
          const first = parsed.files?.[0];
          if (first) {
            return { url: `https://pixeldrain.com/api/file/${first.id}?download`, fileName: first.name };
          }
        }
      } else {
        const infoRes = await httpRequest(`https://pixeldrain.com/api/file/${id}/info`, { withLzSession: false });
        if (infoRes.status === 404) throw new Error('File removed on Pixeldrain (404)');
        if (infoRes.status >= 200 && infoRes.status < 400) {
          const info = JSON.parse(infoRes.text) as { name?: string; can_download?: boolean; availability_message?: string };
          if (info.can_download === false) {
            throw new Error(info.availability_message || 'Pixeldrain file unavailable');
          }
          return { url: `https://pixeldrain.com/api/file/${id}?download`, fileName: info.name };
        }
      }
    }
  }

  if (host === 'gofile' || /gofile\.io/i.test(targetUrl)) {
    const match = targetUrl.match(/gofile\.io\/d\/([A-Za-z0-9_-]+)/i);
    if (match) {
      onStatus('resolving_host', 'Resolving Gofile direct stream...');
      const saved = await HelixSecureStorage.getSecret({ key: SLOT_GOFILE }).catch(() => ({ value: null }));
      let acct = saved.value || '';
      if (!acct) {
        const accRes = await httpRequest('https://api.gofile.io/accounts', {
          method: 'POST',
          withLzSession: false,
        });
        if (accRes.status >= 200 && accRes.status < 400) {
          const parsed = JSON.parse(accRes.text) as { data?: Record<string, unknown> };
          const val = parsed.data?.['token'];
          if (typeof val === 'string') acct = val;
        }
      }
      if (acct) {
        const contents = await httpRequest(`https://api.gofile.io/contents/${match[1]}?wt=4fd6sg89d7s6`, {
          withLzSession: false,
          headers: { Authorization: `Bearer ${acct}` },
        });
        if (contents.status >= 200 && contents.status < 400) {
          const parsed = JSON.parse(contents.text) as {
            status?: string;
            data?: { children?: Record<string, { type?: string; name?: string; size?: number; link?: string }> };
          };
          const files = Object.values(parsed.data?.children || {}).filter((f) => f.type === 'file' && f.link);
          files.sort((a, b) => (b.size || 0) - (a.size || 0));
          if (files[0]?.link) {
            return {
              url: files[0].link,
              fileName: files[0].name,
              cookieHeader: `accountToken=${acct}`,
            };
          }
        }
      }
    }
  }

  if (host === 'anonzip' || /anonzip\.com/i.test(targetUrl)) {
    return resolveAnonzipAndroid(targetUrl, onStatus);
  }
  if (host === 'fileknot' || /fileknot\.io/i.test(targetUrl)) {
    return resolveFileKnotAndroid(targetUrl, onStatus);
  }
  if (host === 'transfaze' || /transfaze\.com/i.test(targetUrl)) {
    return resolveTransfazeAndroid(targetUrl, onStatus);
  }
  if (host === 'mega' || /mega\.nz/i.test(targetUrl)) {
    throw new Error('MEGA encrypted downloads require desktop LZ Launcher.');
  }

  if (/\.(apk|apks|xapk|zip)(\?|#|$)/i.test(targetUrl) || host === 'catbox') {
    return { url: targetUrl };
  }

  throw new Error(`Could not resolve a direct download stream from ${mirror.hostLabel}.`);
}

async function queueMirrorDownload(game: GameDetail, mirror: MirrorLink): Promise<DownloadTask> {
  const tempId = `resolving-${game.slug}-${Date.now()}`;
  const tempTask: DownloadTask = {
    id: tempId,
    gameSlug: game.slug,
    gameTitle: game.title,
    gameVersion: game.version || '',
    gameCover: game.coverUrl || '',
    gameEngine: game.engine || '',
    gameDeveloper: game.developer || '',
    platform: mirror.platform,
    variant: mirror.variant || '',
    host: mirror.host,
    stage: 'resolving_transfer',
    stageMessage: `Preparing ${mirror.hostLabel || mirror.host}...`,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: game.expectedSizeBytes || 0,
    speedBytesPerSec: 0,
    attemptsLog: [`Selected ${mirror.hostLabel || mirror.host} (${mirror.platform})`],
    startedAt: Date.now(),
  };

  transientResolvingTasks.set(tempId, tempTask);
  broadcastDownloads();

  await persistPendingMeta({
    slug: game.slug,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    coverUrl: game.coverUrl,
    version: game.version,
    tags: game.tags.map((t) => t.label),
  });

  const updateStage = (stage: DownloadTask['stage'], stageMessage: string) => {
    const cur = transientResolvingTasks.get(tempId);
    if (!cur) return;
    cur.stage = stage;
    cur.stageMessage = stageMessage;
    cur.attemptsLog.push(stageMessage);
    broadcastDownloads();
  };

  try {
    const resolved = await resolveTransferLinkForAndroid(mirror, updateStage);
    const settings = await loadSettings();
    const { task } = await HelixAndroidGames.startDownload({
      gameSlug: game.slug,
      gameTitle: game.title,
      gameVersion: game.version || '',
      gameCover: game.coverUrl || '',
      gameEngine: game.engine || '',
      gameDeveloper: game.developer || '',
      platform: mirror.platform,
      variant: mirror.variant || '',
      host: mirror.host,
      url: resolved.url,
      cookieHeader: resolved.cookieHeader,
      fileName: resolved.fileName,
      maxConcurrentDownloads: settings.maxConcurrentDownloads,
    });
    transientResolvingTasks.delete(tempId);
    await setMirrorHealth(mirror, 'ok');
    broadcastDownloads();
    return task;
  } catch (err) {
    transientResolvingTasks.delete(tempId);
    const message = err instanceof Error ? err.message : String(err);
    await setMirrorHealth(mirror, /404|removed|expired/i.test(message) ? 'dead' : 'failed', message);
    broadcastDownloads();
    throw err;
  }
}

// ── Bridge Registration ──────────────────────────────────────────────────

let bridgeInstalled = false;

export function installCapacitorBridge(): boolean {
  if (bridgeInstalled) return true;
  if (!Capacitor.isNativePlatform() || window.desktop) return false;
  bridgeInstalled = true;

  const platform = Capacitor.getPlatform();
  document.documentElement.dataset.platform = platform;

  void loadJson<LewdZoneAuthState>(AUTH_CACHE_KEY, cachedAuth).then((saved) => {
    cachedAuth = saved;
    void refreshAuthState();
  });
  void loadJson<Record<string, MirrorHealthRecord>>(HEALTH_CACHE_KEY, {}).then((saved) => {
    mirrorHealthCache = saved;
  });
  void HelixAndroidGames.listDownloads()
    .then(({ tasks }) => {
      nativeTasksCache = tasks;
      broadcastDownloads();
    })
    .catch(() => undefined);

  void App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) {
      window.history.back();
    } else {
      void App.minimizeApp();
    }
  });

  void App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) return;
    void (async () => {
      const pending = [...pendingInstallBySlug.values()];
      for (const item of pending) {
        if (!item.packageName) continue;
        const { installed } = await HelixAndroidGames.isInstalled({ packageName: item.packageName }).catch(
          () => ({ installed: false })
        );
        if (installed) {
          pendingInstallBySlug.delete(item.slug);
          await recordInstalledGame(item.slug, item.packageName);
        }
      }
    })();
  });

  void HelixAndroidGames.addListener('downloadsUpdated', (payload) => {
    nativeTasksCache = payload.tasks || [];
    broadcastDownloads();
  });

  void HelixAndroidGames.addListener('downloadCompleted', (payload) => {
    void (async () => {
      if (!payload.apkPath) return;
      const existing = pendingInstallBySlug.get(payload.task.gameSlug);
      await persistPendingMeta({
        slug: payload.task.gameSlug,
        title: existing?.title || payload.task.gameTitle || payload.task.gameSlug,
        developer: existing?.developer || payload.task.gameDeveloper || 'LewdZone',
        engine: existing?.engine || payload.task.gameEngine || 'Android APK',
        coverUrl: existing?.coverUrl || payload.task.gameCover || '',
        version: existing?.version || payload.task.gameVersion || '',
        tags: existing?.tags || [],
        packageName: payload.packageName,
      });
      const installRes = await HelixAndroidGames.installApk({
        apkPath: payload.apkPath,
        apkPaths: payload.apkPaths,
        slug: payload.task.gameSlug,
      }).catch(() => null);
      if (installRes?.packageName) {
        const meta = pendingInstallBySlug.get(payload.task.gameSlug);
        if (meta) {
          meta.packageName = installRes.packageName;
          await persistPendingMeta(meta);
        }
      }
    })();
  });

  void HelixAndroidGames.addListener('installResult', (payload) => {
    if (payload.ok && payload.slug && payload.packageName) {
      pendingInstallBySlug.delete(payload.slug);
      void recordInstalledGame(payload.slug, payload.packageName);
    }
  });

  const getStorePathRef = async (ref: string, defaultPrefix: string): Promise<string> => {
    const trimmed = (ref || '').trim();
    if (!trimmed) return '';
    let p: string;
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
      p = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed).pathname;
    } else if (trimmed.startsWith('/')) {
      p = trimmed;
    } else {
      p = `${defaultPrefix}${trimmed.split('/').map(encodeURIComponent).join('/')}`;
    }
    return p.endsWith('/') ? p : `${p}/`;
  };

  const bridge: DesktopBridge = {
    app: {
      getInfo: async () => {
        const info = await App.getInfo().catch(() => null);
        return {
          name: info?.name || 'LZ Launcher',
          version: info?.version || '0.0.0',
          electron: '',
          chrome: '',
          node: '',
          platform,
          windowControls: 'native',
          isPackaged: true,
        };
      },
      openExternal: async (url: string) => {
        await Browser.open({ url });
        return true;
      },
      quit: async () => {
        await App.exitApp();
      },
    },

    window: {
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      openWebGame: async (title: string, url: string) => {
        await HelixSafeBrowser.openBrowser({ url, title, closeOnDownload: false });
      },
      openFolder: async () => {},
      pickDirectory: async () => null,
      pickExecutable: async () => null,
    },

    store: {
      getHome: async (forceRefresh = false) => {
        const key = 'home';
        if (!forceRefresh) {
          const hit = memGet<Awaited<ReturnType<DesktopBridge['store']['getHome']>>>(key);
          if (hit) return hit;
        }
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/`);
        const rails = parseHomeRailsHtml(html);
        const data = {
          featured: parseHomeFeaturedHtml(html, rails.popular),
          popular: rails.popular.slice(0, 12),
          recentlyUpdated: rails.recentlyUpdated.slice(0, 12),
          newGames: rails.newGames.slice(0, 12),
          topRated: rails.topRated.slice(0, 12),
          completed: rails.completed.slice(0, 12),
          discordUrl: parseSiteDiscordUrl(html),
        };
        memSet(key, data, 5 * 60 * 1000);
        return data;
      },
      getCatalog: async (query) => {
        const { page, url } = buildCatalogUrl(query);
        const key = `catalog:${url}`;
        const hit = memGet<ReturnType<typeof parseCatalogHtml>>(key);
        if (hit) return hit;
        const html = await fetchHtml(url);
        const res = parseCatalogHtml(html, page);
        memSet(key, res, 10 * 60 * 1000);
        return res;
      },
      getFeedPage: async (req) => {
        const page = Math.max(1, Math.floor(req.page || 1));
        const pageSize = Math.max(1, Math.min(64, Math.floor(req.pageSize || 8)));
        const query = req.query ?? {};
        const start = (page - 1) * pageSize;
        const end = page * pageSize;
        const seen = new Set<string>();
        const pool: ReturnType<typeof parseCatalogHtml>['games'] = [];
        let upstreamPage = 1;
        let totalUpstreamPages = 1;
        let upstreamPerPage = 24;
        let title = 'Browse Catalog';
        let fetchedUpstreamPages = 0;
        while (pool.length < end && upstreamPage <= totalUpstreamPages && fetchedUpstreamPages < 4) {
          const { url } = buildCatalogUrl({ ...query, page: upstreamPage });
          const cacheKey = `catalog:${url}`;
          let res = !req.forceRefresh ? memGet<ReturnType<typeof parseCatalogHtml>>(cacheKey) : null;
          if (!res) {
            const html = await fetchHtml(url);
            res = parseCatalogHtml(html, upstreamPage);
            memSet(cacheKey, res, 10 * 60 * 1000);
            fetchedUpstreamPages += 1;
          }
          totalUpstreamPages = Math.max(totalUpstreamPages, res.totalPages || upstreamPage);
          if (res.games.length > 0) upstreamPerPage = res.games.length;
          if (res.title) title = res.title;
          if (res.games.length === 0) break;
          for (const g of res.games) {
            if (!g.slug || seen.has(g.slug)) continue;
            seen.add(g.slug);
            pool.push(g);
          }
          upstreamPage += 1;
        }
        const games = pool.slice(start, end);
        const exhausted = upstreamPage > totalUpstreamPages;
        const hasNext = pool.length > end || !exhausted;
        const totalPages = exhausted
          ? Math.max(1, Math.ceil(pool.length / pageSize))
          : Math.max(page + (hasNext ? 1 : 0), Math.ceil((totalUpstreamPages * upstreamPerPage) / pageSize));
        return { games, page, pageSize, totalPages, hasNext, title, fetchedUpstreamPages };
      },
      getGameDetail: async (slug, forceRefresh = false, version) => {
        const ver = (version || '').trim();
        const key = `game:${slug}:${ver || 'latest'}:${cachedAuth.isAuthenticated ? cachedAuth.user?.id : 'guest'}`;
        if (!forceRefresh) {
          const hit = memGet<GameDetail>(key);
          if (hit) return hit;
        }
        const baseUrl = `${LEWDZONE_BASE_URL}/game/${encodeURIComponent(slug)}/`;
        const url = ver ? `${baseUrl}?ver=${encodeURIComponent(ver)}` : baseUrl;
        const html = await fetchHtml(url);
        let detail = parseGameDetailHtml(html, slug, url);
        if (cachedAuth.isAuthenticated) {
          try {
            const params = new URLSearchParams({ slug });
            if (ver) params.set('ver', ver);
            const mh = await fetchJson<unknown>(`${LEWDZONE_BASE_URL}/api/lz/more-hosts?${params.toString()}`);
            if (mh.ok) {
              const unlocked = parsePlatformsPayload(mh.data);
              if (unlocked.length > 0) {
                detail = {
                  ...detail,
                  mirrors: mergeMirrorLists(detail.mirrors, unlocked),
                  lockedMirrorsCount: 0,
                  lockedMirrorsSummary: undefined,
                };
              }
            }
          } catch {
            // keep official mirrors if /api/lz/more-hosts fails
          }
        }
        memSet(key, detail, 10 * 60 * 1000);
        return detail;
      },
      getTags: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<TagItem[]>('tags');
          if (hit) return hit;
        }
        try {
          const html = await fetchHtml(`${LEWDZONE_BASE_URL}/game-genres/`);
          const tags = parseCatalogTagsHtml(html);
          if (tags.length > 0) {
            memSet('tags', tags, 30 * 60 * 1000);
            return tags;
          }
        } catch {
          // fallback below
        }
        return CURATED_TAGS;
      },
      searchQuick: async (query) => {
        const q = query.trim();
        if (q.length < 2) return [];
        const res = await fetchJson<{
          games?: Array<{
            id?: number;
            title?: string;
            slug?: string;
            cover?: string;
            coverThumb?: string;
            engine?: string;
            developer?: string;
          }>;
        }>(`${LEWDZONE_BASE_URL}/api/search?q=${encodeURIComponent(q)}`);
        if (!res.ok) return [];
        return (res.data.games || [])
          .filter((g) => g?.slug && g?.title)
          .slice(0, 10)
          .map(
            (g): QuickSearchItem => ({
              id: Number(g.id || 0),
              title: String(g.title),
              slug: String(g.slug),
              coverUrl: resolveLewdZoneUrl(g.coverThumb || g.cover || ''),
              engine: String(g.engine || ''),
              developer: String(g.developer || ''),
            })
          );
      },
      getVersionNotes: async (slug, versionId) => {
        if (!slug || !versionId) return '';
        const res = await fetchJson<{ html?: string }>(
          `${LEWDZONE_BASE_URL}/api/lz/version-notes?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(String(versionId))}`
        );
        if (!res.ok) return '';
        return String(res.data.html || '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/on[a-z]+\s*=\s*(['"]).*?\1/gi, '');
      },
      getGameStats: async (slug) => {
        if (!slug) return null;
        const res = await fetchJson<{
          game?: { ratingAvg?: number; ratingCount?: number; viewCount?: number; versions?: number };
          stats?: { downloads?: { total?: number; last30?: number } };
        }>(`${LEWDZONE_BASE_URL}/api/lz/game-stats?slug=${encodeURIComponent(slug)}`);
        if (!res.ok) return null;
        return {
          ratingAvg: Number(res.data.game?.ratingAvg || 0),
          ratingCount: Number(res.data.game?.ratingCount || 0),
          viewCount: Number(res.data.game?.viewCount || 0),
          versionsCount: Number(res.data.game?.versions || 0),
          downloadsTotal: Number(res.data.stats?.downloads?.total || 0),
          downloadsLast30: Number(res.data.stats?.downloads?.last30 || 0),
        };
      },
      getGameComments: async (gameId) => {
        if (!gameId || gameId <= 0) return { comments: [], totalCount: 0 };
        const res = await fetchJson<{
          comments?: Array<{
            id?: number;
            body?: string;
            score?: number;
            pinned?: boolean;
            createdAt?: string;
            moreReplies?: number;
            replies?: unknown[];
            user?: { username?: string; displayName?: string | null };
          }>;
          totalCount?: number;
        }>(`${LEWDZONE_BASE_URL}/api/comments?gameId=${encodeURIComponent(String(gameId))}&limit=12`);
        if (!res.ok) return { comments: [], totalCount: 0 };
        const comments = (res.data.comments || []).map((c) => ({
          id: Number(c.id || 0),
          body: String(c.body || ''),
          score: Number(c.score || 0),
          username: String(c.user?.displayName || c.user?.username || 'Member'),
          createdAt: String(c.createdAt || ''),
          pinned: Boolean(c.pinned),
          repliesCount: Number(c.moreReplies || 0) + (Array.isArray(c.replies) ? c.replies.length : 0),
        }));
        return { comments, totalCount: Number(res.data.totalCount ?? comments.length) };
      },
      getDevelopers: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseDevelopersHtml>>('developers');
          if (hit) return hit;
        }
        const data = parseDevelopersHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/developers/`));
        memSet('developers', data, 30 * 60 * 1000);
        return data;
      },
      getBlogPosts: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseBlogHtml>>('blog');
          if (hit) return hit;
        }
        const data = parseBlogHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/blog/`));
        memSet('blog', data, 30 * 60 * 1000);
        return data;
      },
      getAzGames: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseAzGamesHtml>>('az');
          if (hit) return hit;
        }
        const data = parseAzGamesHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/a-z-games/`));
        memSet('az', data, 60 * 60 * 1000);
        return data;
      },
      getLeaderboard: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseLeaderboardHtml>>('leaderboard');
          if (hit) return hit;
        }
        const data = parseLeaderboardHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/leaderboard/`));
        memSet('leaderboard', data, 10 * 60 * 1000);
        return data;
      },
      getCommunityLists: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseProfileListsHtml>>('lists');
          if (hit) return hit;
        }
        const data = parseProfileListsHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/lists/`));
        memSet('lists', data, 30 * 60 * 1000);
        return data;
      },
      getListGames: async (listRef) => {
        const p = await getStorePathRef(listRef, '/lists/').catch(() => '');
        if (!p) return [];
        return parseProfileCollectionHtml(await fetchHtml(`${LEWDZONE_BASE_URL}${p}`));
      },
      getDeveloperGames: async (devRef) => {
        const p = await getStorePathRef(devRef, '/developer/').catch(() => '');
        if (!p) return [];
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}${p}`);
        const games = parseProfileCollectionHtml(html);
        return games.length > 0 ? games : parseCatalogHtml(html, 1).games;
      },
      getBlogPost: async (postRef) => {
        const p = await getStorePathRef(postRef, '/').catch(() => '');
        if (!p) return null;
        const slug = p.split('/').filter(Boolean).pop() || '';
        return parseBlogPostHtml(await fetchHtml(`${LEWDZONE_BASE_URL}${p}`), slug, `${LEWDZONE_BASE_URL}${p}`);
      },
      clearCache: async () => {
        memCache.clear();
      },
      getCacheStats: async () => ({
        entries: memCache.size,
        bytes: 0,
      }),
    },

    auth: {
      getState: async () => cachedAuth,
      refresh: refreshAuthState,
      loginWithCredentials: async (usernameOrEmail, password) => {
        const identifier = usernameOrEmail.trim();
        if (!identifier || !password) {
          throw new Error('Username/email and password are required.');
        }
        const csrfRes = await fetchJson<{ csrfToken?: string }>(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
          headers: { 'Cache-Control': 'no-cache' },
        });
        const csrfVal = csrfRes.data?.csrfToken || '';
        if (!csrfRes.ok || !csrfVal) {
          throw new Error('Could not initialize LewdZone sign-in.');
        }
        const form = new URLSearchParams({
          email: identifier,
          password,
          csrfToken: csrfVal,
          callbackUrl: `${LEWDZONE_BASE_URL}/`,
          json: 'true',
        });
        const postRes = await httpRequest(`${LEWDZONE_BASE_URL}/api/auth/callback/credentials`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Auth-Return-Redirect': '1',
            Origin: LEWDZONE_BASE_URL,
            Referer: `${LEWDZONE_BASE_URL}/login/`,
          },
          data: form.toString(),
        });
        if (postRes.status >= 400) {
          throw new Error(`Sign-in failed (HTTP ${postRes.status}).`);
        }
        const nextState = await refreshAuthState();
        if (!nextState.isAuthenticated) {
          throw new Error('Invalid credentials or human verification required.');
        }
        const hintName = getUsername(identifier);
        if (nextState.user && hintName && nextState.user.name === 'LewdZone Member') {
          await setAuthState({ ...nextState, user: { ...nextState.user, name: hintName } });
        }
        if (nextState.user?.id && hintName) {
          await HelixSecureStorage.setSecret({
            key: SLOT_AUTH_HINT,
            value: JSON.stringify({ userId: nextState.user.id, lastUsername: hintName }),
          }).catch(() => undefined);
        }
        return cachedAuth;
      },
      logout: async () => {
        try {
          const csrfRes = await fetchJson<{ csrfToken?: string }>(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
            headers: { 'Cache-Control': 'no-cache' },
          });
          if (csrfRes.data?.csrfToken) {
            await httpRequest(`${LEWDZONE_BASE_URL}/api/auth/signout`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Origin: LEWDZONE_BASE_URL,
              },
              data: new URLSearchParams({
                csrfToken: csrfRes.data.csrfToken,
                callbackUrl: `${LEWDZONE_BASE_URL}/`,
                json: 'true',
              }).toString(),
            });
          }
        } catch {
          // ignore network errors during logout
        }
        await HelixSafeBrowser.clearCookies().catch(() => undefined);
        await setAuthState({ isAuthenticated: false, user: null });
        return cachedAuth;
      },
      reportBrokenLink: async (payload) => {
        if (!cachedAuth.isAuthenticated) {
          return { ok: false, message: 'Sign in to your LewdZone account to submit broken link reports.' };
        }
        const res = await fetchJson<{ error?: string; message?: string }>(`${LEWDZONE_BASE_URL}/api/link-reports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
          data: JSON.stringify(payload),
        });
        if (res.status === 409) {
          return { ok: true, message: res.data.message || 'This mirror issue was already reported recently.' };
        }
        if (!res.ok) {
          return { ok: false, message: res.data.error || res.data.message || `Report failed (HTTP ${res.status}).` };
        }
        return { ok: true, message: res.data.message || 'Broken link report submitted. Thank you!' };
      },
      getGameStates: async (gameIds): Promise<LewdZoneGameUserState> => {
        const cleanIds = [...new Set(gameIds.filter((n) => Number.isFinite(n) && n > 0))];
        if (cleanIds.length === 0 || !cachedAuth.isAuthenticated) {
          return { favorites: {}, shelves: {} };
        }
        const res = await fetchJson<{ favorites?: number[]; shelves?: Record<string, string> }>(
          `${LEWDZONE_BASE_URL}/api/user/game-state?ids=${cleanIds.join(',')}`,
          { headers: { 'Cache-Control': 'no-cache' } }
        );
        if (!res.ok) return { favorites: {}, shelves: {} };
        const favorites: Record<number, boolean> = {};
        for (const id of res.data.favorites || []) favorites[Number(id)] = true;
        const shelves: Record<number, string> = {};
        for (const [k, v] of Object.entries(res.data.shelves || {})) shelves[Number(k)] = String(v);
        return { favorites, shelves };
      },
      toggleFavorite: async (gameId) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to manage remote favorites.');
        }
        const res = await fetchJson<{ is_favorited?: boolean }>(`${LEWDZONE_BASE_URL}/api/favorites/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
          data: JSON.stringify({ game_id: gameId }),
        });
        if (!res.ok) throw new Error(`LewdZone favorites API returned HTTP ${res.status}.`);
        return { ok: true, isFavorited: Boolean(res.data?.is_favorited) };
      },
      getProfileCollection: async (kind) => {
        if (!cachedAuth.isAuthenticated) return [];
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/profile/${kind}/`);
        return parseProfileCollectionHtml(html);
      },
      getProfileLists: async (): Promise<ProfileListItem[]> => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to view your lists.');
        }
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/profile/lists/`);
        return parseProfileListsHtml(html);
      },
      submitGameComment: async (gameId, body) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to comment.');
        }
        const res = await fetchJson<{ held?: boolean; message?: string; error?: string; comment?: { id?: number } }>(
          `${LEWDZONE_BASE_URL}/api/comments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: JSON.stringify({ body: body.trim(), gameId }),
          }
        );
        if (!res.ok) {
          throw new Error(res.data.message || res.data.error || `Comment failed (HTTP ${res.status}).`);
        }
        return {
          held: Boolean(res.data.held),
          message: res.data.message,
          commentId: res.data.comment?.id ? Number(res.data.comment.id) : undefined,
        };
      },
      getGameReviews: async (gameId) => {
        const res = await fetchJson<{
          overview?: { average?: number; totalCount?: number };
          reviewCount?: number;
          userRating?: number | null;
        }>(`${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`, {
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) throw new Error(`Could not load reviews (HTTP ${res.status}).`);
        const rating = Number(res.data.userRating);
        return {
          average: Number(res.data.overview?.average || 0),
          totalCount: Number(res.data.overview?.totalCount || 0),
          reviewCount: Number(res.data.reviewCount || 0),
          userRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
        };
      },
      submitGameReview: async (gameId, score, review) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to review games.');
        }
        const payload: { score: number; review?: string } = { score };
        if (review?.trim()) payload.review = review.trim();
        const res = await fetchJson<{ message?: string; error?: string; userRating?: number }>(
          `${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: JSON.stringify(payload),
          }
        );
        if (!res.ok) {
          throw new Error(res.data.message || res.data.error || `Review failed (HTTP ${res.status}).`);
        }
        return {
          userRating: Number(res.data.userRating || score),
          message: res.data.message,
        };
      },
      getRequests: async (status: GameRequestStatus, sort: 'votes' | 'new' = 'votes'): Promise<GameRequestItem[]> => {
        const query = new URLSearchParams();
        if (status !== 'open') query.set('status', status);
        if (sort === 'new') query.set('sort', 'new');
        const suffix = query.toString();
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/requests/${suffix ? `?${suffix}` : ''}`);
        return parseGameRequestsHtml(html, status);
      },
      getRequestUserState: async (requestIds): Promise<GameRequestUserState> => {
        const ids = [...new Set(requestIds.filter((id) => Number.isInteger(id) && id > 0))];
        if (!cachedAuth.isAuthenticated) return { signedIn: false, voted: [], mine: [] };
        if (ids.length === 0) return { signedIn: true, voted: [], mine: [] };
        const res = await fetchJson<{ signedIn?: boolean; voted?: number[]; mine?: number[] }>(
          `${LEWDZONE_BASE_URL}/api/requests/me?ids=${encodeURIComponent(ids.join(','))}`
        );
        if (!res.ok) return { signedIn: true, voted: [], mine: [] };
        return {
          signedIn: Boolean(res.data.signedIn),
          voted: res.data.voted || [],
          mine: res.data.mine || [],
        };
      },
      voteForRequest: async (requestId): Promise<GameRequestVoteResult> => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to vote for requests.');
        }
        const res = await fetchJson<{ voted?: boolean; votes?: number; error?: string; message?: string }>(
          `${LEWDZONE_BASE_URL}/api/requests/${requestId}/vote`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: '{}',
          }
        );
        if (!res.ok || typeof res.data.voted !== 'boolean' || typeof res.data.votes !== 'number') {
          throw new Error(res.data.message || res.data.error || `Vote failed (HTTP ${res.status}).`);
        }
        return { voted: res.data.voted, votes: res.data.votes };
      },
      getNotifications: async (limit = 20): Promise<{ notifications: LewdZoneNotification[]; unreadCount: number }> => {
        if (!cachedAuth.isAuthenticated) return { notifications: [], unreadCount: 0 };
        const res = await fetchJson<{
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
        }>(`${LEWDZONE_BASE_URL}/api/notifications?limit=${encodeURIComponent(String(limit))}`);
        if (!res.ok) return { notifications: [], unreadCount: 0 };
        const notifications: LewdZoneNotification[] = (res.data.notifications || []).map((n) => ({
          id: Number(n.id || 0),
          title: n.title ? String(n.title) : undefined,
          message: n.message ? String(n.message) : n.body ? String(n.body) : undefined,
          url: n.url || n.href || undefined,
          isRead: Boolean(n.isRead),
          createdAt: String(n.createdAt || ''),
        }));
        return {
          notifications,
          unreadCount: Number(res.data.unreadCount ?? notifications.filter((n) => !n.isRead).length),
        };
      },
      markNotificationsRead: async () => {
        if (!cachedAuth.isAuthenticated) return;
        await httpRequest(`${LEWDZONE_BASE_URL}/api/notifications/mark-read`, {
          method: 'POST',
          headers: { Origin: LEWDZONE_BASE_URL },
        }).catch(() => undefined);
      },
      onStateChanged: subscribe<LewdZoneAuthState>('authChanged'),
    },

    downloads: {
      list: async () => {
        const res = await HelixAndroidGames.listDownloads().catch(() => ({ tasks: [] as DownloadTask[] }));
        nativeTasksCache = res.tasks;
        return mergedDownloadTasks();
      },
      smartInstall: async (game, preferredPlatform = 'android', variant) => {
        const settings = await loadSettings();
        const ranked = rankAndroidMirrors(game.mirrors, preferredPlatform, settings.mirrorPriority, variant);
        if (ranked.length === 0) {
          throw new Error(`No ${preferredPlatform} mirrors are available for this build on Android.`);
        }
        let lastErr: unknown;
        for (const candidate of ranked) {
          try {
            return await queueMirrorDownload(game, candidate);
          } catch (err) {
            lastErr = err;
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('All Android mirrors failed.');
      },
      installExtra: async (slug, extra: ExtraLink) => {
        await HelixSafeBrowser.openBrowser({
          url: extra.url,
          title: extra.label || slug,
          closeOnDownload: false,
        });
        return { ok: true, message: `Opened ${extra.label} in Safe Browser.` };
      },
      installMirror: async (game, mirror) => queueMirrorDownload(game, mirror),
      installSplitGroup: async (game, mirrors) => {
        if (mirrors.length === 0) throw new Error('No mirror parts selected.');
        return queueMirrorDownload(game, mirrors[0]);
      },
      pause: async (taskId) => {
        await HelixAndroidGames.pauseDownload({ taskId });
      },
      resume: async (taskId) => {
        await HelixAndroidGames.resumeDownload({ taskId });
      },
      reorder: async (taskId, direction) => {
        await HelixAndroidGames.reorderDownload({ taskId, direction });
      },
      cancel: async (taskId) => {
        await HelixAndroidGames.cancelDownload({ taskId });
      },
      remove: async (taskId) => {
        await HelixAndroidGames.removeDownload({ taskId });
      },
      clearCompleted: async () => {
        await HelixAndroidGames.clearCompleted();
      },
      getMirrorHealth: async () => ({ ...mirrorHealthCache }),
      onUpdated: subscribe<DownloadTask[]>('downloadsUpdated'),
    },

    library: {
      list: async () => {
        const map = await loadLibraryMap();
        return Object.values(map).sort((a, b) => b.installedAt - a.installedAt);
      },
      getRunning: async () => [],
      launch: async (slug) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        const pkg = game?.androidPackageName || game?.executablePath;
        if (!pkg) {
          return { ok: false, error: 'Android package name is not registered for this game.' };
        }
        const launchRes = await HelixAndroidGames.launchPackage({ packageName: pkg });
        if (launchRes.ok && game) {
          game.lastPlayedAt = Date.now();
          map[slug] = game;
          await saveLibraryMap(map);
        }
        return launchRes;
      },
      stop: async () => {},
      toggleFavorite: async (slug) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.favorite = !game.favorite;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setExecutable: async (slug, exePath) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.executablePath = exePath;
        game.androidPackageName = exePath;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setCustomSaveDir: async (slug, saveDir) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.customSaveDir = saveDir;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setGameCollections: async (slug, collectionIds) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.collections = [...collectionIds];
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      listCollections: loadCollections,
      createCollection: async (name, color = '#e11d48') => {
        const list = await loadCollections();
        const entry: LibraryCollection = {
          id: `col-${Date.now().toString(36)}`,
          name: name.trim() || 'Collection',
          color,
          createdAt: Date.now(),
        };
        const next = [...list, entry];
        await saveJson(COLLECTIONS_KEY, next);
        emit('collectionsUpdated', next);
        return entry;
      },
      deleteCollection: async (id) => {
        const list = await loadCollections();
        const next = list.filter((c) => c.id !== id);
        await saveJson(COLLECTIONS_KEY, next);
        emit('collectionsUpdated', next);
      },
      uninstall: async (slug, deleteFiles) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        const pkg = game?.androidPackageName || game?.executablePath || '';
        if (pkg) {
          await HelixAndroidGames.uninstallPackage({ packageName: pkg, slug, deleteFiles });
        }
        delete map[slug];
        await saveLibraryMap(map);
      },
      importLocal: async (payload: ImportLocalPayload) => {
        const slug = `local-${Date.now().toString(36)}`;
        const entry: LibraryGame = {
          slug,
          title: payload.title,
          developer: payload.developer || 'Local Android App',
          engine: payload.engine || 'Android',
          coverUrl: '',
          installedVersion: payload.version || '1.0',
          managedByLauncher: false,
          installDir: payload.installDir,
          executablePath: payload.executablePath,
          executableType: 'apk',
          platform: 'android',
          androidPackageName: payload.executablePath,
          installedAt: Date.now(),
          playtimeSeconds: 0,
          favorite: false,
          collections: [],
          tags: [],
        };
        const map = await loadLibraryMap();
        map[slug] = entry;
        await saveLibraryMap(map);
        return entry;
      },
      updateAll: async () => ({
        checked: 0,
        updatesFound: 0,
        convertibleFound: 0,
        queued: 0,
        skipped: 0,
      }),
      detectSavePaths: async () => [],
      listSaveBackups: async () => [],
      backupSaves: async () => ({
        ok: false,
        error: 'Game save backup is unavailable inside Android scoped storage.',
      }),
      restoreSaveBackup: async () => ({
        ok: false,
        error: 'Game save restore is unavailable on Android.',
      }),
      deleteSaveBackup: async () => {},
      checkRpgMakerRtp: async () => ({ isRpgMaker: false }),
      checkUpdates: async () => ({ checked: 0, updatesFound: 0, convertibleFound: 0 }),
      onUpdated: subscribe<LibraryGame[]>('libraryUpdated'),
      onCollections: subscribe<LibraryCollection[]>('collectionsUpdated'),
      onRunning: subscribe('runningUpdated'),
    },

    system: {
      getHostOS: async () => 'android',
      openHiddenAppsMenu: async (packageName?: string) => HelixAndroidGames.openHiddenAppsMenu({ packageName }),
      getActiveLauncher: async () => HelixAndroidGames.getActiveLauncher(),
    },

    settings: {
      get: loadSettings,
      update: async (patch) => {
        const current = await loadSettings();
        const next: AppSettings = { ...current, ...patch };
        await saveJson(SETTINGS_KEY, next);
        return next;
      },
    },

    privacy: {
      hasPin: async () => {
        const { value } = await HelixSecureStorage.getSecret({ key: SLOT_PIN }).catch(() => ({ value: null }));
        return Boolean(value);
      },
      setPin: async (pin) => {
        const clean = pin.trim();
        if (clean.length < 4) return false;
        const encoded = await hashPin(clean);
        await HelixSecureStorage.setSecret({ key: SLOT_PIN, value: encoded });
        const settings = await loadSettings();
        await saveJson(SETTINGS_KEY, { ...settings, privacyPinEnabled: true });
        return true;
      },
      verifyPin: async (pin) => {
        const { value } = await HelixSecureStorage.getSecret({ key: SLOT_PIN }).catch(() => ({ value: null }));
        if (!value) return false;
        return verifyStoredPin(pin.trim(), value);
      },
      clearPin: async () => {
        await HelixSecureStorage.removeSecret({ key: SLOT_PIN });
        const settings = await loadSettings();
        await saveJson(SETTINGS_KEY, { ...settings, privacyPinEnabled: false });
      },
      triggerBossKey: async () => {},
      onBossKey: subscribe<boolean>('bossKey'),
      onLockRequested: subscribe<boolean>('lockRequested'),
    },

    vault: {
      getSummary: async (): Promise<HostVaultSummary> => {
        const [pd, gf, fk, tf] = await Promise.all([
          HelixSecureStorage.getSecret({ key: SLOT_PIXELDRAIN }).catch(() => ({ value: null })),
          HelixSecureStorage.getSecret({ key: SLOT_GOFILE }).catch(() => ({ value: null })),
          HelixSecureStorage.getSecret({ key: SLOT_FILEKNOT }).catch(() => ({ value: null })),
          HelixSecureStorage.getSecret({ key: SLOT_TRANSFAZE }).catch(() => ({ value: null })),
        ]);
        return {
          encryptionAvailable: true,
          configuredHosts: {
            pixeldrainApiKey: Boolean(pd.value),
            gofileToken: Boolean(gf.value),
            fileknotCookie: Boolean(fk.value),
            transfazeCookie: Boolean(tf.value),
          },
        };
      },
      setCredential: async (key, value) => {
        const slotMap: Record<string, string> = {
          pixeldrainApiKey: SLOT_PIXELDRAIN,
          gofileToken: SLOT_GOFILE,
          fileknotCookie: SLOT_FILEKNOT,
          transfazeCookie: SLOT_TRANSFAZE,
        };
        const slot = slotMap[key];
        if (slot && value.trim()) {
          await HelixSecureStorage.setSecret({ key: slot, value: value.trim() });
        }
        return bridge.vault.getSummary();
      },
      clearCredential: async (key) => {
        const slotMap: Record<string, string> = {
          pixeldrainApiKey: SLOT_PIXELDRAIN,
          gofileToken: SLOT_GOFILE,
          fileknotCookie: SLOT_FILEKNOT,
          transfazeCookie: SLOT_TRANSFAZE,
        };
        const slot = slotMap[key];
        if (slot) {
          await HelixSecureStorage.removeSecret({ key: slot });
        }
        return bridge.vault.getSummary();
      },
    },

    adblock: {
      getStats: async (): Promise<AdBlockStats> => ({
        enabled: false,
        engineReady: false,
        blockedRequests: 0,
        blockedPopups: 0,
        blockedNavigations: 0,
        recentBlocked: [],
      }),
      resetStats: async () => bridge.adblock.getStats(),
      onUpdated: subscribe<AdBlockStats>('adblockUpdated'),
    },
  };

  window.desktop = bridge;
  void getHostMeta; // Keep host registry helper linked for mirror diagnostics
  return true;
}
