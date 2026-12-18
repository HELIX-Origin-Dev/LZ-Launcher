/**
 * Custom native Capacitor plugins implemented by the Android host
 * (`android/app/src/main/java/com/helixorigin/lzlauncher/`).
 *
 * Only the Capacitor bridge imports these; the rest of the renderer keeps
 * talking to `window.desktop`.
 */
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { DownloadTask } from '../../shared/types';

export interface HelixSecureStoragePlugin {
  /** Read an AndroidKeyStore-encrypted value. */
  getSecret(options: { key: string }): Promise<{ value: string | null }>;
  /** Encrypt and persist a value with an AndroidKeyStore AES-GCM key. */
  setSecret(options: { key: string; value: string }): Promise<void>;
  /** Remove a stored value if present. */
  removeSecret(options: { key: string }): Promise<void>;
}

export interface HelixSafeBrowserSessionInfo {
  userAgent: string;
  cookieHeader: string;
}

export interface HelixSafeBrowserOpenResult extends HelixSafeBrowserSessionInfo {
  closed: boolean;
  downloadUrl?: string;
  fileName?: string;
  downloadCookies?: string;
}

export interface HelixSafeBrowserPlugin {
  getSessionInfo(options?: { url?: string }): Promise<HelixSafeBrowserSessionInfo>;
  clearCookies(): Promise<void>;
  openBrowser(options?: {
    url?: string;
    title?: string;
    closeOnDownload?: boolean;
  }): Promise<HelixSafeBrowserOpenResult>;
}

export interface HelixAndroidGamesStartOptions {
  gameSlug: string;
  gameTitle: string;
  gameVersion: string;
  gameCover: string;
  gameEngine: string;
  gameDeveloper: string;
  platform: string;
  variant: string;
  host: string;
  url: string;
  cookieHeader?: string;
  fileName?: string;
  maxConcurrentDownloads?: number;
}

export interface HelixInstallApkResult {
  ok: boolean;
  needsPermission: boolean;
  pendingUserAction?: boolean;
  packageName?: string;
  versionName?: string;
  apkPath?: string;
}

export interface HelixDownloadCompletedEvent {
  task: DownloadTask;
  apkPath?: string;
  apkPaths?: string[];
  packageName?: string;
}

export interface HelixInstallResultEvent {
  ok: boolean;
  status: number;
  slug: string;
  packageName?: string;
  message?: string;
}

export interface HelixLauncherInfo {
  packageName: string;
  name: string;
  known: boolean;
  hint: string;
}

export interface HelixHiddenAppsResult {
  opened: boolean;
  target: string;
  launcherName?: string;
  launcherPackage?: string;
  hint?: string;
}

export interface HelixAndroidGamesPlugin {
  startDownload(options: HelixAndroidGamesStartOptions): Promise<{ task: DownloadTask }>;
  installApk(options: { apkPath: string; apkPaths?: string[]; slug?: string }): Promise<HelixInstallApkResult>;
  isInstalled(options: { packageName: string }): Promise<{ installed: boolean }>;
  launchPackage(options: { packageName: string }): Promise<{ ok: boolean; error?: string }>;
  uninstallPackage(options: { packageName: string; slug?: string; deleteFiles?: boolean }): Promise<void>;
  getActiveLauncher(): Promise<HelixLauncherInfo>;
  openHiddenAppsMenu(options?: { packageName?: string }): Promise<HelixHiddenAppsResult>;
  listDownloads(): Promise<{ tasks: DownloadTask[] }>;
  pauseDownload(options: { taskId: string }): Promise<void>;
  resumeDownload(options: { taskId: string }): Promise<void>;
  cancelDownload(options: { taskId: string }): Promise<void>;
  removeDownload(options: { taskId: string }): Promise<void>;
  reorderDownload(options: { taskId: string; direction: 'up' | 'down' }): Promise<void>;
  clearCompleted(): Promise<void>;
  addListener(
    eventName: 'downloadsUpdated',
    listenerFunc: (payload: { tasks: DownloadTask[] }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadCompleted',
    listenerFunc: (payload: HelixDownloadCompletedEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'installResult',
    listenerFunc: (payload: HelixInstallResultEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const HelixSecureStorage = registerPlugin<HelixSecureStoragePlugin>('HelixSecureStorage');

export const HelixSafeBrowser = registerPlugin<HelixSafeBrowserPlugin>('HelixSafeBrowser');

export const HelixAndroidGames = registerPlugin<HelixAndroidGamesPlugin>('HelixAndroidGames');
