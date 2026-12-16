/**
 * macOS platform adapter.
 *
 * macOS is permissive on filenames with two exceptions:
 *  - `/` is the path separator
 *  - `:` is the legacy path separator and is translated by Finder, so it is
 *    treated as illegal
 *
 * There are no reserved device names. The filesystem normalisation subtlety is
 * the important one: **HFS+ stores names in NFD** regardless of how they were
 * written, so two names differing only in Unicode normalisation form collide.
 * Everything is normalised to NFC first so the name we record is the name the
 * filesystem will keep.
 *
 * Config and data share `~/Library/Application Support`; caches go to
 * `~/Library/Caches`, per Apple's guidance.
 */
import os from 'node:os';
import path from 'node:path';
import type { AppDirectories, PlatformAdapter, WindowChrome } from './types';
import {
  FILENAME_HEADROOM_BYTES,
  MAX_FILENAME_BYTES,
  normaliseWhitespace,
  truncateUtf8,
} from './common';

export const ORG_NAME = 'HELIX Origin';
export const APP_NAME = 'LZ Launcher';

/** `/` (path separator) and `:` (legacy path separator) plus control chars. */
const ILLEGAL_CHARS = '[/:]|[\\x00-\\x1f]';
const ILLEGAL_RE = new RegExp(ILLEGAL_CHARS);
const ILLEGAL_RE_G = new RegExp(ILLEGAL_CHARS, 'g');

export class MacAdapter implements PlatformAdapter {
  readonly id = 'macos' as const;

  directories(rootOverride?: string): AppDirectories {
    const appSupport = path.join(os.homedir(), 'Library', 'Application Support', ORG_NAME, APP_NAME);

    const configDir = rootOverride ? path.join(rootOverride, 'config') : appSupport;
    const dataDir = rootOverride ? path.join(rootOverride, 'data') : appSupport;
    const cacheDir = rootOverride
      ? path.join(rootOverride, 'cache')
      : path.join(os.homedir(), 'Library', 'Caches', ORG_NAME, APP_NAME, 'Cache');

    return {
      configDir,
      dataDir,
      downloadsDir: path.join(dataDir, 'Downloads'),
      cacheDir,
      // macOS convention: ~/Library/Logs/<org>/<app>.
      logsDir: rootOverride
        ? path.join(rootOverride, 'logs')
        : path.join(os.homedir(), 'Library', 'Logs', ORG_NAME, APP_NAME),
      settingsFile: path.join(configDir, 'settings.json'),
      libraryFile: path.join(configDir, 'library.json'),
      vaultFile: path.join(configDir, 'auth.vault.json'),
      renpySavesRoot: path.join(os.homedir(), 'Library', 'RenPy'),
      unitySavesRoot: path.join(os.homedir(), 'Library', 'Application Support'),
    };
  }

  sanitizeFileName(input: string): string {
    // NFC, not NFD — see the note at the top of this file.
    const cleaned = normaliseWhitespace(input.normalize('NFC').replace(ILLEGAL_RE_G, ' '));
    return truncateUtf8(cleaned, MAX_FILENAME_BYTES - FILENAME_HEADROOM_BYTES);
  }

  isValidFileName(name: string): boolean {
    if (!name) return false;
    if (ILLEGAL_RE.test(name)) return false;
    return Buffer.byteLength(name, 'utf8') <= MAX_FILENAME_BYTES;
  }

  searchProgramDirs(): string[] {
    return [
      '/Applications',
      path.join(os.homedir(), 'Applications'),
      '/usr/local/bin',
      '/opt/homebrew/bin',
      '/opt/local/bin',
    ];
  }

  windowChrome(): WindowChrome {
    // Frameless but keep the OS traffic lights (top-left inset) — macOS
    // provides the window controls; we never recreate them.
    return { frame: false, titleBarStyle: 'hiddenInset', controls: 'native', iconFile: 'macos/icon.icns' };
  }
}
