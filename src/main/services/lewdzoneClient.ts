import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import type {
  AzGameEntry,
  BlogPostDetail,
  BlogPostItem,
  CatalogQuery,
  CatalogResult,
  DeveloperItem,
  GameCommentItem,
  GameDetail,
  GameStatsSummary,
  GameSummary,
  HomeData,
  LeaderboardData,
  ProfileListItem,
  QuickSearchItem,
  TagItem,
} from '../../shared/types';
import { CURATED_TAGS } from '../../shared/tags';
import {
  buildCatalogUrl,
  LEWDZONE_BASE_URL,
  mergeMirrorLists,
  parseBlogPostHtml,
  parseCatalogHtml,
  parseCatalogTagsHtml,
  parseHomeFeaturedHtml,
  parseLeaderboardHtml,
  parsePlatformsPayload,
  parseProfileCollectionHtml,
  parseProfileListsHtml,
  parseSiteDiscordUrl,
  resolveLewdZoneUrl,
} from '../../shared/lewdzoneParser';
import {
  parseAzGamesOffThread,
  parseBlogOffThread,
  parseCatalogOffThread,
  parseDevelopersOffThread,
  parseGameDetailOffThread,
  parseHomeRailsOffThread,
} from './parseWorkerClient';
import { safeStorage, session } from 'electron';
import { fetchWithLzSession, getAuthState, LZ_PARTITION, userAgent } from './authService';
import { BrowserAPIEngine } from './browserApiEngine';
import { getAppDirectories } from './appDirectories';
import { getPlatform } from '../platform';

interface CacheEntry<T> {
  data: T;
  /** In-memory expiry (absolute). */
  expiresAt: number;
  /** Disk expiry (absolute) — may outlive the memory window. */
  diskExpiresAt: number;
  memoryTtlMs: number;
  /** Monotonic access counter for LRU ordering (timestamps tie within a ms). */
  accessSeq: number;
}

const MAX_MEMORY_CACHE_ENTRIES = 300;

class TtlCache {
  private map = new Map<string, CacheEntry<unknown>>();
  private seqCounter = 0;
  get<T>(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    const now = Date.now();
    if (now > entry.diskExpiresAt) {
      this.map.delete(key);
      return null;
    }
    entry.accessSeq = ++this.seqCounter;
    if (now > entry.expiresAt) {
      // Memory window lapsed but the disk window is still valid: promote.
      entry.expiresAt = Math.min(entry.diskExpiresAt, now + entry.memoryTtlMs);
    }
    return entry.data as T;
  }
  set<T>(key: string, data: T, ttlMs: number, diskTtlMs: number = ttlMs): void {
    const now = Date.now();
    this.map.set(key, {
      data,
      expiresAt: now + ttlMs,
      diskExpiresAt: now + Math.max(diskTtlMs, ttlMs),
      memoryTtlMs: ttlMs,
      accessSeq: ++this.seqCounter,
    });
    this.evictToCap();
  }
  /** Insert a hydrated entry preserving its absolute expiries. */
  setHydrated(key: string, entry: CacheEntry<unknown>): void {
    this.map.set(key, { ...entry, accessSeq: ++this.seqCounter });
    this.evictToCap();
  }
  private evictToCap(): void {
    if (this.map.size <= MAX_MEMORY_CACHE_ENTRIES) return;
    const sorted = [...this.map.entries()].sort((a, b) => a[1].accessSeq - b[1].accessSeq);
    for (const [key] of sorted) {
      if (this.map.size <= MAX_MEMORY_CACHE_ENTRIES) break;
      this.map.delete(key);
    }
  }
  delete(key: string): void {
    this.map.delete(key);
  }
  deleteByPrefix(prefix: string): void {
    for (const key of this.map.keys()) {
      if (key.startsWith(prefix)) this.map.delete(key);
    }
  }
  clear(): void {
    this.map.clear();
  }
  snapshot(): Array<[string, CacheEntry<unknown>]> {
    return [...this.map.entries()];
  }
  stats(): { entries: number; bytes: number } {
    let bytes = 0;
    for (const entry of this.map.values()) {
      try {
        bytes += JSON.stringify(entry.data).length;
      } catch {
        bytes += 1024;
      }
    }
    return { entries: this.map.size, bytes };
  }
}

const cache = new TtlCache();
const inFlight = new Map<string, Promise<unknown>>();

function dedupeInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    if (inFlight.get(key) === p) inFlight.delete(key);
  });
  inFlight.set(key, p);
  return p;
}

const DISK_CACHE_FILE = 'storefront-cache.json';
// v3 = encrypted payload with separate memory/disk expiries + access order.
// v2 (single expiry) and v1 (plaintext) files are discarded on sight.
const DISK_CACHE_VERSION = 3;
const MAX_DISK_CACHE_ENTRIES = 200;
const DISK_CACHE_WRITE_DELAY_MS = 1200;

let hydratePromise: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistGeneration = 0;

function diskCachePath(): string {
  return path.join(getAppDirectories().cacheDir, DISK_CACHE_FILE);
}

/**
 * Resolves Electron's OS-backed encryption (DPAPI on Windows, Keychain on macOS,
 * libsecret/kwallet on Linux). Returns null when unavailable or when Linux fell
 * back to the `basic_text` backend, which is not real encryption. Callers must
 * refuse to persist sensitive data in that case.
 */
async function encryptCachePayload(raw: string): Promise<Buffer | null> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
    if (getPlatform().id === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return null;
    return await safeStorage.encryptStringAsync(raw);
  } catch {
    return null;
  }
}

async function decryptCachePayload(buf: Buffer): Promise<string | null> {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
    if (getPlatform().id === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return null;
    const decrypted = await safeStorage.decryptStringAsync(buf);
    return decrypted.result;
  } catch {
    return null;
  }
}

async function hydrateCache(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = (async () => {
      const target = diskCachePath();
      try {
        const raw = await fsp.readFile(target);
        // A legacy v1 file was plaintext JSON. Remove it without parsing.
        if (raw.length > 0 && raw[0] === 0x7b /* '{' */) {
          await fsp.rm(target, { force: true }).catch(() => undefined);
          return;
        }
        const json = await decryptCachePayload(raw);
        if (json === null) {
          // Encryption unavailable yet (keep the file for a later
          // launch) or foreign key/corrupt payload (discard rather
          // than risk exposure) — either way, no hydration.
          return;
        }
        const parsed = JSON.parse(json) as {
          version?: number;
          entries?: Record<string, CacheEntry<unknown>>;
        };
        if (parsed.version !== DISK_CACHE_VERSION || !parsed.entries) return;
        const now = Date.now();
        for (const [key, entry] of Object.entries(parsed.entries)) {
          if (!entry || typeof entry.diskExpiresAt !== 'number' || entry.diskExpiresAt <= now) continue;
          cache.setHydrated(key, {
            data: entry.data,
            expiresAt: typeof entry.expiresAt === 'number' ? entry.expiresAt : now,
            diskExpiresAt: entry.diskExpiresAt,
            memoryTtlMs: typeof entry.memoryTtlMs === 'number' ? entry.memoryTtlMs : 0,
            accessSeq: 0,
          });
        }
      } catch {
        // Missing or corrupt cache is harmless: fall back to a live fetch.
      }
    })();
  }
  return hydratePromise;
}

async function persistCache(): Promise<void> {
  const generation = persistGeneration;
  try {
    // Storefront data includes signed mirror URLs and transfer tokens, so it is
    // only ever written through the OS keystore. Without it, skip disk entirely.
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
    if (getPlatform().id === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return;

    const now = Date.now();
    const entries = cache
      .snapshot()
      .filter(([, entry]) => entry.diskExpiresAt > now)
      .sort((a, b) => b[1].accessSeq - a[1].accessSeq)
      .slice(0, MAX_DISK_CACHE_ENTRIES);
    if (entries.length === 0) {
      await fsp.rm(diskCachePath(), { force: true }).catch(() => undefined);
      return;
    }

    const target = diskCachePath();
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const payload = JSON.stringify({
      version: DISK_CACHE_VERSION,
      savedAt: now,
      entries: Object.fromEntries(entries),
    });
    const encrypted = await encryptCachePayload(payload);
    if (!encrypted) return;
    const tmp = `${target}.tmp`;
    await fsp.writeFile(tmp, encrypted, { mode: 0o600 });
    // The cache may have been cleared while this write was in flight. Drop the
    // staged file instead of letting it resurrect old (possibly auth-scoped) data.
    if (generation !== persistGeneration) {
      await fsp.rm(tmp, { force: true }).catch(() => undefined);
      return;
    }
    await fsp.rename(tmp, target);
  } catch {
    // Persistence is best-effort; never break live storefront fetches.
  }
}

function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistCache();
  }, DISK_CACHE_WRITE_DELAY_MS);
}

async function cacheGet<T>(key: string): Promise<T | null> {
  await hydrateCache();
  return cache.get<T>(key);
}

function cacheSet<T>(key: string, data: T, ttlMs: number, diskTtlMs?: number): void {
  cache.set(key, data, ttlMs, diskTtlMs);
  schedulePersist();
}

export function getStoreCacheStats(): { entries: number; bytes: number } {
  return cache.stats();
}

export async function hydrateStoreCache(): Promise<void> {
  await hydrateCache();
}

function cacheDelete(key: string): void {
  cache.delete(key);
  schedulePersist();
}

/**
 * Separates auth-only cache entries from public ones. Authenticated detail pages
 * include unlocked community mirrors, so a guest must never read a member cache
 * entry (and vice versa) even if a session-change clear is missed.
 */
function authCacheScope(): 'auth' | 'guest' {
  return getAuthState().isAuthenticated ? 'auth' : 'guest';
}

let browserEngine: BrowserAPIEngine | null = null;

function getBrowserEngine(): BrowserAPIEngine {
  if (!browserEngine) {
    browserEngine = new BrowserAPIEngine({
      origin: LEWDZONE_BASE_URL,
      session: session.fromPartition(LZ_PARTITION),
      label: 'lz-browser-api',
    });
  }
  return browserEngine;
}

export function disposeBrowserApiEngine(): void {
  browserEngine?.dispose();
  browserEngine = null;
}

export function invalidateCatalogCache(): void {
  cache.deleteByPrefix('catalog:');
  schedulePersist();
}

async function performFetch(url: string, accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'): Promise<Response> {
  if (url.startsWith(LEWDZONE_BASE_URL)) {
    const res = await getBrowserEngine().request(url, {
      method: 'GET',
      headers: {
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    const status = res.status >= 200 && res.status <= 599 ? res.status : 502;
    return new Response(status === 204 ? null : res.body, {
      status,
      statusText: res.statusText,
      headers: res.headers,
    });
  }

  const headers: Record<string, string> = {
    'User-Agent': userAgent(),
    Accept: accept,
    'Accept-Language': 'en-US,en;q=0.9',
  };

  return fetchWithLzSession(url, { headers });
}

async function fetchHtml(url: string): Promise<string> {
  const res = await performFetch(url);
  if (!res.ok) {
    throw new Error(`LewdZone returned HTTP ${res.status} for ${url}`);
  }
  return res.text();
}

export async function getHomeData(forceRefresh = false): Promise<HomeData> {
  const key = 'home';
  if (!forceRefresh) {
    const hit = await cacheGet<HomeData>(key);
    if (hit) return hit;
  }

  return dedupeInFlight(`fetch:${key}:${forceRefresh ? '1' : '0'}`, async () => {
    const homeHtml = await fetchHtml(`${LEWDZONE_BASE_URL}/`);
    const rails = await parseHomeRailsOffThread(homeHtml);

    const [popFallback, recentFallback, newFallback] = await Promise.all([
      rails.popular.length >= 6 ? Promise.resolve(null) : getCatalog({ sort: 'Popularity', page: 1 }),
      rails.recentlyUpdated.length >= 6 ? Promise.resolve(null) : getCatalog({ sort: 'Last Update', page: 1 }),
      rails.newGames.length >= 6 ? Promise.resolve(null) : getCatalog({ sort: 'New to Old', page: 1 }),
    ]);

    const popular = (rails.popular.length >= 6 ? rails.popular : popFallback?.games || []).slice(0, 12);
    const recentlyUpdated = (
      rails.recentlyUpdated.length >= 6 ? rails.recentlyUpdated : recentFallback?.games || []
    ).slice(0, 12);
    const newGames = (rails.newGames.length >= 6 ? rails.newGames : newFallback?.games || []).slice(0, 12);

    const data: HomeData = {
      featured: parseHomeFeaturedHtml(homeHtml, popular),
      popular,
      recentlyUpdated,
      newGames,
      topRated: rails.topRated.slice(0, 12),
      completed: rails.completed.slice(0, 12),
      discordUrl: parseSiteDiscordUrl(homeHtml),
    };

    cacheSet(key, data, 10 * 60 * 1000, 6 * 60 * 60 * 1000);
    return data;
  });
}

export async function getCatalog(query: CatalogQuery, forceRefresh = false): Promise<CatalogResult> {
  const { page, url } = buildCatalogUrl(query);
  const cacheKey = `catalog:${url}`;
  if (!forceRefresh) {
    const hit = await cacheGet<CatalogResult>(cacheKey);
    if (hit) return hit;
  }

  return dedupeInFlight(`fetch:${cacheKey}:${forceRefresh ? '1' : '0'}`, async () => {
    const html = await fetchHtml(url);
    const result = await parseCatalogOffThread(html, page);
    cacheSet(cacheKey, result, 10 * 60 * 1000, 6 * 60 * 60 * 1000);
    return result;
  });
}

export async function getGameDetail(
  slug: string,
  forceRefresh = false,
  version?: string
): Promise<GameDetail> {
  const verKey = (version || '').trim();
  const key = `game:${slug}:${verKey || 'latest'}:${authCacheScope()}`;
  if (!forceRefresh) {
    const hit = await cacheGet<GameDetail>(key);
    if (hit) return hit;
  }

  return dedupeInFlight(`fetch:${key}:${forceRefresh ? '1' : '0'}`, async () => {
    const baseUrl = `${LEWDZONE_BASE_URL}/game/${encodeURIComponent(slug)}/`;
    const url = verKey ? `${baseUrl}?ver=${encodeURIComponent(verKey)}` : baseUrl;
    const html = await fetchHtml(url);
    let detail = await parseGameDetailOffThread(html, slug, url);

    // When authenticated, unlock community mirrors via /api/lz/more-hosts
    {
      try {
        if (getAuthState().isAuthenticated) {
          const params = new URLSearchParams({ slug });
          if (verKey) params.set('ver', verKey);
          const mhRes = await performFetch(
            `${LEWDZONE_BASE_URL}/api/lz/more-hosts?${params.toString()}`,
            'application/json'
          );
          if (mhRes.ok) {
            const mhJson = await mhRes.json();
            const unlockedMirrors = parsePlatformsPayload(mhJson);
            if (unlockedMirrors.length > 0) {
              detail = {
                ...detail,
                mirrors: mergeMirrorLists(detail.mirrors, unlockedMirrors),
                lockedMirrorsCount: 0,
                lockedMirrorsSummary: undefined,
              };
            }
          }
        }
      } catch {
        // keep official mirrors if /api/lz/more-hosts is temporarily unavailable
      }
    }

    // Disk window capped at 1h: detail pages carry signed mirror URLs that
    // can expire, so longer persistence risks stale links after restart.
    cacheSet(key, detail, 10 * 60 * 1000, 60 * 60 * 1000);
    return detail;
  });
}

export async function clearStoreCache(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistGeneration += 1;
  cache.clear();
  // Keep the hydration promise resolved so a later read cannot re-import the
  // previous session's entries before the disk file is removed.
  hydratePromise = Promise.resolve();
  try {
    await fsp.rm(diskCachePath(), { force: true });
  } catch {
    // Best-effort: a stale file is harmless once the in-memory map is empty.
  }
}

export function clearGameCommentsCache(gameId: number): void {
  cacheDelete(`comments:${gameId}`);
}

async function fetchCommunity<T>(
  key: string,
  path: string,
  parse: (html: string) => T | Promise<T>,
  ttlMs: number,
  forceRefresh: boolean,
  diskTtlMs: number = ttlMs
): Promise<T> {
  const cacheKey = `community:${key}`;
  if (!forceRefresh) {
    const hit = await cacheGet<T>(cacheKey);
    if (hit) return hit;
  }
  return dedupeInFlight(`fetch:${cacheKey}:${forceRefresh ? '1' : '0'}`, async () => {
    const html = await fetchHtml(`${LEWDZONE_BASE_URL}${path}`);
    const data = await parse(html);
    cacheSet(cacheKey, data, ttlMs, diskTtlMs);
    return data;
  });
}

export function getDevelopers(forceRefresh = false): Promise<DeveloperItem[]> {
  return fetchCommunity('developers', '/developers/', parseDevelopersOffThread, 30 * 60 * 1000, forceRefresh, 24 * 60 * 60 * 1000);
}

export function getBlogPosts(forceRefresh = false): Promise<BlogPostItem[]> {
  return fetchCommunity('blog', '/blog/', parseBlogOffThread, 30 * 60 * 1000, forceRefresh, 24 * 60 * 60 * 1000);
}

export function getAzGames(forceRefresh = false): Promise<AzGameEntry[]> {
  return fetchCommunity('az', '/a-z-games/', parseAzGamesOffThread, 60 * 60 * 1000, forceRefresh, 7 * 24 * 60 * 60 * 1000);
}

export function getLeaderboard(forceRefresh = false): Promise<LeaderboardData> {
  return fetchCommunity('leaderboard', '/leaderboard/', parseLeaderboardHtml, 10 * 60 * 1000, forceRefresh, 60 * 60 * 1000);
}

export function getCommunityLists(forceRefresh = false): Promise<ProfileListItem[]> {
  return fetchCommunity('lists', '/lists/', parseProfileListsHtml, 30 * 60 * 1000, forceRefresh, 24 * 60 * 60 * 1000);
}

/**
 * Fetches the games contained in a single list for in-app display.
 * Accepts a list slug, a site path (`/lists/<slug>/`), or a full list URL.
 * Uses the session-authenticated fetch so private/system lists resolve when
 * signed in; results are cached per auth scope (a guest cache entry must
 * never serve a signed-in list, or vice versa).
 */
export async function getListGames(listRef: string): Promise<GameSummary[]> {
  const ref = (listRef || '').trim();
  if (!ref) return [];

  let path: string;
  if (/^https?:\/\//i.test(ref) || ref.startsWith('//')) {
    try {
      path = new URL(ref.startsWith('//') ? `https:${ref}` : ref).pathname;
    } catch {
      return [];
    }
  } else if (ref.startsWith('/')) {
    path = ref;
  } else {
    path = `/lists/${ref.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (!path.endsWith('/')) path += '/';

  const cacheKey = `list-games:${path}:${authCacheScope()}`;
  const hit = await cacheGet<GameSummary[]>(cacheKey);
  if (hit) return hit;

  const html = await fetchHtml(`${LEWDZONE_BASE_URL}${path}`);
  const games = parseProfileCollectionHtml(html);
  if (games.length > 0) cacheSet(cacheKey, games, 5 * 60 * 1000, 60 * 60 * 1000);
  return games;
}

/**
 * Games by one developer for the in-app Community → Developers view.
 * Accepts a developer slug, a site path (`/developer/<slug>/`), or a
 * full developer URL. Developer pages render the same game-card grid
 * as lists, so the collection parser serves them (catalog parser as
 * fallback). Cached per auth scope, like getListGames.
 */
export async function getDeveloperGames(devRef: string): Promise<GameSummary[]> {
  const ref = (devRef || '').trim();
  if (!ref) return [];

  let path: string;
  if (/^https?:\/\//i.test(ref) || ref.startsWith('//')) {
    try {
      path = new URL(ref.startsWith('//') ? `https:${ref}` : ref).pathname;
    } catch {
      return [];
    }
  } else if (ref.startsWith('/')) {
    path = ref;
  } else {
    path = `/developer/${ref.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (!path.endsWith('/')) path += '/';

  const cacheKey = `developer-games:${path}:${authCacheScope()}`;
  const hit = await cacheGet<GameSummary[]>(cacheKey);
  if (hit) return hit;

  const html = await fetchHtml(`${LEWDZONE_BASE_URL}${path}`);
  let games = parseProfileCollectionHtml(html);
  if (games.length === 0) games = parseCatalogHtml(html, 1).games;
  if (games.length > 0) cacheSet(cacheKey, games, 5 * 60 * 1000, 60 * 60 * 1000);
  return games;
}

/** Full blog article for the in-app reader (parser-sanitized HTML). */
export async function getBlogPost(postRef: string): Promise<BlogPostDetail | null> {
  const ref = (postRef || '').trim();
  if (!ref) return null;

  let path: string;
  if (/^https?:\/\//i.test(ref) || ref.startsWith('//')) {
    try {
      path = new URL(ref.startsWith('//') ? `https:${ref}` : ref).pathname;
    } catch {
      return null;
    }
  } else if (ref.startsWith('/')) {
    path = ref;
  } else {
    path = `/${ref.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (!path.endsWith('/')) path += '/';
  const slug = path.split('/').filter(Boolean).pop() || '';

  const cacheKey = `blog-post:${path}`;
  const hit = await cacheGet<BlogPostDetail>(cacheKey);
  if (hit) return hit;

  const html = await fetchHtml(`${LEWDZONE_BASE_URL}${path}`);
  const post = parseBlogPostHtml(html, slug, `${LEWDZONE_BASE_URL}${path}`);
  if (post.html) cacheSet(cacheKey, post, 30 * 60 * 1000, 24 * 60 * 60 * 1000);
  return post;
}

export async function searchQuick(query: string): Promise<QuickSearchItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const cacheKey = `qsearch:${q.toLowerCase()}`;
  const hit = await cacheGet<QuickSearchItem[]>(cacheKey);
  if (hit) return hit;

  const res = await performFetch(
    `${LEWDZONE_BASE_URL}/api/search?q=${encodeURIComponent(q)}`,
    'application/json'
  );
  if (!res.ok) return [];
  const json = (await res.json()) as {
    games?: Array<{
      id?: number;
      title?: string;
      slug?: string;
      cover?: string;
      coverThumb?: string;
      engine?: string;
      developer?: string;
    }>;
  };
  const items: QuickSearchItem[] = (json.games || [])
    .filter((g) => g?.slug && g?.title)
    .slice(0, 10)
    .map((g) => ({
      id: Number(g.id || 0),
      title: String(g.title),
      slug: String(g.slug),
      coverUrl: resolveLewdZoneUrl(g.coverThumb || g.cover || ''),
      engine: String(g.engine || ''),
      developer: String(g.developer || ''),
    }));
  cacheSet(cacheKey, items, 2 * 60 * 1000, 30 * 60 * 1000);
  return items;
}

export async function getVersionNotes(slug: string, versionId: number): Promise<string> {
  if (!slug || !versionId) return '';
  const cacheKey = `vnotes:${slug}:${versionId}`;
  const hit = await cacheGet<string>(cacheKey);
  if (hit !== null) return hit;

  const res = await performFetch(
    `${LEWDZONE_BASE_URL}/api/lz/version-notes?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(String(versionId))}`,
    'application/json'
  );
  if (!res.ok) return '';
  const json = (await res.json()) as { html?: string };
  const rawHtml = String(json?.html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/on[a-z]+\s*=\s*(['"]).*?\1/gi, '');
  // Version notes are immutable per version id — safe to persist for days.
  cacheSet(cacheKey, rawHtml, 10 * 60 * 1000, 7 * 24 * 60 * 60 * 1000);
  return rawHtml;
}

export async function getGameStats(slug: string): Promise<GameStatsSummary | null> {
  if (!slug) return null;
  const cacheKey = `gstats:${slug}`;
  const hit = await cacheGet<GameStatsSummary>(cacheKey);
  if (hit) return hit;

  try {
    const res = await performFetch(
      `${LEWDZONE_BASE_URL}/api/lz/game-stats?slug=${encodeURIComponent(slug)}`,
      'application/json'
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      game?: {
        ratingAvg?: number;
        ratingCount?: number;
        viewCount?: number;
        versions?: number;
      };
      stats?: {
        downloads?: {
          total?: number;
          last30?: number;
        };
      };
    };
    const summary: GameStatsSummary = {
      ratingAvg: Number(json?.game?.ratingAvg || 0),
      ratingCount: Number(json?.game?.ratingCount || 0),
      viewCount: Number(json?.game?.viewCount || 0),
      versionsCount: Number(json?.game?.versions || 0),
      downloadsTotal: Number(json?.stats?.downloads?.total || 0),
      downloadsLast30: Number(json?.stats?.downloads?.last30 || 0),
    };
    cacheSet(cacheKey, summary, 5 * 60 * 1000, 60 * 60 * 1000);
    return summary;
  } catch {
    return null;
  }
}

export async function getGameComments(
  gameId: number
): Promise<{ comments: GameCommentItem[]; totalCount: number }> {
  if (!gameId || gameId <= 0) return { comments: [], totalCount: 0 };
  const cacheKey = `comments:${gameId}`;
  const hit = await cacheGet<{ comments: GameCommentItem[]; totalCount: number }>(cacheKey);
  if (hit) return hit;

  try {
    const res = await performFetch(
      `${LEWDZONE_BASE_URL}/api/comments?gameId=${encodeURIComponent(String(gameId))}&limit=12`,
      'application/json'
    );
    if (!res.ok) return { comments: [], totalCount: 0 };
    const json = (await res.json()) as {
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
    };
    const comments: GameCommentItem[] = (json.comments || []).map((c) => ({
      id: Number(c.id || 0),
      body: String(c.body || ''),
      score: Number(c.score || 0),
      username: String(c.user?.displayName || c.user?.username || 'Member'),
      createdAt: String(c.createdAt || ''),
      pinned: Boolean(c.pinned),
      repliesCount: Number(c.moreReplies || 0) + (Array.isArray(c.replies) ? c.replies.length : 0),
    }));
    const result = { comments, totalCount: Number(json.totalCount ?? comments.length) };
    cacheSet(cacheKey, result, 3 * 60 * 1000, 60 * 60 * 1000);
    return result;
  } catch {
    return { comments: [], totalCount: 0 };
  }
}

const TAGS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function tagsCacheFile(): string {
  try {
    return path.join(getAppDirectories().cacheDir, 'catalog-tags.json');
  } catch {
    return '';
  }
}

export async function getDynamicCatalogTags(forceRefresh = false): Promise<TagItem[]> {
  const memKey = 'dynamic-tags';
  if (!forceRefresh) {
    const hit = await cacheGet<TagItem[]>(memKey);
    if (hit) return hit;

    const file = tagsCacheFile();
    if (file) {
      try {
        const raw = await fs.promises.readFile(file, 'utf8');
        const parsed = JSON.parse(raw) as {
          fetchedAt: number;
          tags: TagItem[];
        };
        if (
          Array.isArray(parsed.tags) &&
          parsed.tags.length > 0 &&
          Date.now() - parsed.fetchedAt < TAGS_CACHE_TTL_MS
        ) {
          cacheSet(memKey, parsed.tags, 30 * 60 * 1000);
          return parsed.tags;
        }
      } catch {
        // ignore missing or corrupt cache
      }
    }
  }

  try {
    const html = await fetchHtml(`${LEWDZONE_BASE_URL}/game-genres/`);
    const tags = parseCatalogTagsHtml(html);

    if (tags.length > 0) {
      cacheSet(memKey, tags, 30 * 60 * 1000);
      const file = tagsCacheFile();
      if (file) {
        try {
          await fs.promises.mkdir(path.dirname(file), { recursive: true });
          await fs.promises.writeFile(
            file,
            JSON.stringify({ fetchedAt: Date.now(), tags }, null, 2),
            'utf8'
          );
        } catch {
          // ignore
        }
      }
      return tags;
    }
  } catch {
    // offline fallback below
  }

  return CURATED_TAGS;
}
