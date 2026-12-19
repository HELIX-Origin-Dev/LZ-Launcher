export type PlatformFilter = 'All' | 'PC' | 'Mac' | 'Linux' | 'Android';
export type EngineFilter =
  | 'All'
  | 'RenPy'
  | 'RPG Maker'
  | 'Unity'
  | 'Unreal Engine'
  | 'HTML'
  | 'Flash'
  | 'Wolf RPG'
  | 'Godot'
  | 'Other';
export type StateFilter = 'All' | 'Finished' | 'Ongoing' | 'Abandoned' | 'Onhold' | 'Demo';
export type SortOption =
  | 'Last Update'
  | 'Popularity'
  | 'New to Old'
  | 'Old to New'
  | 'Rating'
  | 'Trending';

export type MirrorPlatform = 'windows' | 'mac' | 'linux' | 'android' | 'cg' | 'web' | 'other';
export type ResolverTier = 'native' | 'interactive' | 'dead';

export interface TagItem {
  slug: string;
  label: string;
}

export interface GameSummary {
  postId?: number;
  slug: string;
  url: string;
  title: string;
  version: string;
  developer: string;
  excerpt: string;
  coverUrl: string;
  previewImages: string[];
  imageCount: number;
  state: string;
  engine: string;
  platforms: string[];
  tags: TagItem[];
  rating?: number;
  ratingVotes?: number;
  updatedAt?: string;
  releasedAt?: string;
  views?: string;
}

export interface CatalogQuery {
  page?: number;
  q?: string;
  platform?: PlatformFilter;
  engine?: EngineFilter;
  state?: StateFilter;
  sort?: SortOption;
  tags?: string[];
  excludeTags?: string[];
}

export interface CatalogResult {
  page: number;
  totalPages: number;
  title: string;
  games: GameSummary[];
}

export interface LzFeedPageRequest {
  query: CatalogQuery;
  /** 1-based UI page number. */
  page: number;
  /** Exact UI slot count (32 = 4 rows × 8 cols on desktop, 10 on mobile). */
  pageSize: number;
  /** True only on explicit user Refresh to drop the local pool for this scope. */
  forceRefresh?: boolean;
}

export interface LzFeedPageResponse {
  games: GameSummary[];
  page: number;
  pageSize: number;
  totalPages: number;
  hasNext: boolean;
  title: string;
  /** Number of upstream catalog pages fetched to satisfy this request (0 on pool hit). */
  fetchedUpstreamPages: number;
}

export interface HomeData {
  featured: GameSummary[];
  popular: GameSummary[];
  recentlyUpdated: GameSummary[];
  newGames: GameSummary[];
  trending?: GameSummary[];
  topRated?: GameSummary[];
  completed?: GameSummary[];
  discordUrl?: string;
}

export interface MirrorLink {
  id: string;
  source: 'official' | 'community' | 'direct';
  host: string;
  hostLabel: string;
  tier: ResolverTier;
  platform: MirrorPlatform;
  label: string;
  variant: string;
  splitGroup?: string;
  splitPart?: number;
  token?: string;
  directUrl?: string;
  release?: string;
  gamePostId?: number;
}

export interface ExtraLink {
  label: string;
  host: string;
  url: string;
  category: 'walkthrough' | 'guide' | 'save' | 'mod' | 'web' | 'other';
}

export interface GameVersionEntry {
  id?: number;
  label: string;
  date: string;
  href: string;
  latest?: boolean;
}

export interface GameDetail {
  postId: number;
  slug: string;
  url: string;
  title: string;
  rawHeading: string;
  coverUrl: string;
  screenshots: string[];
  developer: string;
  developerUrl?: string;
  releaseDate: string;
  gameSize: string;
  expectedSizeBytes?: number;
  censorship: string;
  engine: string;
  version: string;
  state: string;
  views: string;
  rating: {
    average: number;
    votes: number;
  };
  tags: TagItem[];
  synopsis: string;
  installNotes?: string;
  systemRequirements?: string;
  changelogHtml?: string;
  mirrors: MirrorLink[];
  lockedMirrorsCount?: number;
  lockedMirrorsSummary?: string;
  versions?: GameVersionEntry[];
  extras: ExtraLink[];
  webPlayUrls: { label: string; url: string }[];
  relatedGames: GameSummary[];
  reportBrokenUrl?: string;
  requestUpdateUrl?: string;
}

export type DownloadStage =
  | 'queued'
  | 'resolving_transfer'
  | 'waiting_transfer'
  | 'resolving_host'
  | 'awaiting_user_verification'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'extracting'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadTask {
  id: string;
  gameSlug: string;
  gameTitle: string;
  gameVersion: string;
  gameCover: string;
  gameEngine: string;
  gameDeveloper: string;
  platform: MirrorPlatform;
  variant: string;
  host: string;
  stage: DownloadStage;
  stageMessage: string;
  progress: number; // 0..100
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds?: number;
  fileName?: string;
  archivePath?: string;
  installDir?: string;
  checksumVerified?: 'sha256' | 'md5' | 'none';
  canResume?: boolean;
  error?: string;
  attemptsLog: string[];
  startedAt: number;
  finishedAt?: number;
  partIndex?: number;
  partTotal?: number;
}

export interface CacheStats {
  entries: number;
  bytes: number;
}

export type ExtractorTier = 'bundled' | 'os';

/** Sidecar identity file written into every install folder (see libraryScan). */
export interface LzGameMetadata {
  app: 'lz-launcher';
  kind: 'game-install';
  slug: string;
  title: string;
  developer: string;
  engine: string;
  version: string;
  platform: string;
  postId?: number;
  coverUrl?: string;
  tags: string[];
  executablePath: string;
  executableType: LibraryGame['executableType'];
  source: 'smart' | 'mirror' | 'split' | 'scan';
  installedAt: number;
  // Full catalog metadata captured at install/enrichment time, so the
  // folder re-identifies completely offline and detail-adjacent UI
  // never needs a re-fetch for identity data. All optional: scan-born
  // sidecars may only have what discovery could prove.
  url?: string;
  state?: string;
  censorship?: string;
  synopsis?: string;
  screenshots?: string[];
  ratingAverage?: number;
  ratingVotes?: number;
  releaseDate?: string;
  views?: string;
  expectedSizeBytes?: number;
  developerUrl?: string;
}

export interface SaveBackupSnapshot {
  id: string;
  slug: string;
  label: string;
  gameVersion: string;
  createdAt: number;
  sourcePath: string;
  backupDir: string;
  fileCount: number;
  totalBytes: number;
}

export interface LibraryCollection {
  id: string;
  name: string;
  color: string;
  createdAt: number;
}

export interface LibraryGame {
  slug: string;
  postId?: number;
  title: string;
  developer: string;
  engine: string;
  coverUrl: string;
  installedVersion: string;
  latestKnownVersion?: string;
  hasUpdate?: boolean;
  /**
   * True when the launcher itself installed/updated this copy (update
   * checks apply). False for copies discovered by folder scan or
   * imported manually — those can be converted by downloading the
   * latest version over them.
   */
  managedByLauncher?: boolean;
  installDir: string;
  executablePath: string;
  executableType: 'native' | 'html' | 'web' | 'apk' | 'dmg' | 'cg';
  platform?: MirrorPlatform;
  androidPackageName?: string;
  webUrl?: string;
  customSaveDir?: string;
  diskSizeBytes?: number;
  installedAt: number;
  lastPlayedAt?: number;
  playtimeSeconds: number;
  favorite: boolean;
  collections?: string[];
  tags: string[];
  notes?: string;
}

export type AccentPreset = 'crimson' | 'cyan' | 'violet' | 'emerald' | 'amber';
export type ViewMode = 'grid' | 'list';

export interface DeveloperItem {
  slug: string;
  name: string;
  url: string;
  gameCount?: number;
  plays?: string;
  covers: string[];
}

export interface BlogPostItem {
  slug: string;
  title: string;
  url: string;
  date?: string;
  excerpt?: string;
}

/** Full in-app blog article (parser-sanitized HTML, safe to render). */
export interface BlogPostDetail {
  slug: string;
  title: string;
  url: string;
  date?: string;
  html: string;
}

export interface AzGameEntry {
  slug: string;
  title: string;
  url: string;
}

export interface LeaderboardUser {
  username: string;
  url: string;
  tier?: string;
  note?: string;
}

export interface PointsRule {
  action: string;
  description?: string;
  points: string;
  dailyCap?: string;
}

export interface LeaderboardData {
  topUsers: LeaderboardUser[];
  rules: PointsRule[];
}

export type CommunityTab = 'developers' | 'lists' | 'blog' | 'az' | 'leaderboard';

export interface ScheduledUpdate {
  slug: string;
  title: string;
  scheduledAt: number; // epoch ms; installs always require explicit user confirmation
}

export interface AppSettings {
  libraryDir: string;
  downloadsDir: string;
  defaultPlatform: PlatformFilter;
  autoDeleteArchives: boolean;
  adBlockEnabled: boolean;
  sfwBlurCovers: boolean;
  minimizeToTray: boolean;
  desktopNotifications: boolean;
  autoCheckUpdatesOnLaunch: boolean;
  scheduledUpdates: ScheduledUpdate[];
  accentPreset: AccentPreset;
  viewMode: ViewMode;
  privacyPinEnabled: boolean;
  globalExcludedTags: string[];
  mirrorPriority: string[];
  maxConcurrentDownloads: number;
  speedLimitKBps: number; // 0 = unlimited
  /** Opt-in Android setting: open device Hidden Apps menu after APK installs. */
  hideInstalledGamesPrompt?: boolean;
}

export type MirrorHealthStatus = 'ok' | 'quota' | 'dead' | 'failed';

export interface MirrorHealthRecord {
  key: string;
  host: string;
  status: MirrorHealthStatus;
  detail?: string;
  updatedAt: number;
}

export interface HostVaultSummary {
  encryptionAvailable: boolean;
  configuredHosts: {
    pixeldrainApiKey: boolean;
    gofileToken: boolean;
    fileknotCookie: boolean;
    transfazeCookie: boolean;
  };
}

export interface RpgMakerRtpStatus {
  isRpgMaker: boolean;
  requiredRtp?: string;
  bundledLocally?: boolean;
  note?: string;
}

export interface AdBlockStats {
  enabled: boolean;
  engineReady: boolean;
  blockedRequests: number;
  blockedPopups: number;
  blockedNavigations: number;
  recentBlocked: { domain: string; reason: string; timestamp: number }[];
}

export interface RunningGameState {
  slug: string;
  pid?: number;
  startedAt: number;
}

export interface LewdZoneUserProfile {
  id: string;
  name: string;
  email?: string;
  image?: string;
  profileUrl: string;
}

export interface LewdZoneAuthState {
  isAuthenticated: boolean;
  user: LewdZoneUserProfile | null;
}

export interface LewdZoneGameUserState {
  favorites: Record<number, boolean>;
  shelves: Record<number, string>;
}

export interface QuickSearchItem {
  id: number;
  title: string;
  slug: string;
  coverUrl: string;
  engine: string;
  developer: string;
}

export interface LewdZoneNotification {
  id: number;
  title?: string;
  message?: string;
  url?: string;
  isRead: boolean;
  createdAt: string;
}

export interface ProfileListItem {
  id: string;
  title: string;
  description?: string;
  url: string;
  coverUrl?: string;
  gameCount?: number;
  viewCount?: number;
  isAutomatic: boolean;
  visibility?: string;
  /** Profile page grouping: lists the user created vs saved from others. */
  section?: 'mine' | 'saved';
  author?: string;
  saveCount?: number;
}

export type GameRequestStatus = 'open' | 'accepted' | 'done' | 'closed';

export interface GameRequestItem {
  id: number;
  title: string;
  requestType: string;
  currentVersion?: string;
  requester?: string;
  requestedAt?: string;
  votes: number;
  coverUrl?: string;
  url: string;
  status: GameRequestStatus;
  voted: boolean;
  ownRequest: boolean;
}

export interface GameRequestUserState {
  signedIn: boolean;
  voted: number[];
  mine: number[];
}

export interface GameRequestVoteResult {
  voted: boolean;
  votes: number;
}

export interface GameCommentItem {
  id: number;
  body: string;
  score: number;
  username: string;
  createdAt: string;
  pinned?: boolean;
  repliesCount: number;
}

export interface GameCommentSubmission {
  held: boolean;
  message?: string;
  commentId?: number;
}

export interface GameReviewSummary {
  average: number;
  totalCount: number;
  reviewCount: number;
  userRating: number | null;
}

export interface GameReviewSubmission {
  userRating: number;
  message?: string;
}

export interface GameStatsSummary {
  ratingAvg: number;
  ratingCount: number;
  viewCount: number;
  versionsCount: number;
  downloadsTotal: number;
  downloadsLast30: number;
}

// ── App info (foundation IPC) ─────────────────────────────────────────────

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
