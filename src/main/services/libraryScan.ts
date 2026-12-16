/**
 * The library is bound to what's actually on disk in the configured
 * folders. Every completed install writes an `lz-metadata.json`
 * sidecar into its install folder identifying the game (slug, title,
 * version, engine, platform, executable). At startup (and whenever
 * the folders change in Settings) the configured library and
 * downloads directories are scanned:
 *
 *  - folders with a valid sidecar adopt their recorded identity;
 *  - folders without one (pre-existing installs, e.g. from the
 *    backup app, or manually extracted games) adopt by discovery:
 *    launch-target detection plus a humanized folder title;
 *  - archive-only downloads folders count as downloaded games.
 *
 * Existing library entries are never overwritten by a scan (a user's
 * edited entry wins) and entries whose folders vanished are left
 * alone (Play already surfaces a clear not-found message).
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LibraryGame, LzGameMetadata } from '../../shared/types';
import { platformFilterToMirrorPlatform } from '../../shared/platform';
import {
  getLibraryGame,
  getLibraryGames,
  getSettings,
  patchLibraryGame,
  removeLibraryGame,
  upsertLibraryGame,
} from './store';
import { discoverLaunchTarget } from './gameLauncher';
import { computeDirectorySize } from './extractor';
import { getGameDetail, searchQuick } from './lewdzoneClient';

export const GAME_METADATA_FILE = 'lz-metadata.json';

export async function writeGameMetadata(
  installDir: string,
  meta: Omit<LzGameMetadata, 'app' | 'kind'>
): Promise<void> {
  const payload: LzGameMetadata = { app: 'lz-launcher', kind: 'game-install', ...meta };
  try {
    await fsp.mkdir(installDir, { recursive: true });
    const target = path.join(installDir, GAME_METADATA_FILE);
    const tmp = `${target}.tmp`;
    await fsp.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    await fsp.rename(tmp, target);
  } catch {
    // Sidecar is an optimization for re-identification; the library
    // entry itself is already persisted. Never fail an install on it.
  }
}

async function readGameMetadata(dir: string): Promise<LzGameMetadata | null> {
  try {
    const raw = await fsp.readFile(path.join(dir, GAME_METADATA_FILE), 'utf8');
    const parsed = JSON.parse(raw) as Partial<LzGameMetadata>;
    if (parsed.app !== 'lz-launcher' || parsed.kind !== 'game-install' || !parsed.slug) return null;
    return parsed as LzGameMetadata;
  } catch {
    return null;
  }
}

function humanizeFolderTitle(folderName: string): string {
  return folderName
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Engine hints from well-known install-tree markers (shallow walks). */
async function detectEngineHint(folder: string): Promise<string> {
  const check = async (rel: string, kind: 'dir' | 'glob'): Promise<boolean> => {
    try {
      const entries = await fsp.readdir(path.join(folder, rel), { withFileTypes: true });
      if (kind === 'dir') return entries.length > 0;
      return entries.some((e) => e.isFile());
    } catch {
      return false;
    }
  };
  if (await check('game', 'glob')) {
    try {
      const files = await fsp.readdir(path.join(folder, 'game'));
      if (files.some((f) => f.endsWith('.rpy') || f.endsWith('.rpyc'))) return 'RenPy';
    } catch { /* fall through */ }
  }
  if (await check('www', 'dir')) return 'RPG Maker';
  try {
    const files = await fsp.readdir(folder);
    if (files.some((f) => f.endsWith('_Data')) || files.some((f) => f.toLowerCase() === 'game.ini')) return 'Unity';
    if (files.some((f) => /^index\.html?$/i.test(f))) return 'HTML';
  } catch { /* fall through */ }
  return '';
}

interface SiteMatch {
  slug: string;
  title: string;
  developer: string;
  engine: string;
  coverUrl: string;
  postId?: number;
  version?: string;
  tags: string[];
}

function normalizeTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function titleMatchScore(query: string, candidateTitle: string, candidateSlug: string): number {
  const a = normalizeTitle(query);
  if (!a) return 0;
  let best = 0;
  for (const c of [normalizeTitle(candidateTitle), normalizeTitle(candidateSlug.replace(/-/g, ' '))]) {
    if (!c) continue;
    if (a === c) {
      best = Math.max(best, 3);
    } else if ((a.startsWith(c) || c.startsWith(a)) && Math.min(a.length, c.length) / Math.max(a.length, c.length) >= 0.6) {
      best = Math.max(best, 2);
    } else {
      const at = new Set(a.split(' '));
      const bt = new Set(c.split(' '));
      const inter = [...at].filter((t) => bt.has(t)).length;
      const ratio = inter / Math.max(at.size, bt.size);
      if (ratio >= 0.8 && a.split(' ')[0] === c.split(' ')[0]) best = Math.max(best, 1.5);
    }
  }
  return best;
}

/**
 * Match a discovered folder against the LewdZone catalog by title
 * (quick-search API, then the game detail for version/tags/postId).
 * Conservative thresholds only: a wrong attachment would pin the wrong
 * identity into the generated sidecar forever.
 */
async function findSiteMatch(title: string, folderName: string): Promise<SiteMatch | null> {
  const stripped = title.replace(/\s+v?\d+(?:\.\d+)*.*$/i, '').trim();
  const queries = [...new Set([title, stripped, humanizeFolderTitle(folderName)])].filter(Boolean);
  let best: SiteMatch | null = null;
  let bestScore = 0;
  for (const q of queries) {
    const items = await searchQuick(q).catch(() => []);
    for (const item of items) {
      const score = titleMatchScore(title, item.title, item.slug);
      const altScore = titleMatchScore(stripped, item.title, item.slug);
      const s = Math.max(score, altScore);
      if (s > bestScore) {
        bestScore = s;
        best = {
          slug: item.slug,
          title: item.title,
          developer: item.developer || '',
          engine: item.engine || '',
          coverUrl: item.coverUrl || '',
          postId: item.id || undefined,
          tags: [],
        };
      }
    }
    if (bestScore >= 3) break;
  }
  if (!best || bestScore < 1.5) return null;
  try {
    const detail = await getGameDetail(best.slug);
    if (detail) {
      best = {
        slug: detail.slug || best.slug,
        title: detail.title || best.title,
        developer: detail.developer || best.developer,
        engine: detail.engine || best.engine,
        coverUrl: detail.coverUrl || best.coverUrl,
        postId: detail.postId || best.postId,
        version: detail.version || best.version,
        tags: (detail.tags || []).map((t) => t.label),
      };
    }
  } catch {
    // Quick-search fields are enough for cover/engine/developer.
  }
  return best;
}

/** Rewrite the sidecar from a (possibly enriched) library entry. */
async function writeSidecarFromGame(folder: string, game: LibraryGame, platform: string): Promise<void> {
  await writeGameMetadata(folder, {
    slug: game.slug,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    version: game.installedVersion,
    platform: String(game.platform || platform),
    coverUrl: game.coverUrl,
    tags: game.tags,
    executablePath: game.executablePath,
    executableType: game.executableType,
    source: 'scan',
    installedAt: game.installedAt,
  });
}

/**
 * Upgrade an already-adopted scan entry that was created before site
 * enrichment existed (or without a catalog match at the time): no
 * cover, placeholder developer/engine/version. Real installs
 * (sidecar source smart/mirror/split) are never touched.
 */
async function enrichExistingEntry(folder: string, folderName: string): Promise<boolean> {
  const meta = await readGameMetadata(folder);
  if (meta && meta.source !== 'scan') return false;
  const existing =
    getLibraryGames().find((g) => g.installDir === folder) || getLibraryGame(folderName.toLowerCase());
  if (!existing) return false;
  if (existing.coverUrl) {
    // Backfill the managed flag on scan entries adopted before it existed.
    if (existing.managedByLauncher === undefined && meta?.source === 'scan') {
      patchLibraryGame(existing.slug, { managedByLauncher: false });
      return true;
    }
    return false;
  }
  const match = await findSiteMatch(existing.title, folderName).catch(() => null);
  if (!match) return false;

  const patch: Partial<LibraryGame> = {
    managedByLauncher: false,
    title: match.title || existing.title,
    developer: match.developer || existing.developer,
    engine: match.engine || existing.engine,
    coverUrl: match.coverUrl || existing.coverUrl,
    postId: match.postId ?? existing.postId,
    tags: match.tags.length > 0 ? match.tags : existing.tags,
    installedVersion:
      (!existing.installedVersion || existing.installedVersion === 'Local') && match.version
        ? match.version
        : existing.installedVersion,
  };

  let updated: LibraryGame | null;
  if (match.slug && match.slug !== existing.slug && !getLibraryGame(match.slug)) {
    // Rekey to the site slug, preserving the user's library state.
    const preserved = {
      favorite: existing.favorite,
      collections: existing.collections,
      playtimeSeconds: existing.playtimeSeconds,
      customSaveDir: existing.customSaveDir,
      installedAt: existing.installedAt,
    };
    removeLibraryGame(existing.slug);
    updated = upsertLibraryGame({ ...existing, ...patch, slug: match.slug, ...preserved });
  } else {
    updated = patchLibraryGame(existing.slug, patch);
  }
  if (updated) {
    const settings = getSettings();
    await writeSidecarFromGame(folder, updated, String(settings.defaultPlatform || ''));
    return true;
  }
  return false;
}

async function dirHasAnyFile(dir: string): Promise<boolean> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.some((e) => e.isFile() && !e.name.endsWith('.part') && !e.name.endsWith('.tmp'));
  } catch {
    return false;
  }
}

async function adoptFolder(folder: string, folderName: string): Promise<LibraryGame | null> {
  const meta = await readGameMetadata(folder);
  const slug = meta?.slug || folderName.toLowerCase();
  if (getLibraryGame(slug)) return null;

  const settings = getSettings();
  const platform = platformFilterToMirrorPlatform(settings.defaultPlatform);

  if (meta) {
    const executablePath = meta.executablePath || '';
    let executableType = meta.executableType;
    let resolvedExe = executablePath;
    if (!executablePath || !(await fsp.stat(executablePath).catch(() => null))) {
      const discovered = await discoverLaunchTarget(folder, meta.engine, meta.title);
      resolvedExe = discovered.executablePath;
      executableType = discovered.executableType;
    }
    return upsertLibraryGame({
      slug: meta.slug,
      postId: meta.postId,
      title: meta.title,
      developer: meta.developer || 'Unknown',
      engine: meta.engine || 'Other',
      coverUrl: meta.coverUrl || '',
      installedVersion: meta.version || 'Local',
      managedByLauncher: meta.source !== 'scan',
      installDir: folder,
      executablePath: resolvedExe,
      executableType,
      platform: (meta.platform as LibraryGame['platform']) || platform,
      diskSizeBytes: await computeDirectorySize(folder).catch(() => 0),
      installedAt: meta.installedAt || Date.now(),
      playtimeSeconds: 0,
      favorite: false,
      collections: [],
      tags: meta.tags || [],
    });
  }

  if (!(await dirHasAnyFile(folder))) return null;
  const engineHint = await detectEngineHint(folder);
  const title = humanizeFolderTitle(folderName);
  // Enrich from the site catalog by title when a confident match exists;
  // the generated sidecar then carries cover/developer/engine/tags.
  const match = await findSiteMatch(title, folderName).catch(() => null);
  if (match && getLibraryGame(match.slug)) return null; // already in library under its site slug
  const finalSlug = match?.slug || slug;
  const discovered = await discoverLaunchTarget(folder, match?.engine || engineHint, match?.title || title);
  const stat = await fsp.stat(folder).catch(() => null);
  const game = upsertLibraryGame({
    slug: finalSlug,
    postId: match?.postId,
    title: match?.title || title,
    developer: match?.developer || 'Unknown',
    engine: match?.engine || engineHint || 'Other',
    coverUrl: match?.coverUrl || '',
    installedVersion: match?.version || 'Local',
    managedByLauncher: false,
    installDir: folder,
    executablePath: discovered.executablePath,
    executableType: discovered.executableType,
    platform,
    diskSizeBytes: await computeDirectorySize(folder).catch(() => 0),
    installedAt: stat?.mtimeMs || Date.now(),
    playtimeSeconds: 0,
    favorite: false,
    collections: [],
    tags: match?.tags || [],
  });
  // Persist what the scan identified so the next launch binds the
  // folder by metadata instead of re-deriving it heuristically.
  await writeSidecarFromGame(folder, game, String(platform));
  return game;
}

async function scanRoot(root: string): Promise<number> {
  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true, encoding: 'utf8' });
  } catch {
    return 0;
  }
  let adopted = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folder = path.join(root, entry.name);
    const before = getLibraryGame(entry.name.toLowerCase());
    const game = await adoptFolder(folder, entry.name).catch(() => null);
    if (game && !before) adopted++;
    if (!game) {
      // Already-adopted scan entries from before enrichment existed:
      // upgrade them in place (cover/engine/developer/version).
      const enriched = await enrichExistingEntry(folder, entry.name).catch(() => false);
      if (enriched) adopted++;
    }
  }
  return adopted;
}

/** Adopt games already present in the configured library/downloads folders. */
export async function scanConfiguredFolders(): Promise<{ adopted: number }> {
  const settings = getSettings();
  let adopted = 0;
  adopted += await scanRoot(settings.libraryDir);
  if (settings.downloadsDir !== settings.libraryDir) {
    adopted += await scanRoot(settings.downloadsDir);
  }
  return { adopted };
}
