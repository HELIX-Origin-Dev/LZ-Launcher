/**
 * Electron main-process entry point.
 *
 * Owns application lifecycle and window creation. All feature behaviour
 * lives in `src/main/services/*` (Phase 2); this file stays about wiring
 * and lifecycle so the startup path is easy to read.
 *
 * Composition root: services are constructed in `whenReady` and injected
 * through narrow interfaces as they land (Phase 2).
 */
import { app, BrowserWindow, ipcMain, Menu, screen, shell } from 'electron';
import fs from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getPlatform } from './platform';
import { IpcChannel } from '../shared/ipc';
import type { AppInfo } from '../shared/types';

/**
 * Compiled layout, relative to `dist-electron/main/`:
 *   ../preload/index.js   contextBridge
 *   ../../dist/index.html renderer bundle (production)
 */
const PRELOAD_PATH = path.join(__dirname, '..', 'preload', 'index.js');
const RENDERER_HTML = path.join(__dirname, '..', '..', 'dist', 'index.html');

/**
 * Data-root override for isolated profiles (CDP smoke, tests): when
 * `LZ_DATA_ROOT` is set, all app directories resolve under it instead
 * of the per-OS layout. Must be applied before any service reads paths.
 */
const dataRootOverride = process.env.LZ_DATA_ROOT || undefined;
const appDirs = getPlatform().directories(dataRootOverride);

/**
 * Branding-kit app icon for BrowserWindow `icon:` (taskbar/Alt-Tab/
 * title): resolved from the platform adapter's `iconFile` against
 * `build/icons/` — repo layout in dev, `app.asar.unpacked` packaged
 * (the packager ships build/icons unpacked alongside the asar).
 */
function resolveAppIconPath(): string | undefined {
  const rel = getPlatform().windowChrome().iconFile;
  if (!rel) return undefined;
  const candidate = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'icons', rel)
    : path.join(__dirname, '..', '..', 'build', 'icons', rel);
  return fs.existsSync(candidate) ? candidate : undefined;
}

// The OS-level app/window name. Electron otherwise falls back to
// "Electron" whenever the launch context has no discoverable
// package.json (dev runs pointed at dist-electron/), so set it
// explicitly from the canonical app name.
app.setName('LZ Launcher');
app.setPath('userData', appDirs.dataDir);
// Frameless app with renderer-drawn controls: skip building the
// default application menu entirely (startup cost, Electron perf docs).
Menu.setApplicationMenu(null);

/** Set by `scripts/dev/electron.mjs` when running against the Vite dev server. */
function rendererUrl(): string | null {
  return process.env.ELECTRON_RENDERER_URL ?? null;
}

function isAllowedNavigation(url: string): boolean {
  const devUrl = rendererUrl();
  if (devUrl && url.startsWith(devUrl)) return true;
  if (url.startsWith('file://')) {
    try {
      const target = path.resolve(new URL(url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      return target === path.resolve(RENDERER_HTML) || target.startsWith(path.resolve(path.dirname(RENDERER_HTML)) + path.sep);
    } catch {
      return false;
    }
  }
  return false;
}

function openExternalSafe(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function createWindow(): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1440, Math.max(1024, Math.floor(workArea.width * 0.9)));
  const height = Math.min(900, Math.max(700, Math.floor(workArea.height * 0.9)));
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#090b12',
    icon: resolveAppIconPath(),
    title: app.getName(),
    // Per-OS chrome from the platform adapter: macOS keeps its native
    // traffic lights (hiddenInset), KDE gets native decorations
    // (frame: true), Windows and other Linux desktops are frameless
    // with renderer-drawn controls flush right.
    ...getPlatform().windowChrome(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      // Hard security defaults: the renderer is untrusted content.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  // Navigation policy: the window may only ever show app surface
  // (dev server / packaged renderer). Anything else is blocked;
  // genuine external links go to the OS browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (isAllowedNavigation(url)) return;
    event.preventDefault();
    if (openExternalSafe(url)) {
      void shell.openExternal(url);
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (openExternalSafe(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());

  const devUrl = rendererUrl();
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(RENDERER_HTML);
  }
  return win;
}

function getCurrentWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function registerIpcHandlers(): void {
  ipcMain.handle(IpcChannel.app.info, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    platform: process.platform,
    windowControls: getPlatform().windowChrome().controls,
    isPackaged: app.isPackaged,
  }));
  ipcMain.handle(IpcChannel.app.openExternal, async (_event, url: unknown): Promise<boolean> => {
    if (typeof url !== 'string' || !openExternalSafe(url)) return false;
    await shell.openExternal(url);
    return true;
  });
  ipcMain.handle(IpcChannel.app.quit, () => {
    app.quit();
  });
  ipcMain.handle(IpcChannel.window.minimize, (event) => {
    getCurrentWindow(event)?.minimize();
  });
  ipcMain.handle(IpcChannel.window.maximize, (event) => {
    const win = getCurrentWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle(IpcChannel.window.close, (event) => {
    getCurrentWindow(event)?.close();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  void app.whenReady().then(() => {
    // Directory creation is off the critical path (async, unawaited):
    // nothing at window-create time depends on these existing yet.
    void Promise.allSettled(
      [appDirs.configDir, appDirs.dataDir, appDirs.cacheDir, appDirs.logsDir].map((dir) =>
        mkdir(dir, { recursive: true })
      )
    );
    registerIpcHandlers();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (getPlatform().id !== 'macos') app.quit();
  });
}
