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
    isMaximized: 'win:isMaximized',
    openWebGame: 'win:openWebGame',
    openFolder: 'win:openFolder',
    pickDirectory: 'win:pickDirectory',
    pickExecutable: 'win:pickExecutable',
  },
  store: {
    getHome: 'store:getHome',
    getCatalog: 'store:getCatalog',
    getFeedPage: 'store:getFeedPage',
    getGameDetail: 'store:getGameDetail',
    getTags: 'store:getTags',
    searchQuick: 'store:searchQuick',
    getVersionNotes: 'store:getVersionNotes',
    getGameStats: 'store:getGameStats',
    getGameComments: 'store:getGameComments',
    getDevelopers: 'store:getDevelopers',
    getBlogPosts: 'store:getBlogPosts',
    getAzGames: 'store:getAzGames',
    getLeaderboard: 'store:getLeaderboard',
    getCommunityLists: 'store:getCommunityLists',
    getListGames: 'store:getListGames',
    getDeveloperGames: 'store:getDeveloperGames',
    getBlogPost: 'store:getBlogPost',
    clearCache: 'store:clearCache',
    getCacheStats: 'store:getCacheStats',
  },
  auth: {
    getState: 'auth:getState',
    refresh: 'auth:refresh',
    loginWithCredentials: 'auth:loginWithCredentials',
    logout: 'auth:logout',
    reportBrokenLink: 'auth:reportBrokenLink',
    getGameStates: 'auth:getGameStates',
    toggleFavorite: 'auth:toggleFavorite',
    getProfileCollection: 'auth:getProfileCollection',
    getProfileLists: 'auth:getProfileLists',
    submitGameComment: 'auth:submitGameComment',
    getGameReviews: 'auth:getGameReviews',
    submitGameReview: 'auth:submitGameReview',
    getRequests: 'auth:getRequests',
    getRequestUserState: 'auth:getRequestUserState',
    voteForRequest: 'auth:voteForRequest',
    getNotifications: 'auth:getNotifications',
    markNotificationsRead: 'auth:markNotificationsRead',
  },
  downloads: {
    list: 'downloads:list',
    smartInstall: 'downloads:smartInstall',
    installExtra: 'downloads:installExtra',
    installMirror: 'downloads:installMirror',
    installSplitGroup: 'downloads:installSplitGroup',
    pause: 'downloads:pause',
    resume: 'downloads:resume',
    reorder: 'downloads:reorder',
    cancel: 'downloads:cancel',
    remove: 'downloads:remove',
    clearCompleted: 'downloads:clearCompleted',
    getMirrorHealth: 'downloads:getMirrorHealth',
  },
  library: {
    list: 'library:list',
    getRunning: 'library:getRunning',
    launch: 'library:launch',
    stop: 'library:stop',
    toggleFavorite: 'library:toggleFavorite',
    setExecutable: 'library:setExecutable',
    setCustomSaveDir: 'library:setCustomSaveDir',
    setGameCollections: 'library:setGameCollections',
    listCollections: 'library:listCollections',
    createCollection: 'library:createCollection',
    deleteCollection: 'library:deleteCollection',
    uninstall: 'library:uninstall',
    importLocal: 'library:importLocal',
    updateAll: 'library:updateAll',
    detectSavePaths: 'library:detectSavePaths',
    listSaveBackups: 'library:listSaveBackups',
    backupSaves: 'library:backupSaves',
    restoreSaveBackup: 'library:restoreSaveBackup',
    deleteSaveBackup: 'library:deleteSaveBackup',
    checkRpgMakerRtp: 'library:checkRpgMakerRtp',
    checkUpdates: 'library:checkUpdates',
  },
  system: {
    getHostOS: 'system:getHostOS',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
  },
  privacy: {
    hasPin: 'privacy:hasPin',
    setPin: 'privacy:setPin',
    verifyPin: 'privacy:verifyPin',
    clearPin: 'privacy:clearPin',
    triggerBossKey: 'privacy:triggerBossKey',
  },
  vault: {
    getSummary: 'vault:getSummary',
    setCredential: 'vault:setCredential',
    clearCredential: 'vault:clearCredential',
  },
  adblock: {
    getStats: 'adblock:getStats',
    resetStats: 'adblock:resetStats',
  },
} as const;

/** Mirrors IpcEvent in src/shared/ipc.ts — see header. */
const IpcEvent = {
  downloadsUpdated: 'downloads:updated',
  libraryUpdated: 'library:updated',
  libraryCollections: 'library:collections',
  libraryRunning: 'library:running',
  authUpdated: 'auth:updated',
  adblockUpdated: 'adblock:updated',
  privacyBossKey: 'privacy:bossKey',
  privacyLockRequested: 'privacy:lockRequested',
} as const;

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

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
    isMaximized: () => ipcRenderer.invoke(IpcChannel.window.isMaximized),
    openWebGame: (title, url) => ipcRenderer.invoke(IpcChannel.window.openWebGame, title, url),
    openFolder: (folderPath) => ipcRenderer.invoke(IpcChannel.window.openFolder, folderPath),
    pickDirectory: () => ipcRenderer.invoke(IpcChannel.window.pickDirectory),
    pickExecutable: (defaultDir) => ipcRenderer.invoke(IpcChannel.window.pickExecutable, defaultDir),
  },
  store: {
    getHome: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getHome, forceRefresh),
    getCatalog: (query, forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getCatalog, query, forceRefresh),
    getFeedPage: (req) => ipcRenderer.invoke(IpcChannel.store.getFeedPage, req),
    getGameDetail: (slug, forceRefresh, version) =>
      ipcRenderer.invoke(IpcChannel.store.getGameDetail, slug, forceRefresh, version),
    getTags: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getTags, forceRefresh),
    searchQuick: (query) => ipcRenderer.invoke(IpcChannel.store.searchQuick, query),
    getVersionNotes: (slug, versionId) => ipcRenderer.invoke(IpcChannel.store.getVersionNotes, slug, versionId),
    getGameStats: (slug) => ipcRenderer.invoke(IpcChannel.store.getGameStats, slug),
    getGameComments: (gameId) => ipcRenderer.invoke(IpcChannel.store.getGameComments, gameId),
    getDevelopers: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getDevelopers, forceRefresh),
    getBlogPosts: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getBlogPosts, forceRefresh),
    getAzGames: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getAzGames, forceRefresh),
    getLeaderboard: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getLeaderboard, forceRefresh),
    getCommunityLists: (forceRefresh) => ipcRenderer.invoke(IpcChannel.store.getCommunityLists, forceRefresh),
    getListGames: (listRef) => ipcRenderer.invoke(IpcChannel.store.getListGames, listRef),
    getDeveloperGames: (devRef) => ipcRenderer.invoke(IpcChannel.store.getDeveloperGames, devRef),
    getBlogPost: (postRef) => ipcRenderer.invoke(IpcChannel.store.getBlogPost, postRef),
    clearCache: () => ipcRenderer.invoke(IpcChannel.store.clearCache),
    getCacheStats: () => ipcRenderer.invoke(IpcChannel.store.getCacheStats),
  },
  auth: {
    getState: () => ipcRenderer.invoke(IpcChannel.auth.getState),
    refresh: () => ipcRenderer.invoke(IpcChannel.auth.refresh),
    loginWithCredentials: (usernameOrEmail, password) =>
      ipcRenderer.invoke(IpcChannel.auth.loginWithCredentials, usernameOrEmail, password),
    logout: () => ipcRenderer.invoke(IpcChannel.auth.logout),
    reportBrokenLink: (payload) => ipcRenderer.invoke(IpcChannel.auth.reportBrokenLink, payload),
    getGameStates: (gameIds) => ipcRenderer.invoke(IpcChannel.auth.getGameStates, gameIds),
    toggleFavorite: (gameId) => ipcRenderer.invoke(IpcChannel.auth.toggleFavorite, gameId),
    getProfileCollection: (kind) => ipcRenderer.invoke(IpcChannel.auth.getProfileCollection, kind),
    getProfileLists: () => ipcRenderer.invoke(IpcChannel.auth.getProfileLists),
    submitGameComment: (gameId, body) => ipcRenderer.invoke(IpcChannel.auth.submitGameComment, gameId, body),
    getGameReviews: (gameId) => ipcRenderer.invoke(IpcChannel.auth.getGameReviews, gameId),
    submitGameReview: (gameId, score, review) =>
      ipcRenderer.invoke(IpcChannel.auth.submitGameReview, gameId, score, review),
    getRequests: (status, sort) => ipcRenderer.invoke(IpcChannel.auth.getRequests, status, sort),
    getRequestUserState: (requestIds) => ipcRenderer.invoke(IpcChannel.auth.getRequestUserState, requestIds),
    voteForRequest: (requestId) => ipcRenderer.invoke(IpcChannel.auth.voteForRequest, requestId),
    getNotifications: (limit) => ipcRenderer.invoke(IpcChannel.auth.getNotifications, limit),
    markNotificationsRead: () => ipcRenderer.invoke(IpcChannel.auth.markNotificationsRead),
    onStateChanged: (cb) => subscribe(IpcEvent.authUpdated, cb),
  },
  downloads: {
    list: () => ipcRenderer.invoke(IpcChannel.downloads.list),
    smartInstall: (game, platform, variant) =>
      ipcRenderer.invoke(IpcChannel.downloads.smartInstall, game, platform, variant),
    installExtra: (slug, extra) => ipcRenderer.invoke(IpcChannel.downloads.installExtra, slug, extra),
    installMirror: (game, mirror) => ipcRenderer.invoke(IpcChannel.downloads.installMirror, game, mirror),
    installSplitGroup: (game, mirrors) =>
      ipcRenderer.invoke(IpcChannel.downloads.installSplitGroup, game, mirrors),
    pause: (taskId) => ipcRenderer.invoke(IpcChannel.downloads.pause, taskId),
    resume: (taskId) => ipcRenderer.invoke(IpcChannel.downloads.resume, taskId),
    reorder: (taskId, direction) => ipcRenderer.invoke(IpcChannel.downloads.reorder, taskId, direction),
    cancel: (taskId) => ipcRenderer.invoke(IpcChannel.downloads.cancel, taskId),
    remove: (taskId) => ipcRenderer.invoke(IpcChannel.downloads.remove, taskId),
    clearCompleted: () => ipcRenderer.invoke(IpcChannel.downloads.clearCompleted),
    getMirrorHealth: () => ipcRenderer.invoke(IpcChannel.downloads.getMirrorHealth),
    onUpdated: (cb) => subscribe(IpcEvent.downloadsUpdated, cb),
  },
  library: {
    list: () => ipcRenderer.invoke(IpcChannel.library.list),
    getRunning: () => ipcRenderer.invoke(IpcChannel.library.getRunning),
    launch: (slug) => ipcRenderer.invoke(IpcChannel.library.launch, slug),
    stop: (slug) => ipcRenderer.invoke(IpcChannel.library.stop, slug),
    toggleFavorite: (slug) => ipcRenderer.invoke(IpcChannel.library.toggleFavorite, slug),
    setExecutable: (slug, exePath) => ipcRenderer.invoke(IpcChannel.library.setExecutable, slug, exePath),
    setCustomSaveDir: (slug, saveDir) =>
      ipcRenderer.invoke(IpcChannel.library.setCustomSaveDir, slug, saveDir),
    setGameCollections: (slug, collectionIds) =>
      ipcRenderer.invoke(IpcChannel.library.setGameCollections, slug, collectionIds),
    listCollections: () => ipcRenderer.invoke(IpcChannel.library.listCollections),
    createCollection: (name, color) => ipcRenderer.invoke(IpcChannel.library.createCollection, name, color),
    deleteCollection: (id) => ipcRenderer.invoke(IpcChannel.library.deleteCollection, id),
    uninstall: (slug, deleteFiles) => ipcRenderer.invoke(IpcChannel.library.uninstall, slug, deleteFiles),
    importLocal: (payload) => ipcRenderer.invoke(IpcChannel.library.importLocal, payload),
    updateAll: () => ipcRenderer.invoke(IpcChannel.library.updateAll),
    detectSavePaths: (slug) => ipcRenderer.invoke(IpcChannel.library.detectSavePaths, slug),
    listSaveBackups: (slug) => ipcRenderer.invoke(IpcChannel.library.listSaveBackups, slug),
    backupSaves: (slug, label) => ipcRenderer.invoke(IpcChannel.library.backupSaves, slug, label),
    restoreSaveBackup: (slug, backupId) =>
      ipcRenderer.invoke(IpcChannel.library.restoreSaveBackup, slug, backupId),
    deleteSaveBackup: (slug, backupId) =>
      ipcRenderer.invoke(IpcChannel.library.deleteSaveBackup, slug, backupId),
    checkRpgMakerRtp: (slug) => ipcRenderer.invoke(IpcChannel.library.checkRpgMakerRtp, slug),
    checkUpdates: () => ipcRenderer.invoke(IpcChannel.library.checkUpdates),
    onUpdated: (cb) => subscribe(IpcEvent.libraryUpdated, cb),
    onCollections: (cb) => subscribe(IpcEvent.libraryCollections, cb),
    onRunning: (cb) => subscribe(IpcEvent.libraryRunning, cb),
  },
  system: {
    getHostOS: () => ipcRenderer.invoke(IpcChannel.system.getHostOS),
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannel.settings.get),
    update: (patch) => ipcRenderer.invoke(IpcChannel.settings.update, patch),
  },
  privacy: {
    hasPin: () => ipcRenderer.invoke(IpcChannel.privacy.hasPin),
    setPin: (pin) => ipcRenderer.invoke(IpcChannel.privacy.setPin, pin),
    verifyPin: (pin) => ipcRenderer.invoke(IpcChannel.privacy.verifyPin, pin),
    clearPin: () => ipcRenderer.invoke(IpcChannel.privacy.clearPin),
    triggerBossKey: () => ipcRenderer.invoke(IpcChannel.privacy.triggerBossKey),
    onBossKey: (cb) => subscribe(IpcEvent.privacyBossKey, cb),
    onLockRequested: (cb) => subscribe(IpcEvent.privacyLockRequested, cb),
  },
  vault: {
    getSummary: () => ipcRenderer.invoke(IpcChannel.vault.getSummary),
    setCredential: (key, value) => ipcRenderer.invoke(IpcChannel.vault.setCredential, key, value),
    clearCredential: (key) => ipcRenderer.invoke(IpcChannel.vault.clearCredential, key),
  },
  adblock: {
    getStats: () => ipcRenderer.invoke(IpcChannel.adblock.getStats),
    resetStats: () => ipcRenderer.invoke(IpcChannel.adblock.resetStats),
    onUpdated: (cb) => subscribe(IpcEvent.adblockUpdated, cb),
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);
