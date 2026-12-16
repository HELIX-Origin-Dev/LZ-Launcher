/**
 * Preload script — the security boundary between the renderer and the OS.
 *
 * This is the only code that touches both `ipcRenderer` and the page. It
 * publishes a single typed object on `window.desktop` (see `DesktopBridge` in
 * `src/shared/ipc.ts`) and nothing else.
 *
 * Because `contextIsolation` stays on and `nodeIntegration` stays off, this
 * file is the complete attack surface for renderer content — keep it thin.
 *
 * The channel constants below are **inlined, not imported**: a sandboxed
 * preload (`sandbox: true`) may only require `electron` and Node built-ins,
 * so `require("../shared/ipc")` fails and `window.desktop` never appears.
 * They must mirror `src/shared/ipc.ts` exactly — update both together.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge } from '../shared/ipc';

/** Mirrors IpcChannel in src/shared/ipc.ts — see header. */
const IpcChannel = {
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
};

const bridge: DesktopBridge = {
  app: {
    getInfo: () => ipcRenderer.invoke(IpcChannel.app.info),
    openExternal: (url) => ipcRenderer.invoke(IpcChannel.app.openExternal, url),
    quit: () => ipcRenderer.invoke(IpcChannel.app.quit),
  },
  window: {
    minimize: () => ipcRenderer.invoke(IpcChannel.window.minimize),
    maximize: () => ipcRenderer.invoke(IpcChannel.window.maximize),
    close: () => ipcRenderer.invoke(IpcChannel.window.close),
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);
