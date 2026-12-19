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
import { app, BrowserWindow, globalShortcut, Menu, protocol, screen, session, shell, Tray } from 'electron';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getPlatform } from './platform';
import { IpcEvent } from '../shared/ipc';
import { registerIpcHandlers } from './services/ipcHandlers';
import {
  flushStore,
  getLibraryGame,
  getSettings,
  hasPrivacyPin,
  initStore,
  onCollectionsChanged,
  onLibraryChanged,
  updateSettings,
  waitForStoreReady,
} from './services/store';
import {
  flushDownloadQueue,
  initDownloadManager,
  listDownloadTasks,
  onDownloadsChanged,
  setDownloadParentWindow,
} from './services/downloadManager';
import { flushCredentialsVault, initCredentialsVault } from './services/credentialsVault';
import { clearStoreCache, hydrateStoreCache } from './services/lewdzoneClient';
import {
  onAuthStateChanged,
  refreshAuthState,
  setAuthServiceContext,
  userAgent,
} from './services/authService';
import { attachAdBlockerToSession, initAdBlocker, onAdBlockStats } from './services/adblocker';
import { onRunningGamesChanged } from './services/gameLauncher';
import { hardenSessionPermissions } from './services/security';
import log, { initAppLogger } from './services/appLogger';
import { clampWindowGeometry } from './services/windowSizing';
import { GAME_METADATA_ZIP, scanConfiguredFolders } from './services/libraryScan';
import { applyWindowIcon, getWindowIconImage } from './services/appIcon';
import { readZipEntryMatchingAsync } from './services/sidecarZip';
import { disposeParseWorker } from './services/parseWorkerClient';
import { disposeBrowserApiEngine } from './services/lewdzoneClient';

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



// The OS-level app/window name. Electron otherwise falls back to
// "Electron" whenever the launch context has no discoverable
// package.json (dev runs pointed at dist-electron/), so set it
// explicitly from the canonical app name.
app.setName('LZ Launcher');
app.setPath('userData', appDirs.dataDir);
// Fresh explicit AppUserModelId (never used by any previous LZ build):
// Windows caches taskbar icons per AUMID, and the entries for both
// `electron.app.LZ Launcher` (default from setName) and the earlier
// `com.helixorigin.lz-launcher` were populated with the stock Electron
// icon during the broken-icon era — serving stale icons no matter how
// correct the exe/window icons became (electron-builder#2062,
// electron#28581). A never-used ID starts with an empty cache slot, so
// Windows resolves the icon from the stamped exe / window icon and
// caches the right one.
// The toast activator CLSID is fixed (not random per run) so
// notifications attribute to this app consistently.
if (getPlatform().id === 'windows') {
  app.setAppUserModelId('com.helixorigin.lzlauncher');
  app.setToastActivatorCLSID('{6E2A4B1C-9D3F-4A57-8E10-1C5B7D2F9A04}');
}
// Main-process logging + uncaught-exception capture to
// <logsDir>/main.log (dev always; packaged silent unless opted in).
// This was defined but never called — crashes left no log at all.
initAppLogger(app.isPackaged);

// lzsidecar:// streams images straight out of per-game sidecar archives
// (lz-metadata.cbz: images/cover.*, images/screenshots/*) so cards never
// refetch cover art from the network. Must register before ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'lzsidecar', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const SIDECAR_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function registerSidecarProtocol(): void {
  protocol.handle('lzsidecar', async (request) => {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      const slug = parts[0];
      const kind = parts[1];
      if (url.hostname !== 'game' || !slug || !kind) return new Response('bad request', { status: 400 });
      const game = getLibraryGame(slug);
      const installDir = game?.installDir;
      if (!installDir) return new Response('not found', { status: 404 });
      const zipPath = path.join(installDir, GAME_METADATA_ZIP);
      const hit =
        kind === 'cover'
          ? await readZipEntryMatchingAsync(zipPath, (n) => n.startsWith('images/cover.'))
          : kind === 'shot'
            ? await readZipEntryMatchingAsync(zipPath, (n) => n.startsWith(`images/screenshots/${parts[2]}.`))
            : null;
      if (!hit) return new Response('not found', { status: 404 });
      const ext = hit.name.split('.').pop()?.toLowerCase() || '';
      return new Response(new Uint8Array(hit.data), {
        headers: { 'Content-Type': SIDECAR_MIME[ext] || 'application/octet-stream' },
      });
    } catch {
      return new Response('error', { status: 500 });
    }
  });
}
// Frameless app with renderer-drawn controls: skip building the
// default application menu entirely (startup cost, Electron perf docs).
Menu.setApplicationMenu(null);

let mainWindow: BrowserWindow | null = null;
let appTray: Tray | null = null;
let isQuitting = false;

function broadcast(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** Boss Key: blur covers, then hide to tray (or minimize when no tray). */
function triggerBossKeyAction(): void {
  const cur = getSettings();
  if (!cur.sfwBlurCovers) {
    updateSettings({ sfwBlurCovers: true });
  }
  broadcast(IpcEvent.privacyBossKey, true);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (cur.minimizeToTray && appTray) mainWindow.hide();
    else mainWindow.minimize();
  }
}

async function setupSystemTray(): Promise<void> {
  if (appTray) return;
  const img = getWindowIconImage();
  if (!img) return;
  try {
    appTray = new Tray(getPlatform().id === 'macos' ? img.resize({ width: 18, height: 18 }) : img);
    appTray.setToolTip('LZ Launcher');

    const rebuildMenu = () => {
      const s = getSettings();
      const activeCount = listDownloadTasks().filter(
        (d) => d.stage !== 'completed' && d.stage !== 'failed' && d.stage !== 'cancelled' && d.stage !== 'paused'
      ).length;
      const menu = Menu.buildFromTemplate([
        { label: 'Show LZ Launcher', click: () => showMainWindow() },
        {
          label: activeCount > 0 ? `Active Downloads (${activeCount})` : 'Downloads',
          click: () => showMainWindow(),
        },
        { type: 'separator' },
        {
          label: s.sfwBlurCovers ? 'Disable Cover Blur' : 'Enable Cover Blur',
          click: () => {
            updateSettings({ sfwBlurCovers: !s.sfwBlurCovers });
            broadcast(IpcEvent.privacyBossKey, false);
          },
        },
        ...(hasPrivacyPin()
          ? [
              {
                label: 'Lock Launcher Now',
                click: () => broadcast(IpcEvent.privacyLockRequested, true),
              },
            ]
          : []),
        {
          label: 'Boss Key (Hide & Blur)',
          click: () => triggerBossKeyAction(),
        },
        { type: 'separator' },
        {
          label: 'Quit LZ Launcher',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ]);
      appTray?.setContextMenu(menu);
    };

    appTray.on('click', () => {
      if (mainWindow?.isVisible()) mainWindow.focus();
      else showMainWindow();
    });
    appTray.on('right-click', rebuildMenu);
    rebuildMenu();
  } catch (err) {
    console.warn('[Tray] Could not initialize system tray:', err);
  }
}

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
  session.defaultSession.setUserAgent(userAgent());
  hardenSessionPermissions(session.defaultSession);
  attachAdBlockerToSession(session.defaultSession);

  const geometry = clampWindowGeometry(screen.getPrimaryDisplay().workAreaSize);
  const winIcon = getWindowIconImage();
  const win = new BrowserWindow({
    width: geometry.width,
    height: geometry.height,
    minWidth: geometry.minWidth,
    minHeight: geometry.minHeight,
    show: false,
    backgroundColor: '#090b12',
    icon: winIcon,
    title: app.getName(),
    // Per-OS chrome from the platform adapter: macOS keeps its native
    // traffic lights (hiddenInset), KDE gets native decorations
    // (frame: true), Windows and other Linux desktops are frameless
    // with renderer-drawn controls flush right.
    ...getPlatform().windowChrome(),
    // Explicit: frameless resize borders exist only when resizable
    // (and, on Windows, thickFrame stays default-true — see the
    // Electron docs; setting thickFrame:false disables edge resize).
    resizable: true,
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

  // Belt and braces: the `icon` option is honoured inconsistently
  // across platforms/dev launches, so apply it explicitly (and fall
  // back to the app executable's embedded icon if no branding file was
  // found).
  applyWindowIcon(win, winIcon);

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
  // Crash visibility: renderer/child process deaths otherwise vanish
  // silently (blank window, no diagnostics anywhere).
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`);
  });
  win.webContents.on('unresponsive', () => {
    log.warn('renderer unresponsive');
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log.error(`did-fail-load: code=${errorCode} ${errorDescription} url=${validatedURL}`);
  });
  app.on('child-process-gone', (_event, details) => {
    log.error(`child process gone: type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (openExternalSafe(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => {
    applyWindowIcon(win, winIcon);
    win.show();
  });

  const devUrl = rendererUrl();
  if (devUrl) {
    void win.loadURL(devUrl).then(() => {
      if (!win.isDestroyed()) win.webContents.openDevTools({ mode: 'detach' });
    });
  } else {
    void win.loadFile(RENDERER_HTML).then(() => {
      if (process.env.NODE_ENV === 'development' && !win.isDestroyed()) {
        win.webContents.openDevTools({ mode: 'detach' });
      }
    });
  }

  mainWindow = win;
  setDownloadParentWindow(win);

  // Close hides to tray when enabled (or downloads are active) instead
  // of quitting; the tray Quit item sets isQuitting and exits for real.
  win.on('close', (event) => {
    const settings = getSettings();
    const hasActiveDls = listDownloadTasks().some(
      (d) =>
        d.stage !== 'completed' &&
        d.stage !== 'failed' &&
        d.stage !== 'cancelled' &&
        d.stage !== 'paused'
    );
    if (!isQuitting && appTray && (settings.minimizeToTray || hasActiveDls)) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    setDownloadParentWindow(null);
  });

  return win;
}

function registerAllIpcHandlers(): void {
  registerIpcHandlers({
    getMainWindow: () => mainWindow,
    triggerBossKey: triggerBossKeyAction,
  });
}

function beginLifecycle(): void {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  void app.whenReady().then(async () => {
    registerSidecarProtocol();
    // Directory creation is off the critical path (async, unawaited):
    // nothing at window-create time depends on these existing yet.
    void Promise.allSettled(
      [appDirs.configDir, appDirs.dataDir, appDirs.cacheDir, appDirs.logsDir].map((dir) =>
        mkdir(dir, { recursive: true })
      )
    );

    setAuthServiceContext({
      onSessionChanged: () => {
        void clearStoreCache();
      },
    });

    registerAllIpcHandlers();

    // Service change feeds → renderer broadcasts.
    onDownloadsChanged((all) => broadcast(IpcEvent.downloadsUpdated, all));
    onLibraryChanged((games) => broadcast(IpcEvent.libraryUpdated, games));
    onCollectionsChanged((cols) => broadcast(IpcEvent.libraryCollections, cols));
    onRunningGamesChanged((running) => broadcast(IpcEvent.libraryRunning, running));
    onAdBlockStats((stats) => broadcast(IpcEvent.adblockUpdated, stats));
    onAuthStateChanged((state) => broadcast(IpcEvent.authUpdated, state));

    createWindow();
    await setupSystemTray();

    // Hydrate persisted store, encrypted vault, queue, and cache in
    // the background while the UI initializes from in-memory defaults.
    void initStore().then(async () => {
      void refreshAuthState();
      // Adopt games already present in the configured folders
      // (sidecar-identified or discovered) into the library.
      await scanConfiguredFolders().catch(() => undefined);
      return initDownloadManager().then(() => {
        broadcast(IpcEvent.downloadsUpdated, listDownloadTasks());
      });
    });
    void initCredentialsVault();
    void hydrateStoreCache().catch(() => undefined);

    // Boss Key global shortcut (Ctrl+Shift+B): blur covers & hide/minimize.
    try {
      globalShortcut.register('CommandOrControl+Shift+B', () => triggerBossKeyAction());
    } catch {
      // ignore shortcut conflict
    }

    // EasyList/EasyPrivacy engine init stays off the startup path.
    void waitForStoreReady().then(() => initAdBlocker());

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    globalShortcut.unregisterAll();
    disposeParseWorker();
    disposeBrowserApiEngine();
  });

  let cleanedUpOnQuit = false;
  app.on('will-quit', (event) => {
    if (cleanedUpOnQuit) return;
    event.preventDefault();
    cleanedUpOnQuit = true;
    // Bound the flush: background writers (download queue, vault, store)
    // must never be able to hang exit — tray Quit used to need a second
    // attempt when a flush stalled. Whichever settles first wins; the
    // cleanedUpOnQuit bypass above remains as the manual escape hatch.
    const flushed = Promise.allSettled([flushStore(), flushDownloadQueue(), flushCredentialsVault()]);
    const flushDeadline = new Promise((resolve) => setTimeout(resolve, 3000));
    void Promise.race([flushed, flushDeadline]).finally(() => {
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (getPlatform().id !== 'macos' && (!appTray || isQuitting)) app.quit();
  });
}

// Single-instance lock, with dev-restart tolerance: the dev watcher
// kills then respawns this process, and the old instance can still
// hold the lock (and userData cache handles) while tearing down. A
// fresh instance that initializes against that half-dead profile
// produces disk-cache "Access is denied (0x5)" failures. Retry for
// up to ~10s for the lock to free up — still strictly one instance:
// the lifecycle only begins once this process holds the lock.
if (!app.requestSingleInstanceLock()) {
  void (async () => {
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (app.requestSingleInstanceLock()) {
        beginLifecycle();
        return;
      }
    }
    app.quit();
  })();
} else {
  beginLifecycle();
}
