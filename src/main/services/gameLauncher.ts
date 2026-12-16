/**
 * Engine-aware launch-target discovery for freshly installed games.
 *
 * Walks the install tree (bounded depth) and scores candidates by
 * engine/title/platform hints: Ren'Py/RPG Maker entry points, Unity
 * `_Data` companions, Unreal `-Win64-Shipping`, HTML5 `index.html`,
 * macOS `.app`/`.dmg`, Linux AppImage/shell/ELF binaries, APKs.
 *
 * Launching itself (process spawn, playtime tracking, ad-blocked web
 * games) lands with the remaining Phase 2 services.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LibraryGame, MirrorPlatform } from '../../shared/types';
import { getPlatform } from '../platform';

const IGNORED_EXE_PATTERNS = [
  /^unins\d*\.exe$/i,
  /^uninstall.*\.exe$/i,
  /^unitycrashhandler(?:32|64)?\.exe$/i,
  /^crashreporter.*\.exe$/i,
  /^ue4prereqsetup.*\.exe$/i,
  /^vc_redist.*\.exe$/i,
  /^dxsetup\.exe$/i,
  /^pythonw?\.exe$/i,
  /^zsync(?:make)?\.exe$/i,
  /^notification_helper\.exe$/i,
  /^chrome_proxy\.exe$/i,
  /^elevate\.exe$/i,
  /_console\.exe$/i,
  /^setup\.exe$/i,
];

const IGNORED_DIRS = new Set([
  'lib',
  'renpy',
  'redist',
  '_commonredist',
  '__macosx',
  'locales',
  'swiftshader',
]);

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function isElfBinary(filePath: string): Promise<boolean> {
  let fh: fsp.FileHandle | null = null;
  try {
    fh = await fsp.open(filePath, 'r');
    const buf = Buffer.alloc(4);
    const { bytesRead } = await fh.read(buf, 0, 4, 0);
    return (
      bytesRead === 4 &&
      buf[0] === 0x7f &&
      buf[1] === 0x45 &&
      buf[2] === 0x4c &&
      buf[3] === 0x46
    );
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => undefined);
  }
}

export async function discoverLaunchTarget(
  installDir: string,
  engineHint = '',
  titleHint = '',
  platformHint?: MirrorPlatform
): Promise<{ executablePath: string; executableType: LibraryGame['executableType'] }> {
  if (platformHint === 'cg') {
    return { executablePath: installDir, executableType: 'cg' };
  }

  const platformId = getPlatform().id;
  const winExes: { filePath: string; depth: number; size: number; name: string }[] = [];
  const macApps: { filePath: string; depth: number; name: string }[] = [];
  const macDmgs: { filePath: string; depth: number; name: string }[] = [];
  const linuxBins: { filePath: string; depth: number; size: number; name: string; priority: number }[] = [];
  const apks: { filePath: string; depth: number; name: string }[] = [];
  const htmls: { filePath: string; depth: number; name: string }[] = [];

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 4) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (lower.endsWith('.app')) {
          macApps.push({ filePath: full, depth, name: entry.name });
          continue;
        }
        if (!IGNORED_DIRS.has(lower)) await walk(full, depth + 1);
      } else if (entry.isFile()) {
        if (lower.endsWith('.apk')) {
          apks.push({ filePath: full, depth, name: entry.name });
        } else if (lower.endsWith('.dmg')) {
          macDmgs.push({ filePath: full, depth, name: entry.name });
        } else if (lower.endsWith('.exe') && !IGNORED_EXE_PATTERNS.some((rx) => rx.test(entry.name))) {
          try {
            const st = await fsp.stat(full);
            winExes.push({ filePath: full, depth, size: st.size, name: entry.name });
          } catch {
            // ignore
          }
        } else if (lower.endsWith('.appimage')) {
          linuxBins.push({ filePath: full, depth, size: 0, name: entry.name, priority: 1 });
        } else if (lower.endsWith('.sh') && !/uninstall/i.test(lower)) {
          linuxBins.push({ filePath: full, depth, size: 0, name: entry.name, priority: 2 });
        } else if (lower.endsWith('.x86_64') || lower.endsWith('.x86')) {
          linuxBins.push({ filePath: full, depth, size: 0, name: entry.name, priority: 3 });
        } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
          htmls.push({ filePath: full, depth, name: entry.name });
        } else if (platformId === 'linux' && depth <= 2 && !path.extname(entry.name)) {
          if (await isElfBinary(full)) {
            try {
              const st = await fsp.stat(full);
              linuxBins.push({ filePath: full, depth, size: st.size, name: entry.name, priority: 4 });
            } catch {
              // ignore
            }
          }
        }
      }
    }
  }

  await walk(installDir, 0);

  if (
    platformHint === 'android' ||
    (apks.length > 0 && winExes.length === 0 && macApps.length === 0 && linuxBins.length === 0)
  ) {
    if (apks.length > 0) {
      apks.sort((a, b) => a.depth - b.depth);
      return { executablePath: apks[0].filePath, executableType: 'apk' };
    }
  }

  const normalizedTitle = titleHint.toLowerCase().replace(/[^a-z0-9]/g, '');
  const eng = engineHint.toLowerCase();

  if (eng.includes('html') && htmls.length > 0) {
    htmls.sort((a, b) => {
      const aIndex = /^index\.html?$/i.test(a.name) ? -10 : 0;
      const bIndex = /^index\.html?$/i.test(b.name) ? -10 : 0;
      return a.depth + aIndex - (b.depth + bIndex);
    });
    return { executablePath: htmls[0].filePath, executableType: 'html' };
  }

  if (platformId === 'macos' || platformHint === 'mac') {
    if (macApps.length > 0) {
      macApps.sort((a, b) => a.depth - b.depth);
      return { executablePath: macApps[0].filePath, executableType: 'native' };
    }
    if (macDmgs.length > 0) {
      macDmgs.sort((a, b) => a.depth - b.depth);
      return { executablePath: macDmgs[0].filePath, executableType: 'dmg' };
    }
    if (linuxBins.length > 0) {
      linuxBins.sort((a, b) => a.depth * 10 + a.priority - (b.depth * 10 + b.priority));
      return { executablePath: linuxBins[0].filePath, executableType: 'native' };
    }
  }

  if (platformId === 'linux' || platformHint === 'linux') {
    if (linuxBins.length > 0) {
      linuxBins.sort((a, b) => a.depth * 10 + a.priority - (b.depth * 10 + b.priority));
      return { executablePath: linuxBins[0].filePath, executableType: 'native' };
    }
  }

  if (winExes.length > 0) {
    const scored = await Promise.all(
      winExes.map(async (e) => {
        let score = e.depth * 100;
        const lower = e.name.toLowerCase();
        const base = lower.replace(/\.exe$/, '').replace(/[^a-z0-9]/g, '');

        if ((eng.includes('rpg') || eng.includes('wolf')) && (lower === 'game.exe' || lower === 'nw.exe')) {
          score -= 80;
        }
        const dataDir = path.join(path.dirname(e.filePath), `${e.name.replace(/\.exe$/i, '')}_Data`);
        if (await pathExists(dataDir)) score -= 90;
        if (lower.endsWith('-win64-shipping.exe')) score -= 60;
        if (
          normalizedTitle &&
          base &&
          (base.includes(normalizedTitle.slice(0, 6)) || normalizedTitle.includes(base))
        ) {
          score -= 70;
        }
        if (e.size > 500_000) score -= 15;
        return { item: e, score };
      })
    );
    scored.sort((a, b) => a.score - b.score);
    return { executablePath: scored[0].item.filePath, executableType: 'native' };
  }

  if (htmls.length > 0) {
    htmls.sort((a, b) => {
      const aIndex = /^index\.html?$/i.test(a.name) ? -10 : 0;
      const bIndex = /^index\.html?$/i.test(b.name) ? -10 : 0;
      return a.depth + aIndex - (b.depth + bIndex);
    });
    return { executablePath: htmls[0].filePath, executableType: 'html' };
  }

  return { executablePath: '', executableType: 'native' };
}
