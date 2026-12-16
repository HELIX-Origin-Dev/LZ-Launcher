/**
 * Shared domain types (isomorphic: no electron, no node:*, no DOM).
 *
 * Foundation types only. LewdZone catalog/download/library types land
 * with their services (Phase 2), ported semantically from the backup
 * app's domain model into the org layout.
 */

/** Anything the renderer can safely learn about the running build. */
export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  /** `process.platform` as a plain string so this file stays isomorphic. */
  platform: string;
  /**
   * Who draws the window controls on this OS, decided by the platform
   * adapter (`'native'` = OS/WM-provided, `'custom'` = renderer-drawn).
   */
  windowControls: 'native' | 'custom';
  /** True in the packaged production build. */
  isPackaged: boolean;
}

// ── Narrowing helpers ─────────────────────────────────────────────────────

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}
