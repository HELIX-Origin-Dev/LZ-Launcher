/**
 * IPC handler registration: every `window.desktop.*` bridge method
 * lands here. Channel names come from the `IpcChannel` registry in
 * `src/shared/ipc.ts`; handler bodies are thin adapters over the
 * Phase 2 services.
 *
 * Deferred sections have no handlers yet (Android ADB, remote
 * profile collections) — their channels do not exist in the registry
 * either.
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fsp from 'node:fs/promises';
import type {
  AppInfo,
  AppSettings,
  CatalogQuery,
  ExtraLink,
  GameDetail,
  GameRequestStatus,
  LibraryGame,
  LzFeedPageRequest,
  MirrorLink,
  MirrorPlatform,
} from '../../shared/types';
import { IpcChannel, type ImportLocalPayload } from '../../shared/ipc';
import { slugifyTitle } from '../../shared/format';
import { detectHostOS, getExecutablePickerFilters, hostOSToMirrorPlatform } from '../../shared/platform';
import { getPlatform } from '../platform';
import {
  clearStoreCache,
  getAzGames,
  getBlogPosts,
  getCatalog,
  getCommunityLists,
  getDevelopers,
  getDynamicCatalogTags,
  getGameComments,
  getGameDetail,
  getGameStats,
  getHomeData,
  getLeaderboard,
  getListGames,
  getDeveloperGames,
  getBlogPost,
  getStoreCacheStats,
  getVersionNotes,
  hydrateStoreCache,
  searchQuick,
} from './lewdzoneClient';
import { clearFeedPools, getFeedPage } from './lewdzoneFeedEngine';
import {
  getAuthState,
  loginWithCredentials,
  logoutLewdZone,
  refreshAuthState,
  submitBrokenLinkReport,
  fetchGameRequests,
  fetchGameReviews,
  fetchNotifications,
  fetchProfileCollection,
  fetchProfileLists,
  fetchRemoteGameStates,
  fetchRequestUserState,
  markNotificationsRead,
  submitGameComment,
  submitGameReview,
  toggleRemoteFavorite,
  voteForGameRequest,
  type BrokenLinkReportPayload,
} from './authService';
import {
  cancelDownloadTask,
  clearFinishedDownloadTasks,
  forgetDownloadsForSlug,
  initDownloadManager,
  listDownloadTasks,
  pauseDownloadTask,
  pumpDownloadQueue,
  removeDownloadTask,
  reorderDownloadTask,
  resumeDownloadTask,
  startMirrorInstall,
  startSmartInstall,
  startSplitGroupInstall,
} from './downloadManager';
import { getAllMirrorHealth } from './mirrorHealth';
import {
  backupGameSaves,
  deleteSaveBackup,
  detectGameSavePaths,
  listSaveBackups,
  restoreSaveBackup,
} from './saveManager';
import { checkRpgMakerRtp, installGameExtra } from './modInstaller';
import {
  createCollection,
  deleteCollection,
  getCollections,
  getLibraryGame,
  getLibraryGames,
  getSettings,
  hasPrivacyPin,
  patchLibraryGame,
  removeLibraryGame,
  setPrivacyPin,
  clearPrivacyPin,
  updateSettings,
  upsertLibraryGame,
  verifyPrivacyPin,
  waitForStoreReady,
} from './store';
import {
  getRunningGames,
  launchLibraryGame,
  openAdBlockedWebGame,
  stopRunningGame,
} from './gameLauncher';
import { computeDirectorySize } from './extractor';
import { scanConfiguredFolders } from './libraryScan';
import {
  clearVaultCredential,
  getHostVaultSummary,
  setVaultCredential,
  type VaultCredentialKey,
} from './credentialsVault';
import { getAdBlockStats, resetAdBlockStats, setAdBlockEnabled } from './adblocker';
import { isSafeExternalHttpUrl } from './security';

export interface IpcHandlerDeps {
  getMainWindow: () => BrowserWindow | null;
  triggerBossKey: () => void;
}

const VAULT_KEYS: VaultCredentialKey[] = [
  'pixeldrainApiKey',
  'gofileToken',
  'fileknotCookie',
  'transfazeCookie',
];

function asVaultKey(value: unknown): VaultCredentialKey {
  if (typeof value === 'string' && (VAULT_KEYS as string[]).includes(value)) {
    return value as VaultCredentialKey;
  }
  throw new Error('Unknown vault credential key.');
}

export function registerIpcHandlers(deps: IpcHandlerDeps): void {
  const currentWindow = (event: Electron.IpcMainInvokeEvent): BrowserWindow | null =>
    BrowserWindow.fromWebContents(event.sender) ?? deps.getMainWindow();

  // --- App & window chrome ---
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
    if (typeof url !== 'string' || !isSafeExternalHttpUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });
  ipcMain.handle(IpcChannel.app.quit, () => {
    app.quit();
  });
  ipcMain.handle(IpcChannel.window.minimize, (event) => {
    currentWindow(event)?.minimize();
  });
  // Manual pre-maximize bounds: Electron's restored bounds for
  // frameless windows are unreliable (41.5+ frame-inset bugs,
  // electron#51876/#51562) — unmaximize() can "restore" to the
  // maximized rect, making the toggle look dead. Save and
  // reapply bounds ourselves; fall back to native unmaximize
  // when the maximize didn't come through this button.
  let savedBounds: { x: number; y: number; width: number; height: number } | null = null;
  ipcMain.handle(IpcChannel.window.maximize, (event) => {
    const win = currentWindow(event);
    if (!win) return;
    if (win.isMaximized()) {
      win.unmaximize();
      if (savedBounds) win.setBounds(savedBounds);
      savedBounds = null;
    } else {
      savedBounds = win.getBounds();
      win.maximize();
    }
  });
  ipcMain.handle(IpcChannel.window.close, (event) => {
    currentWindow(event)?.close();
  });

  ipcMain.handle(IpcChannel.window.isMaximized, (event) => currentWindow(event)?.isMaximized() ?? false);
  ipcMain.handle(IpcChannel.window.openWebGame, (_e, title: string, url: string) => {
    if (isSafeExternalHttpUrl(url)) openAdBlockedWebGame(title, url);
  });
  ipcMain.handle(IpcChannel.window.openFolder, async (_e, folderPath: string) => {
    if (!folderPath) return;
    try {
      if ((await fsp.stat(folderPath)).isDirectory()) {
        await shell.openPath(folderPath);
      }
    } catch {
      // ignore invalid or non-directory paths
    }
  });
  ipcMain.handle(IpcChannel.window.pickDirectory, async (event) => {
    const win = currentWindow(event);
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
  });
  ipcMain.handle(IpcChannel.window.pickExecutable, async (event, defaultDir?: string) => {
    const win = currentWindow(event);
    if (!win) return null;
    const hostOS = detectHostOS(process.platform);
    const props: Array<'openFile' | 'openDirectory'> =
      hostOS === 'darwin' ? ['openFile', 'openDirectory'] : ['openFile'];
    let resolvedDefault: string | undefined;
    if (defaultDir) {
      try {
        await fsp.access(defaultDir);
        resolvedDefault = defaultDir;
      } catch {
        resolvedDefault = undefined;
      }
    }
    const res = await dialog.showOpenDialog(win, {
      defaultPath: resolvedDefault,
      properties: props,
      filters: getExecutablePickerFilters(hostOS),
    });
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
  });

  // --- Storefront ---
  ipcMain.handle(IpcChannel.store.getHome, (_e, forceRefresh?: boolean) => getHomeData(Boolean(forceRefresh)));
  ipcMain.handle(IpcChannel.store.getCatalog, (_e, query: CatalogQuery, forceRefresh?: boolean) =>
    getCatalog(query || ({} as CatalogQuery), Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getFeedPage, (_e, req: LzFeedPageRequest) =>
    getFeedPage(req || { query: {}, page: 1, pageSize: 32 })
  );
  ipcMain.handle(IpcChannel.store.getGameDetail, (_e, slug: string, forceRefresh?: boolean, version?: string) =>
    getGameDetail(slug, Boolean(forceRefresh), version)
  );
  ipcMain.handle(IpcChannel.store.getTags, (_e, forceRefresh?: boolean) =>
    getDynamicCatalogTags(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.searchQuick, (_e, q: string) => searchQuick(q || ''));
  ipcMain.handle(IpcChannel.store.getVersionNotes, (_e, slug: string, versionId: number) =>
    getVersionNotes(slug, versionId)
  );
  ipcMain.handle(IpcChannel.store.getGameStats, (_e, slug: string) => getGameStats(slug));
  ipcMain.handle(IpcChannel.store.getGameComments, (_e, gameId: number) => getGameComments(gameId));
  ipcMain.handle(IpcChannel.store.getDevelopers, (_e, forceRefresh?: boolean) =>
    getDevelopers(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getBlogPosts, (_e, forceRefresh?: boolean) =>
    getBlogPosts(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getAzGames, (_e, forceRefresh?: boolean) =>
    getAzGames(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getLeaderboard, (_e, forceRefresh?: boolean) =>
    getLeaderboard(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getCommunityLists, (_e, forceRefresh?: boolean) =>
    getCommunityLists(Boolean(forceRefresh))
  );
  ipcMain.handle(IpcChannel.store.getListGames, (_e, listRef?: string) => getListGames(String(listRef || '')));
  ipcMain.handle(IpcChannel.store.getDeveloperGames, (_e, devRef?: string) =>
    getDeveloperGames(String(devRef || ''))
  );
  ipcMain.handle(IpcChannel.store.getBlogPost, (_e, postRef?: string) => getBlogPost(String(postRef || '')));
  ipcMain.handle(IpcChannel.store.clearCache, () => {
    clearFeedPools();
    return clearStoreCache();
  });
  ipcMain.handle(IpcChannel.store.getCacheStats, async () => {
    await hydrateStoreCache().catch(() => undefined);
    return getStoreCacheStats();
  });

  // --- Archive extractor status (installed tools + bundled 7-Zip) ---

  // --- LewdZone auth (password sign-in only) ---
  ipcMain.handle(IpcChannel.auth.getState, () => getAuthState());
  ipcMain.handle(IpcChannel.auth.refresh, () => refreshAuthState());
  ipcMain.handle(IpcChannel.auth.loginWithCredentials, (_e, usernameOrEmail: string, password: string) =>
    loginWithCredentials(usernameOrEmail, password)
  );
  ipcMain.handle(IpcChannel.auth.logout, () => logoutLewdZone());
  ipcMain.handle(IpcChannel.auth.reportBrokenLink, (_e, payload: BrokenLinkReportPayload) =>
    submitBrokenLinkReport(payload)
  );
  ipcMain.handle(IpcChannel.auth.getGameStates, (_e, gameIds: number[]) => fetchRemoteGameStates(gameIds || []));
  ipcMain.handle(IpcChannel.auth.toggleFavorite, (_e, gameId: number) => toggleRemoteFavorite(gameId));
  ipcMain.handle(IpcChannel.auth.getProfileCollection, (_e, kind: 'favorites' | 'library' | 'history') =>
    fetchProfileCollection(kind)
  );
  ipcMain.handle(IpcChannel.auth.getProfileLists, () => fetchProfileLists());
  ipcMain.handle(IpcChannel.auth.submitGameComment, (_e, gameId: number, body: string) =>
    submitGameComment(gameId, body)
  );
  ipcMain.handle(IpcChannel.auth.getGameReviews, (_e, gameId: number) => fetchGameReviews(gameId));
  ipcMain.handle(IpcChannel.auth.submitGameReview, (_e, gameId: number, score: number, review?: string) =>
    submitGameReview(gameId, score, review)
  );
  ipcMain.handle(IpcChannel.auth.getRequests, (_e, status: GameRequestStatus, sort?: 'votes' | 'new') =>
    fetchGameRequests(status, sort)
  );
  ipcMain.handle(IpcChannel.auth.getRequestUserState, (_e, requestIds: number[]) =>
    fetchRequestUserState(requestIds || [])
  );
  ipcMain.handle(IpcChannel.auth.voteForRequest, (_e, requestId: number) => voteForGameRequest(requestId));
  ipcMain.handle(IpcChannel.auth.getNotifications, (_e, limit?: number) => fetchNotifications(limit));
  ipcMain.handle(IpcChannel.auth.markNotificationsRead, () => markNotificationsRead());

  // --- Downloads ---
  ipcMain.handle(IpcChannel.downloads.list, async () => {
    await waitForStoreReady();
    await initDownloadManager();
    return listDownloadTasks();
  });
  ipcMain.handle(
    IpcChannel.downloads.smartInstall,
    (_e, game: GameDetail, platform?: MirrorPlatform, variant?: string) =>
      startSmartInstall(game, platform || hostOSToMirrorPlatform(detectHostOS(process.platform)), variant)
  );
  ipcMain.handle(IpcChannel.downloads.installMirror, (_e, game: GameDetail, mirror: MirrorLink) =>
    startMirrorInstall(game, mirror)
  );
  ipcMain.handle(IpcChannel.downloads.installSplitGroup, (_e, game: GameDetail, mirrors: MirrorLink[]) =>
    startSplitGroupInstall(game, mirrors)
  );
  ipcMain.handle(IpcChannel.downloads.pause, (_e, taskId: string) => pauseDownloadTask(taskId));
  ipcMain.handle(IpcChannel.downloads.resume, (_e, taskId: string) => resumeDownloadTask(taskId));
  ipcMain.handle(IpcChannel.downloads.reorder, (_e, taskId: string, direction: 'up' | 'down') =>
    reorderDownloadTask(taskId, direction)
  );
  ipcMain.handle(IpcChannel.downloads.cancel, (_e, taskId: string) => cancelDownloadTask(taskId));
  ipcMain.handle(IpcChannel.downloads.remove, (_e, taskId: string) => removeDownloadTask(taskId));
  ipcMain.handle(IpcChannel.downloads.clearCompleted, () => clearFinishedDownloadTasks());
  ipcMain.handle(IpcChannel.downloads.getMirrorHealth, () => getAllMirrorHealth());

  // --- Library & launcher ---
  ipcMain.handle(IpcChannel.library.list, async () => {
    await waitForStoreReady();
    return getLibraryGames();
  });
  ipcMain.handle(IpcChannel.library.getRunning, () => getRunningGames());
  ipcMain.handle(IpcChannel.library.launch, async (_e, slug: string) => {
    await waitForStoreReady();
    return launchLibraryGame(slug);
  });
  ipcMain.handle(IpcChannel.library.stop, (_e, slug: string) => stopRunningGame(slug));
  ipcMain.handle(IpcChannel.library.toggleFavorite, async (_e, slug: string) => {
    await waitForStoreReady();
    const existing = getLibraryGame(slug);
    if (!existing) return null;
    return patchLibraryGame(slug, { favorite: !existing.favorite });
  });
  ipcMain.handle(IpcChannel.library.setExecutable, (_e, slug: string, exePath: string) => {
    const lower = exePath.toLowerCase();
    const type = /\.html?$/.test(lower)
      ? 'html'
      : lower.endsWith('.apk')
        ? 'apk'
        : lower.endsWith('.dmg')
          ? 'dmg'
          : 'native';
    return patchLibraryGame(slug, { executablePath: exePath, executableType: type });
  });
  ipcMain.handle(IpcChannel.library.setCustomSaveDir, (_e, slug: string, saveDir: string) =>
    patchLibraryGame(slug, { customSaveDir: saveDir || undefined })
  );
  ipcMain.handle(IpcChannel.library.setGameCollections, (_e, slug: string, collectionIds: string[]) =>
    patchLibraryGame(slug, { collections: collectionIds })
  );
  ipcMain.handle(IpcChannel.library.listCollections, async () => {
    await waitForStoreReady();
    return getCollections();
  });
  ipcMain.handle(IpcChannel.library.createCollection, async (_e, name: string, color?: string) => {
    await waitForStoreReady();
    return createCollection(name, color);
  });
  ipcMain.handle(IpcChannel.library.deleteCollection, async (_e, id: string) => {
    await waitForStoreReady();
    return deleteCollection(id);
  });
  ipcMain.handle(IpcChannel.library.uninstall, async (_e, slug: string, deleteFiles: boolean) => {
    await waitForStoreReady();
    const existing = getLibraryGame(slug);
    stopRunningGame(slug);
    if (deleteFiles && existing?.installDir) {
      // Removing the install folder takes its lz-metadata.json sidecar
      // with it; also drop any queued downloads + download sidecar.
      await fsp.rm(existing.installDir, { recursive: true, force: true });
      forgetDownloadsForSlug(slug);
    }
    removeLibraryGame(slug);
  });
  ipcMain.handle(IpcChannel.library.importLocal, async (_e, payload: ImportLocalPayload) => {
    await waitForStoreReady();
    const slug = slugifyTitle(payload.title);
    let diskSizeBytes: number;
    try {
      await fsp.access(payload.installDir);
      diskSizeBytes = await computeDirectorySize(payload.installDir);
    } catch {
      diskSizeBytes = 0;
    }
    return upsertLibraryGame({
      slug,
      title: payload.title,
      developer: payload.developer || 'Local Import',
      engine: payload.engine || 'Other',
      coverUrl: '',
      installedVersion: payload.version || 'Local',
      managedByLauncher: false,
      installDir: payload.installDir,
      executablePath: payload.executablePath,
      executableType: /\.html?$/.test(payload.executablePath) ? 'html' : 'native',
      diskSizeBytes,
      installedAt: Date.now(),
      playtimeSeconds: 0,
      favorite: false,
      tags: ['Imported'],
    });
  });
  // Internal update check (no standalone IPC/UI anymore — Update All
  // runs it first, then queues). Flags managed games with newer site
  // versions and counts site-matched local copies as convertible.
  const runUpdateCheck = async (): Promise<{
    checked: number;
    updatesFound: number;
    convertibleFound: number;
  }> => {
    const games = getLibraryGames();
    let checked = 0;
    let updatesFound = 0;
    let convertibleFound = 0;
    for (const g of games) {
      if (!g.postId && g.developer === 'Local Import') continue;
      // Entries adopted/imported before the managed flag existed have it
      // undefined; their 'Local' version marks them as local copies.
      const local =
        g.managedByLauncher === false ||
        (g.managedByLauncher === undefined && g.installedVersion === 'Local');
      // Local/scan-discovered copies join update management by
      // downloading the latest version over them. They are checked too
      // (when the scan matched them to a site post): a newer site
      // version flags the card, and the download-over action on the
      // card converts the copy (finalizeInstall flips the flag).
      if (local && !g.postId) continue;
      try {
        const fresh = await getGameDetail(g.slug, true);
        checked++;
        const latest = (fresh.version || '').trim();
        const installed = (g.installedVersion || '').trim();
        const hasUpdate = Boolean(latest && installed && latest.toLowerCase() !== installed.toLowerCase());
        if (hasUpdate) {
          if (local) convertibleFound++;
          else updatesFound++;
        }
        patchLibraryGame(g.slug, {
          latestKnownVersion: latest || g.latestKnownVersion,
          hasUpdate,
        });
      } catch {
        // skip unreachable titles
      }
    }
    return { checked, updatesFound, convertibleFound };
  };

  // Bulk update/reinstall (the single update entry point): refresh
  // versions first, then enqueue a latest-version smart install over
  // every flagged managed game plus every site-matched local copy
  // (convertible — conversion is the point even when the version
  // already matches). finalizeInstall installs into the existing
  // folder, preserves saves, and flips local copies to
  // launcher-managed. Games already queued/active are skipped.
  ipcMain.handle(IpcChannel.library.updateAll, async () => {
    await waitForStoreReady();
    const check = await runUpdateCheck();
    const busy = new Set(
      listDownloadTasks()
        .filter((t) => !['completed', 'failed', 'cancelled'].includes(t.stage))
        .map((t) => t.gameSlug)
    );
    const isLocalCopy = (g: LibraryGame) =>
      g.managedByLauncher === false ||
      (g.managedByLauncher === undefined && g.installedVersion === 'Local');
    let queued = 0;
    let skipped = 0;
    for (const g of getLibraryGames()) {
      const convertible = isLocalCopy(g) && Boolean(g.postId);
      if (!g.hasUpdate && !convertible) continue;
      if (busy.has(g.slug)) {
        skipped++;
        continue;
      }
      try {
        const detail = await getGameDetail(g.slug);
        const platform =
          g.platform || hostOSToMirrorPlatform(detectHostOS(process.platform));
        startSmartInstall(detail, platform);
        queued++;
      } catch {
        skipped++;
      }
    }
    return { ...check, queued, skipped };
  });

  ipcMain.handle(IpcChannel.library.detectSavePaths, async (_e, slug: string) => {
    await waitForStoreReady();
    const g = getLibraryGame(slug);
    return g ? detectGameSavePaths(g) : [];
  });
  ipcMain.handle(IpcChannel.library.listSaveBackups, async (_e, slug: string) => {
    await waitForStoreReady();
    return listSaveBackups(slug);
  });
  ipcMain.handle(IpcChannel.library.backupSaves, async (_e, slug: string, label?: string) => {
    await waitForStoreReady();
    return backupGameSaves(slug, label);
  });
  ipcMain.handle(IpcChannel.library.restoreSaveBackup, async (_e, slug: string, backupId: string) => {
    await waitForStoreReady();
    return restoreSaveBackup(slug, backupId);
  });
  ipcMain.handle(IpcChannel.library.deleteSaveBackup, async (_e, slug: string, backupId: string) => {
    await waitForStoreReady();
    return deleteSaveBackup(slug, backupId);
  });
  ipcMain.handle(IpcChannel.library.checkRpgMakerRtp, async (_e, slug: string) => {
    await waitForStoreReady();
    return checkRpgMakerRtp(slug);
  });
  // Check-only variant of the Update All pre-pass (Update Center re-check).
  ipcMain.handle(IpcChannel.library.checkUpdates, async () => {
    await waitForStoreReady();
    return runUpdateCheck();
  });
  ipcMain.handle(IpcChannel.downloads.installExtra, (_e, slug: string, extra: ExtraLink) =>
    installGameExtra(slug, extra, deps.getMainWindow())
  );

  // --- System, settings, privacy, vault, AdShield ---
  ipcMain.handle(IpcChannel.system.getHostOS, () => detectHostOS(process.platform));

  ipcMain.handle(IpcChannel.settings.get, async () => {
    await waitForStoreReady();
    return getSettings();
  });
  ipcMain.handle(IpcChannel.settings.update, async (_e, patch: Partial<AppSettings>) => {
    await waitForStoreReady();
    const updated = updateSettings(patch);
    if (typeof patch.adBlockEnabled === 'boolean') {
      setAdBlockEnabled(patch.adBlockEnabled);
    }
    if (typeof patch.maxConcurrentDownloads === 'number') {
      pumpDownloadQueue();
    }
    if (patch.libraryDir || patch.downloadsDir) {
      void scanConfiguredFolders().catch(() => undefined);
    }
    return updated;
  });

  ipcMain.handle(IpcChannel.privacy.hasPin, async () => {
    await waitForStoreReady();
    return hasPrivacyPin();
  });
  ipcMain.handle(IpcChannel.privacy.setPin, async (_e, pin: string) => {
    await waitForStoreReady();
    return setPrivacyPin(pin);
  });
  ipcMain.handle(IpcChannel.privacy.verifyPin, async (_e, pin: string) => {
    await waitForStoreReady();
    return verifyPrivacyPin(pin);
  });
  ipcMain.handle(IpcChannel.privacy.clearPin, async () => {
    await waitForStoreReady();
    return clearPrivacyPin();
  });
  ipcMain.handle(IpcChannel.privacy.triggerBossKey, () => deps.triggerBossKey());

  ipcMain.handle(IpcChannel.vault.getSummary, () => getHostVaultSummary());
  ipcMain.handle(IpcChannel.vault.setCredential, (_e, key: unknown, value: string) =>
    setVaultCredential(asVaultKey(key), value)
  );
  ipcMain.handle(IpcChannel.vault.clearCredential, (_e, key: unknown) =>
    clearVaultCredential(asVaultKey(key))
  );

  ipcMain.handle(IpcChannel.adblock.getStats, () => getAdBlockStats());
  ipcMain.handle(IpcChannel.adblock.resetStats, () => resetAdBlockStats());
}
