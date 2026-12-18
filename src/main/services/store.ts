import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AppSettings, LibraryCollection, LibraryGame, PlatformFilter } from '../../shared/types';
import { DEFAULT_MIRROR_PRIORITY } from '../../shared/hosts';
import { getAppDirectories } from './appDirectories';
import { getPlatform } from '../platform';

const pbkdf2Async = promisify(crypto.pbkdf2);
const PIN_PBKDF2_ITERATIONS = 100_000;
const PIN_KEYLEN = 32;

interface LibraryState {
  library: Record<string, LibraryGame>;
  collections: LibraryCollection[];
  privacyPinHash?: string;
}

interface StoreState {
  settings: AppSettings;
  library: Record<string, LibraryGame>;
  collections: LibraryCollection[];
  privacyPinHash?: string;
}

const DEFAULT_COLLECTIONS: LibraryCollection[] = [
  { id: 'playing', name: 'Playing', color: '#22c55e', createdAt: 1 },
  { id: 'backlog', name: 'Backlog', color: '#38bdf8', createdAt: 2 },
  { id: 'completed', name: 'Completed', color: '#a855f7', createdAt: 3 },
];

const listeners = new Set<(games: LibraryGame[]) => void>();
const collectionListeners = new Set<(collections: LibraryCollection[]) => void>();

function defaultPlatformFilter(): PlatformFilter {
  switch (getPlatform().id) {
    case 'windows':
      return 'PC';
    case 'macos':
      return 'Mac';
    case 'linux':
      return 'Linux';
  }
}

function getDefaultSettings(): AppSettings {
  const dirs = getAppDirectories();
  return {
    libraryDir: path.join(dirs.dataDir, 'Games'),
    downloadsDir: dirs.downloadsDir,
    defaultPlatform: defaultPlatformFilter(),
    autoDeleteArchives: true,
    adBlockEnabled: true,
    sfwBlurCovers: false,
    minimizeToTray: true,
    desktopNotifications: true,
    autoCheckUpdatesOnLaunch: true,
    scheduledUpdates: [],
    accentPreset: 'crimson',
    viewMode: 'grid',
    privacyPinEnabled: false,
    globalExcludedTags: [],
    mirrorPriority: [...DEFAULT_MIRROR_PRIORITY],
    maxConcurrentDownloads: 2,
    speedLimitKBps: 0,
  };
}

/**
 * Legacy path migration: installs from before the LewdZone Launcher →
 * LZ Launcher rename persisted library/downloads/install paths containing
 * the old app-name segment (e.g. `<Local>\LewdZone Launcher\Games\<slug>`),
 * and merged settings keep winning over current defaults forever. Remap
 * that exact segment to the current app name in persisted paths so those
 * libraries resolve under `LZ Launcher` again. Only the segment is
 * rewritten — parent roots and tails are user data layout, left untouched.
 * Returns true when anything changed (caller persists the migration).
 */
function migrateLegacyPaths(settings: AppSettings, library: Record<string, LibraryGame>): boolean {
  const LEGACY_SEGMENT = 'LewdZone Launcher';
  const CURRENT_SEGMENT = 'LZ Launcher';
  const remap = (value: string | undefined): string | undefined => {
    if (!value) return value;
    if (!value.split(/[\\/]/).includes(LEGACY_SEGMENT)) return value;
    return value
      .split(/[\\/]/)
      .map((seg) => (seg === LEGACY_SEGMENT ? CURRENT_SEGMENT : seg))
      .join(path.sep);
  };
  let changed = false;
  for (const key of ['libraryDir', 'downloadsDir'] as const) {
    const next = remap(settings[key]);
    if (next !== undefined && next !== settings[key]) {
      settings[key] = next;
      changed = true;
    }
  }
  for (const game of Object.values(library)) {
    const next = remap(game.installDir);
    if (next !== undefined && next !== game.installDir) {
      game.installDir = next;
      changed = true;
    }
  }
  return changed;
}

function createInitialState(): StoreState {
  return {
    settings: getDefaultSettings(),
    library: {},
    collections: [...DEFAULT_COLLECTIONS],
  };
}

// Instant in-memory state so UI initializes immediately without blocking on disk I/O.
let state: StoreState | null = null;
let initPromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function ensureMemoryState(): StoreState {
  if (!state) {
    state = createInitialState();
  }
  return state;
}

function persist(): void {
  const s = ensureMemoryState();
  const dirs = getAppDirectories();
  const settingsJson = JSON.stringify(s.settings, null, 2);
  const libraryJson = JSON.stringify(
    { library: s.library, collections: s.collections, privacyPinHash: s.privacyPinHash } satisfies LibraryState,
    null,
    2
  );
  const job = async () => {
    await fsp.mkdir(dirs.configDir, { recursive: true });
    for (const [target, json] of [
      [dirs.settingsFile, settingsJson],
      [dirs.libraryFile, libraryJson],
    ] as const) {
      const tmp = `${target}.tmp`;
      await fsp.writeFile(tmp, json, 'utf8');
      await fsp.rename(tmp, target);
    }
  };

  writeQueue = writeQueue.then(job, job).catch((err) => {
    console.error('[Store] Background persist failed:', err);
  });
}

/**
 * Loads persisted settings + library from disk asynchronously without
 * blocking window creation. Missing/unreadable files keep defaults.
 */
export function initStore(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const mem = ensureMemoryState();
    const defaults = getDefaultSettings();
    const dirs = getAppDirectories();

    try {
      const [settingsRaw, libraryRaw] = await Promise.all([
        fsp.readFile(dirs.settingsFile, 'utf8').catch(() => null),
        fsp.readFile(dirs.libraryFile, 'utf8').catch(() => null),
      ]);
      const parsedSettings = settingsRaw ? (JSON.parse(settingsRaw) as Partial<AppSettings>) : {};
      const savedPriority = Array.isArray(parsedSettings.mirrorPriority)
        ? parsedSettings.mirrorPriority.filter((slug) => defaults.mirrorPriority.includes(slug))
        : [];
      for (const slug of defaults.mirrorPriority) {
        if (!savedPriority.includes(slug)) savedPriority.push(slug);
      }
      const mergedSettings: AppSettings = {
        ...defaults,
        ...parsedSettings,
        mirrorPriority: savedPriority.length > 0 ? savedPriority : defaults.mirrorPriority,
      };
      const parsedLibrary = libraryRaw ? (JSON.parse(libraryRaw) as Partial<LibraryState>) : {};
      state = {
        settings: mergedSettings,
        library: parsedLibrary.library || mem.library,
        collections:
          Array.isArray(parsedLibrary.collections) && parsedLibrary.collections.length > 0
            ? parsedLibrary.collections
            : [...DEFAULT_COLLECTIONS],
        privacyPinHash: parsedLibrary.privacyPinHash,
      };
    } catch {
      // First run or unreadable store: keep in-memory defaults
    }

    // Legacy-name path migration (see migrateLegacyPaths): rewrite any
    // persisted LewdZone Launcher segments to LZ Launcher and persist the
    // corrected settings/library once.
    if (state && migrateLegacyPaths(state.settings, state.library)) {
      persist();
    }

    const s = ensureMemoryState();
    await Promise.all([
      fsp.mkdir(s.settings.libraryDir, { recursive: true }),
      fsp.mkdir(s.settings.downloadsDir, { recursive: true }),
      fsp.mkdir(dirs.cacheDir, { recursive: true }),
      fsp.mkdir(path.join(dirs.dataDir, 'Backups'), { recursive: true }),
    ]).catch(() => undefined);
    notifyLibrary();
    notifyCollections();
  })();

  return initPromise;
}

export async function waitForStoreReady(): Promise<void> {
  await initStore();
}

export async function flushStore(): Promise<void> {
  await writeQueue;
}

function notifyLibrary(): void {
  const list = getLibraryGames();
  for (const cb of listeners) cb(list);
}

function notifyCollections(): void {
  const list = getCollections();
  for (const cb of collectionListeners) cb(list);
}

export function onLibraryChanged(cb: (games: LibraryGame[]) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function onCollectionsChanged(cb: (collections: LibraryCollection[]) => void): () => void {
  collectionListeners.add(cb);
  return () => collectionListeners.delete(cb);
}

export function getCollections(): LibraryCollection[] {
  return [...ensureMemoryState().collections];
}

export function createCollection(name: string, color = '#f43f5e'): LibraryCollection {
  const s = ensureMemoryState();
  const cleanName = name.trim();
  const id =
    cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `col-${Date.now()}`;
  const uniqueId = s.collections.some((c) => c.id === id)
    ? `${id}-${Date.now().toString(36)}`
    : id;
  const col: LibraryCollection = { id: uniqueId, name: cleanName, color, createdAt: Date.now() };
  s.collections.push(col);
  persist();
  notifyCollections();
  return col;
}

export function deleteCollection(id: string): void {
  const s = ensureMemoryState();
  s.collections = s.collections.filter((c) => c.id !== id);
  for (const g of Object.values(s.library)) {
    if (g.collections?.includes(id)) {
      g.collections = g.collections.filter((cid) => cid !== id);
    }
  }
  persist();
  notifyCollections();
  notifyLibrary();
}

export function getSettings(): AppSettings {
  return { ...ensureMemoryState().settings };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const s = ensureMemoryState();
  s.settings = { ...s.settings, ...patch };
  void fsp.mkdir(s.settings.libraryDir, { recursive: true }).catch(() => undefined);
  void fsp.mkdir(s.settings.downloadsDir, { recursive: true }).catch(() => undefined);
  persist();
  return { ...s.settings };
}

export function getLibraryGames(): LibraryGame[] {
  const lib = ensureMemoryState().library;
  return Object.values(lib).sort((a, b) => {
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
    const aTime = a.lastPlayedAt || a.installedAt;
    const bTime = b.lastPlayedAt || b.installedAt;
    return bTime - aTime;
  });
}

export function getLibraryGame(slug: string): LibraryGame | null {
  return ensureMemoryState().library[slug] || null;
}

export function upsertLibraryGame(game: LibraryGame): LibraryGame {
  const s = ensureMemoryState();
  const prev = s.library[game.slug];
  s.library[game.slug] = {
    ...(prev || {}),
    ...game,
    favorite: prev ? prev.favorite : game.favorite,
    collections: prev?.collections ?? game.collections ?? [],
    customSaveDir: prev?.customSaveDir ?? game.customSaveDir,
    playtimeSeconds: prev ? Math.max(prev.playtimeSeconds, game.playtimeSeconds) : game.playtimeSeconds,
  };
  persist();
  notifyLibrary();
  return s.library[game.slug];
}

export function patchLibraryGame(slug: string, patch: Partial<LibraryGame>): LibraryGame | null {
  const s = ensureMemoryState();
  const existing = s.library[slug];
  if (!existing) return null;
  s.library[slug] = { ...existing, ...patch };
  persist();
  notifyLibrary();
  return s.library[slug];
}

export function removeLibraryGame(slug: string): void {
  const s = ensureMemoryState();
  if (s.library[slug]) {
    delete s.library[slug];
    persist();
    notifyLibrary();
  }
}

// --- Async PBKDF2 Launch Privacy PIN ---
async function hashPinPbkdf2(pin: string, salt: string): Promise<string> {
  const derived = await pbkdf2Async(pin, salt, PIN_PBKDF2_ITERATIONS, PIN_KEYLEN, 'sha512');
  return derived.toString('hex');
}

export function hasPrivacyPin(): boolean {
  const s = ensureMemoryState();
  return Boolean(s.privacyPinHash && s.settings.privacyPinEnabled);
}

export async function setPrivacyPin(pin: string): Promise<boolean> {
  const clean = pin.trim();
  if (clean.length < 4) return false;
  const s = ensureMemoryState();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPinPbkdf2(clean, salt);
  s.privacyPinHash = `pbkdf2$${salt}$${hash}`;
  s.settings.privacyPinEnabled = true;
  persist();
  return true;
}

export async function verifyPrivacyPin(pin: string): Promise<boolean> {
  const s = ensureMemoryState();
  if (!s.privacyPinHash) return true;
  const parts = s.privacyPinHash.split('$');
  const clean = pin.trim();

  if (parts.length === 3 && parts[0] === 'pbkdf2') {
    const [, salt, storedHash] = parts;
    if (!salt || !storedHash) return true;
    const candidate = await hashPinPbkdf2(clean, salt);
    const a = Buffer.from(candidate, 'hex');
    const b = Buffer.from(storedHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return true;
}

export function clearPrivacyPin(): void {
  const s = ensureMemoryState();
  delete s.privacyPinHash;
  s.settings.privacyPinEnabled = false;
  persist();
}
