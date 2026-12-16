import fs from 'node:fs';
import path from 'node:path';

import log from 'electron-log/main';

import { getAppDirectories } from './appDirectories';

/**
 * Main-process logging (electron-log): console + rotating file, plus
 * uncaught-exception capture. A packaged app is a GUI binary with no
 * attached console — without this, main-process diagnostics (crash
 * handlers, load failures) simply vanish for end users/support.
 *
 * The file lives in the platform adapter's `logsDir` — the per-OS
 * conventional log location (Windows: app data under %LOCALAPPDATA%;
 * macOS: ~/Library/Logs; Linux: XDG state) — not electron-log's
 * userData default, and honours the LZ_DATA_ROOT test isolation.
 * Initialisation is best-effort: logging must never break startup.
 */
let initialized = false;

export function initAppLogger(packaged = false): void {
  if (initialized) return;
  initialized = true;
  try {
    log.initialize();
    const { logsDir } = getAppDirectories();
    fs.mkdirSync(logsDir, { recursive: true });
    log.transports.file.resolvePathFn = () => path.join(logsDir, 'main.log');
    // Production starts silent; applyLogLevel (called right after the
    // store loads) decides from the persisted setting.
    log.transports.file.level = packaged ? false : 'info';
    log.transports.console.level = packaged ? false : 'info';
    log.errorHandler.startCatching({ showDialog: false });
  } catch {
    // Fall through to console-only defaults.
  }
}

/** Persisted log-level setting (Settings → Privacy), applied live. */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

/**
 * `null` means logging disabled. The effective level is resolved in
 * main from the mode-specific settings key (`devLogLevel` /
 * `prodLogLevel` — separate keys so neither mode overrides the
 * other's setting; defaults dev `info`, production `null`). Any
 * explicit level is honored in both modes, including hand-edited
 * config: editing the settings file is itself the opt-in.
 * Production logging exists only for bug support; otherwise it just
 * clutters the user's drive with detail.
 */
export function applyLogLevel(level: LogLevel | null): void {
  try {
    const effective = level ?? false;
    log.transports.file.level = effective;
    log.transports.console.level = effective;
  } catch {
    // Logging must never break the app.
  }
}

export default log;
