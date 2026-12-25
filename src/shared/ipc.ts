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
 * Channel groups mirror the backup app's handler names where the service
 * exists in the rebuild. Deferred sections (mod installer,
 * Android ADB, remote profile collections/comments/reviews/requests)
 * deliberately have NO channels yet — they land with their sections.
 */
import type {
  AppInfo,
  AppUpdateInfo,
  AppSettings,
  AzGameEntry,
  BlogPostItem,
  CacheStats,
  CatalogQuery,
  CatalogResult,
  LzFeedPageRequest,
  LzFeedPageResponse,
  DeveloperItem,
  DownloadTask,
  ExtraLink,
  GameCommentItem,
  GameCommentSubmission,
  GameDetail,
  GameRequestItem,
  GameRequestStatus,
  GameRequestUserState,
  GameRequestVoteResult,
  GameReviewSubmission,
  GameReviewSummary,
  GameSummary,
  GameStatsSummary,
  HomeData,
  HostVaultSummary,
  LeaderboardData,
  LewdZoneAuthState,
  LewdZoneGameUserState,
  LewdZoneNotification,
  LibraryCollection,
  LibraryGame,
  MirrorHealthRecord,
  MirrorLink,
  MirrorPlatform,
  ProfileListItem,
  QuickSearchItem,
  RpgMakerRtpStatus,
  RunningGameState,
  SaveBackupSnapshot,
  TagItem,
} from './types';
import type { HostOS } from './platform';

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

} as const;

/** Server → renderer push channels. */
export const IpcEvent = {
  downloadsUpdated: 'downloads:updated',
  libraryUpdated: 'library:updated',
  libraryCollections: 'library:collections',
  libraryRunning: 'library:running',
  authUpdated: 'auth:updated',
  privacyBossKey: 'privacy:bossKey',
  privacyLockRequested: 'privacy:lockRequested',
} as const;

/** Payload for `library:importLocal`. */
export interface ImportLocalPayload {
  title: string;
  installDir: string;
  executablePath: string;
  engine?: string;
  developer?: string;
  version?: string;
}

type Unsubscribe = () => void;

declare global {
  interface Window {
    /** Set by the preload via contextBridge; undefined outside Electron. */
    desktop?: DesktopBridge;
  }
}

/**
 * The surface `contextBridge` exposes as `window.desktop`.
 *
 * Grouped by feature to match the channel registry. Every method returns a
 * promise because all of it crosses the process boundary; `on*` methods are
 * subscriptions and return an unsubscribe function.
 */
export interface DesktopBridge {
  app: {
    getInfo: () => Promise<AppInfo>;
    openExternal: (url: string) => Promise<boolean>;
    quit: () => Promise<void>;
    checkForUpdate: () => Promise<AppUpdateInfo | null>;
    installUpdate: (onProgress?: (percent: number) => void) => Promise<boolean>;
    notifyUpdate: (version: string) => Promise<void>;
  };

  window: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    openWebGame: (title: string, url: string) => Promise<void>;
    openFolder: (folderPath: string) => Promise<void>;
    pickDirectory: () => Promise<string | null>;
    pickExecutable: (defaultDir?: string) => Promise<string | null>;
  };

  store: {
    getHome: (forceRefresh?: boolean) => Promise<HomeData>;
    getCatalog: (query: CatalogQuery, forceRefresh?: boolean) => Promise<CatalogResult>;
    getFeedPage: (req: LzFeedPageRequest) => Promise<LzFeedPageResponse>;
    getGameDetail: (slug: string, forceRefresh?: boolean, version?: string) => Promise<GameDetail>;
    getTags: (forceRefresh?: boolean) => Promise<TagItem[]>;
    searchQuick: (query: string) => Promise<QuickSearchItem[]>;
    getVersionNotes: (slug: string, versionId: number) => Promise<string>;
    getGameStats: (slug: string) => Promise<GameStatsSummary | null>;
    getGameComments: (gameId: number) => Promise<{ comments: GameCommentItem[]; totalCount: number }>;
    getDevelopers: (forceRefresh?: boolean) => Promise<DeveloperItem[]>;
    getBlogPosts: (forceRefresh?: boolean) => Promise<BlogPostItem[]>;
    getAzGames: (forceRefresh?: boolean) => Promise<AzGameEntry[]>;
    getLeaderboard: (forceRefresh?: boolean) => Promise<LeaderboardData>;
    getCommunityLists: (forceRefresh?: boolean) => Promise<ProfileListItem[]>;
    getListGames: (listRef: string) => Promise<import('./types').GameSummary[]>;
    getDeveloperGames: (devRef: string) => Promise<import('./types').GameSummary[]>;
    getBlogPost: (postRef: string) => Promise<import('./types').BlogPostDetail | null>;
    clearCache: () => Promise<void>;
    getCacheStats: () => Promise<CacheStats>;
  };

  auth: {
    getState: () => Promise<LewdZoneAuthState>;
    refresh: () => Promise<LewdZoneAuthState>;
    loginWithCredentials: (usernameOrEmail: string, password: string) => Promise<LewdZoneAuthState>;
    syncFavorites: () => Promise<{ pushed: number; pulled: number; conflicts: number }>;
    /** Interactive sign-in in a visible window (Google / Discord / password on the site's own login page); resolves when the harvested session authenticates. */
    loginWithWindow: () => Promise<LewdZoneAuthState>;
    logout: () => Promise<LewdZoneAuthState>;
    reportBrokenLink: (payload: {
      versionId: number;
      platform: string;
      reason: string;
      host?: string;
      details?: string;
    }) => Promise<{ ok: boolean; message: string }>;
    getGameStates: (gameIds: number[]) => Promise<LewdZoneGameUserState>;
    toggleFavorite: (gameId: number) => Promise<{ ok: boolean; isFavorited: boolean }>;
    getProfileCollection: (kind: 'favorites' | 'library' | 'history') => Promise<GameSummary[]>;
    getProfileLists: () => Promise<ProfileListItem[]>;
    submitGameComment: (gameId: number, body: string) => Promise<GameCommentSubmission>;
    getGameReviews: (gameId: number) => Promise<GameReviewSummary>;
    submitGameReview: (gameId: number, score: number, review?: string) => Promise<GameReviewSubmission>;
    getRequests: (status: GameRequestStatus, sort?: 'votes' | 'new') => Promise<GameRequestItem[]>;
    getRequestUserState: (requestIds: number[]) => Promise<GameRequestUserState>;
    voteForRequest: (requestId: number) => Promise<GameRequestVoteResult>;
    getNotifications: (
      limit?: number
    ) => Promise<{ notifications: LewdZoneNotification[]; unreadCount: number }>;
    markNotificationsRead: () => Promise<void>;
    onStateChanged: (cb: (state: LewdZoneAuthState) => void) => Unsubscribe;
  };

  downloads: {
    list: () => Promise<DownloadTask[]>;
    smartInstall: (game: GameDetail, platform?: MirrorPlatform, variant?: string) => Promise<DownloadTask>;
    installExtra: (
      slug: string,
      extra: ExtraLink
    ) => Promise<{ ok: boolean; installedPath?: string; message: string }>;
    installMirror: (game: GameDetail, mirror: MirrorLink) => Promise<DownloadTask>;
    installSplitGroup: (game: GameDetail, mirrors: MirrorLink[]) => Promise<DownloadTask>;
    pause: (taskId: string) => Promise<void>;
    resume: (taskId: string) => Promise<void>;
    reorder: (taskId: string, direction: 'up' | 'down') => Promise<void>;
    cancel: (taskId: string) => Promise<void>;
    remove: (taskId: string) => Promise<void>;
    clearCompleted: () => Promise<void>;
    getMirrorHealth: () => Promise<Record<string, MirrorHealthRecord>>;
    onUpdated: (cb: (tasks: DownloadTask[]) => void) => Unsubscribe;
  };

  library: {
    list: () => Promise<LibraryGame[]>;
    getRunning: () => Promise<RunningGameState[]>;
    launch: (slug: string) => Promise<{ ok: boolean; error?: string }>;
    stop: (slug: string) => Promise<void>;
    toggleFavorite: (slug: string) => Promise<LibraryGame | null>;
    setExecutable: (slug: string, exePath: string) => Promise<LibraryGame | null>;
    setCustomSaveDir: (slug: string, saveDir: string) => Promise<LibraryGame | null>;
    setGameCollections: (slug: string, collectionIds: string[]) => Promise<LibraryGame | null>;
    listCollections: () => Promise<LibraryCollection[]>;
    createCollection: (name: string, color?: string) => Promise<LibraryCollection>;
    deleteCollection: (id: string) => Promise<void>;
    uninstall: (slug: string, deleteFiles: boolean) => Promise<void>;
    addToLibrary: (
      payload: {
        slug: string;
        title: string;
        developer: string;
        engine: string;
        coverUrl: string;
        version: string;
        tags: string[];
        platform?: string;
      },
      collectionIds?: string[]
    ) => Promise<LibraryGame>;
    removeFromLibrary: (slug: string) => Promise<void>;
    addAllToSteam: () => Promise<{ ok: boolean; message: string; added: number; skipped: number }>;
    importLocal: (payload: ImportLocalPayload) => Promise<LibraryGame>;
    updateAll: () => Promise<{
      checked: number;
      updatesFound: number;
      convertibleFound: number;
      queued: number;
      skipped: number;
    }>;
    detectSavePaths: (slug: string) => Promise<string[]>;
    listSaveBackups: (slug: string) => Promise<SaveBackupSnapshot[]>;
    backupSaves: (
      slug: string,
      label?: string
    ) => Promise<{ ok: boolean; snapshot?: SaveBackupSnapshot; error?: string }>;
    restoreSaveBackup: (slug: string, backupId: string) => Promise<{ ok: boolean; error?: string }>;
    deleteSaveBackup: (slug: string, backupId: string) => Promise<void>;
    checkRpgMakerRtp: (slug: string) => Promise<RpgMakerRtpStatus>;
    checkUpdates: () => Promise<{ checked: number; updatesFound: number; convertibleFound: number }>;
    onUpdated: (cb: (games: LibraryGame[]) => void) => Unsubscribe;
    onCollections: (cb: (collections: LibraryCollection[]) => void) => Unsubscribe;
    onRunning: (cb: (running: RunningGameState[]) => void) => Unsubscribe;
  };

  system: {
    getHostOS: () => Promise<HostOS>;
    openHiddenAppsMenu?: (packageName?: string) => Promise<{
      opened: boolean;
      target: string;
      launcherName?: string;
      launcherPackage?: string;
      hint?: string;
    }>;
    getActiveLauncher?: () => Promise<{
      packageName: string;
      name: string;
      known: boolean;
      hint: string;
    }>;
  };

  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  };

  privacy: {
    hasPin: () => Promise<boolean>;
    setPin: (pin: string) => Promise<boolean>;
    verifyPin: (pin: string) => Promise<boolean>;
    clearPin: () => Promise<void>;
    triggerBossKey: () => Promise<void>;
    onBossKey: (cb: (active: boolean) => void) => Unsubscribe;
    onLockRequested: (cb: (requested: boolean) => void) => Unsubscribe;
  };

  vault: {
    getSummary: () => Promise<HostVaultSummary>;
    setCredential: (key: string, value: string) => Promise<HostVaultSummary>;
    clearCredential: (key: string) => Promise<HostVaultSummary>;
  };

}
