/**
 * Safe Download View (ad-blocked interactive download window) is
 * ported with the AdShield service in the next Phase 2 chunk. Until
 * then this seam rejects clearly so the download manager fails over
 * to the next mirror instead of hanging on a verification window
 * that does not exist yet.
 */
import type { BrowserWindow } from 'electron';

export interface InteractiveDownloadOptions {
  parentWindow?: BrowserWindow | null;
  url: string;
  hostSlug: string;
  gameTitle: string;
  destDir: string;
  expectedGameBytes?: number;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
  onDownloadStarted?: (fileName: string, totalBytes: number) => void;
  onProgress?: (downloadedBytes: number, totalBytes: number, speedBps: number) => void;
}

export interface InteractiveDownloadResult {
  filePath: string;
  fileName: string;
  totalBytes: number;
}

export function runInteractiveDownload(
  opts: InteractiveDownloadOptions
): Promise<InteractiveDownloadResult> {
  if (opts.signal?.aborted) return Promise.reject(new Error('Cancelled'));
  return Promise.reject(
    new Error('Safe Download View is not available yet in this build — try a direct mirror.')
  );
}
