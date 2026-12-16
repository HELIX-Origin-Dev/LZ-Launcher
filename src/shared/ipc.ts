/**
 * The IPC contract between the main process and the renderer.
 *
 * Three things live here and nowhere else:
 *
 *  1. **Channel names** — one constant registry. The main process registers
 *     handlers against these and the preload forwards to them. No string
 *     literals anywhere else, so a rename is a compile-time change.
 *  2. **Event channels** — what the main process pushes without being asked.
 *  3. **The desktop bridge** — the exact object `contextBridge` exposes as
 *     `window.desktop`. This is the renderer's entire view of the OS: anything
 *     not on this interface is unreachable from the UI. That is the security
 *     boundary, so it is kept explicit and narrow.
 *
 * Isomorphic: no `electron`, no `node:*`, no DOM.
 *
 * Channels land with their services (Phase 2): app/window only for the
 * foundation skeleton. No dead channels for unbuilt services.
 */
import type { AppInfo } from './types';

/** Registry of every request/response IPC channel, grouped by feature. */
export const IpcChannel = {
  app: {
    info: 'app:info',
    openExternal: 'app:openExternal',
    quit: 'app:quit',
  },

  window: {
    minimize: 'win:minimize',
    maximize: 'win:maximize',
    close: 'win:close',
  },
} as const;

/** Server → renderer push channels. */
export const IpcEvent = {} as const;

/**
 * The surface `contextBridge` exposes as `window.desktop`.
 *
 * Grouped by feature to match the channel registry. Every method returns a
 * promise because all of it crosses the process boundary.
 */
declare global {
  interface Window {
    /** Set by the preload via contextBridge; undefined outside Electron. */
    desktop?: DesktopBridge;
  }
}

export interface DesktopBridge {
  app: {
    getInfo: () => Promise<AppInfo>;
    openExternal: (url: string) => Promise<boolean>;
    quit: () => Promise<void>;
  };

  window: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
  };
}
