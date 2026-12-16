/**
 * Windows platform adapter.
 *
 * Windows is the most restrictive of the three on filenames:
 *  - `<>:"/\|?*` and control characters are illegal in a path segment
 *  - `CON`, `PRN`, `AUX`, `NUL`, `COM0-9`, `LPT0-9` are reserved device names
 *  - trailing dots and spaces are stripped **silently** by Win32, so leaving
 *    them in makes two distinct names collide
 *
 * Directory layout splits config (Roaming) from data (Local), matching how
 * Windows expects applications to behave.
 */
import os from 'node:os';
import path from 'node:path';
import type { AppDirectories, PlatformAdapter, WindowChrome } from './types';
import {
  FILENAME_HEADROOM_BYTES,
  MAX_FILENAME_BYTES,
  WINDOWS_RESERVED_NAME_RE,
  normaliseWhitespace,
  truncateUtf8,
} from './common';

export const ORG_NAME = 'HELIX Origin';
export const APP_NAME = 'LZ Launcher';

/** Characters illegal in a Windows path segment. */
const ILLEGAL_CHARS = '[<>:"/\\\\|?*]|[\\x00-\\x1f]';
const ILLEGAL_RE = new RegExp(ILLEGAL_CHARS);
const ILLEGAL_RE_G = new RegExp(ILLEGAL_CHARS, 'g');

export class WindowsAdapter implements PlatformAdapter {
  readonly id = 'windows' as const;

  directories(rootOverride?: string): AppDirectories {
    const roaming = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');

    const configDir = rootOverride
      ? path.join(rootOverride, 'config')
      : path.join(roaming, ORG_NAME, APP_NAME);
    const dataDir = rootOverride
      ? path.join(rootOverride, 'data')
      : path.join(local, ORG_NAME, APP_NAME);

    return {
      configDir,
      dataDir,
      downloadsDir: path.join(dataDir, 'Downloads'),
      cacheDir: rootOverride ? path.join(rootOverride, 'cache') : path.join(dataDir, 'Cache'),
      // Logs live with the rest of the app data under %LOCALAPPDATA%.
      logsDir: rootOverride ? path.join(rootOverride, 'logs') : path.join(dataDir, 'Logs'),
      settingsFile: path.join(configDir, 'settings.json'),
      libraryFile: path.join(configDir, 'library.json'),
      vaultFile: path.join(configDir, 'auth.vault.json'),
      renpySavesRoot: path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'RenPy'),
      unitySavesRoot: path.join(os.homedir(), 'AppData', 'LocalLow'),
    };
  }

  sanitizeFileName(input: string): string {
    let cleaned = normaliseWhitespace(
      input.normalize('NFC').replace(ILLEGAL_RE_G, ' ')
    );

    // Win32 strips these silently — remove them explicitly so the behaviour is
    // visible and consistent rather than dependent on the filesystem.
    cleaned = cleaned.replace(/[. ]+$/, '');

    if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) cleaned = `${cleaned}_`;

    return truncateUtf8(cleaned, MAX_FILENAME_BYTES - FILENAME_HEADROOM_BYTES);
  }

  isValidFileName(name: string): boolean {
    if (!name) return false;
    if (ILLEGAL_RE.test(name)) return false;
    if (/[. ]$/.test(name)) return false;
    if (WINDOWS_RESERVED_NAME_RE.test(name)) return false;
    return Buffer.byteLength(name, 'utf8') <= MAX_FILENAME_BYTES;
  }

  searchProgramDirs(): string[] {
    const dirs = [
      process.env.ProgramFiles ?? 'C:\\Program Files',
      process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : undefined,
    ];
    return dirs.filter((d): d is string => Boolean(d));
  }

  windowChrome(): WindowChrome {
    // Frameless; the renderer draws compact controls flush right.
    return { frame: false, titleBarStyle: 'hidden', controls: 'custom', iconFile: 'windows/icon.ico' };
  }
}
