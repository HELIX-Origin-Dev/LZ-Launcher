/**
 * Linux platform adapter.
 *
 * Linux is the most permissive: only `/` (the path separator) and NUL are
 * illegal in a path segment. Everything else — colons, asterisks, question
 * marks, quotes — is a perfectly ordinary filename character.
 *
 * That permissiveness is exactly why the platform layer exists. Applying
 * Windows' rules on Linux produces needlessly mangled names; applying Linux's
 * rules on Windows produces files that cannot be created. Each adapter knows
 * its own limits.
 *
 * Directory layout follows the XDG Base Directory Specification.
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

/** Only `/` and control characters (NUL among them) are illegal. */
const ILLEGAL_CHARS = '[/]|[\\x00-\\x1f]';
const ILLEGAL_RE = new RegExp(ILLEGAL_CHARS);
const ILLEGAL_RE_G = new RegExp(ILLEGAL_CHARS, 'g');

export class LinuxAdapter implements PlatformAdapter {
  readonly id = 'linux' as const;

  directories(rootOverride?: string): AppDirectories {
    const xdgConfig = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
    const xdgData = process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share');
    const xdgCache = process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache');
    const xdgState = process.env.XDG_STATE_HOME ?? path.join(os.homedir(), '.local', 'state');

    const configDir = rootOverride
      ? path.join(rootOverride, 'config')
      : path.join(xdgConfig, ORG_NAME, APP_NAME);
    const dataDir = rootOverride
      ? path.join(rootOverride, 'data')
      : path.join(xdgData, ORG_NAME, APP_NAME);
    const cacheDir = rootOverride
      ? path.join(rootOverride, 'cache')
      : path.join(xdgCache, ORG_NAME, APP_NAME, 'Cache');

    return {
      configDir,
      dataDir,
      downloadsDir: path.join(dataDir, 'Downloads'),
      cacheDir,
      // XDG state is where logs belong on Linux.
      logsDir: rootOverride
        ? path.join(rootOverride, 'logs')
        : path.join(xdgState, ORG_NAME, APP_NAME),
      settingsFile: path.join(configDir, 'settings.json'),
      libraryFile: path.join(configDir, 'library.json'),
      vaultFile: path.join(configDir, 'auth.vault.json'),
      renpySavesRoot: path.join(os.homedir(), '.renpy'),
      unitySavesRoot: path.join(os.homedir(), '.config', 'unity3d'),
    };
  }

  sanitizeFileName(input: string): string {
    // Linux keeps more characters than the other platforms, so a title is far
    // less likely to need mangling here.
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
      '/usr/bin',
      '/usr/local/bin',
      path.join(os.homedir(), '.local', 'bin'),
      '/opt',
      '/snap/bin',
    ];
  }

  windowChrome(env: NodeJS.ProcessEnv = process.env): WindowChrome {
    // Linux desktops disagree about decorations, so this is decided here,
    // per environment:
    //  - KDE/Plasma: server decorations (`frame: true`, native buttons).
    //    Plasma users configure button layout/side in system settings;
    //    respecting their window manager beats overriding it.
    //  - Everything else (GNOME — whose Wayland compositor ignores server
    //    decorations anyway — and other WMs): frameless with the
    //    renderer's own compact controls flush right.
    const desktop =
      `${env.XDG_CURRENT_DESKTOP ?? ''}:${env.XDG_SESSION_DESKTOP ?? ''}:${env.DESKTOP_SESSION ?? ''}`.toLowerCase();
    if (desktop.includes('kde') || desktop.includes('plasma')) {
      return { frame: true, controls: 'native', iconFile: 'linux/png/512x512.png' };
    }
    return { frame: false, titleBarStyle: 'hidden', controls: 'custom', iconFile: 'linux/png/512x512.png' };
  }
}
