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
import { getLibraryGame, getSettings, upsertLibraryGame } from './store';
import { discoverLaunchTarget } from './gameLauncher';
import { computeDirectorySize } from './extractor';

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
  const discovered = await discoverLaunchTarget(folder, engineHint, title);
  const stat = await fsp.stat(folder).catch(() => null);
  const game = upsertLibraryGame({
    slug,
    title,
    developer: 'Unknown',
    engine: engineHint || 'Other',
    coverUrl: '',
    installedVersion: 'Local',
    installDir: folder,
    executablePath: discovered.executablePath,
    executableType: discovered.executableType,
    platform,
    diskSizeBytes: await computeDirectorySize(folder).catch(() => 0),
    installedAt: stat?.mtimeMs || Date.now(),
    playtimeSeconds: 0,
    favorite: false,
    collections: [],
    tags: [],
  });
  // Persist what the scan identified so the next launch binds the
  // folder by metadata instead of re-deriving it heuristically.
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
    const before = getLibraryGame(entry.name.toLowerCase());
    const game = await adoptFolder(path.join(root, entry.name), entry.name).catch(() => null);
    if (game && !before) adopted++;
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
