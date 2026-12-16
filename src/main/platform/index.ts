/**
 * Platform adapter selection.
 *
 * Nothing else in the codebase should read `process.platform`. It calls
 * `getPlatform()` and asks the adapter — which keeps every OS-specific rule in
 * exactly one place per OS, and makes the differences explicit and testable.
 *
 *   getPlatform().directories()          // where app data lives
 *   getPlatform().sanitizeFileName(t)    // safe path segment on this OS
 *   getPlatform().isValidFileName(n)     // is this name legal here?
 *
 * For names that must survive being copied to another machine, use
 * `portableFileName` from `./common` instead of the per-OS rule.
 */
import { MacAdapter } from './macos';
import { LinuxAdapter } from './linux';
import { WindowsAdapter } from './windows';
import type { PlatformAdapter, PlatformId } from './types';

export type { PlatformAdapter, PlatformId, AppDirectories } from './types';
export {
  MAX_FILENAME_BYTES,
  portableFileName,
  truncateUtf8,
} from './common';

let adapter: PlatformAdapter | null = null;

/** Construct the adapter for a given platform id. Used internally and by tests. */
export function createAdapter(id: PlatformId): PlatformAdapter {
  switch (id) {
    case 'windows':
      return new WindowsAdapter();
    case 'macos':
      return new MacAdapter();
    case 'linux':
      return new LinuxAdapter();
    default: {
      const exhaustive: never = id;
      throw new Error(`Unsupported platform: ${String(exhaustive)}`);
    }
  }
}

/**
 * Map a Node `process.platform` value onto a supported platform id.
 * Throws for unsupported systems rather than silently misbehaving.
 */
export function platformIdFor(processPlatform: NodeJS.Platform): PlatformId {
  switch (processPlatform) {
    case 'win32':
      return 'windows';
    case 'darwin':
      return 'macos';
    case 'linux':
      return 'linux';
    default:
      throw new Error(
        `Unsupported platform "${processPlatform}". Supported: win32, darwin, linux.`
      );
  }
}

/** The adapter for the current platform. Constructed once and cached. */
export function getPlatform(): PlatformAdapter {
  if (!adapter) adapter = createAdapter(platformIdFor(process.platform));
  return adapter;
}

/**
 * Override the adapter.
 *
 * Tests use this to exercise Windows or macOS naming rules on any host. Call
 * with `null` to restore the real platform adapter.
 */
export function setPlatformAdapter(custom: PlatformAdapter | null): void {
  adapter = custom;
}
