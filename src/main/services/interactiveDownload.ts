import { BrowserWindow, session } from 'electron';
import fs from 'fs';
import path from 'path';
import { getHostMeta } from '../../shared/hosts';
import { attachAdBlockerToSession, hardenWindowAgainstAds } from './adblocker';
import { hardenSessionPermissions } from './security';
import { assertSafeDownloadArtifact, sanitizeFileName } from './httpUtils';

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

/**
 * Tier 2 — Ad-Blocked Safe Download View.
 * Opens Cloudflare Turnstile / human-verified file hosts inside a strictly ad-blocked,
 * popup-killed, navigation-guarded Electron modal so the user can complete verification cleanly
 * while Electron's `will-download` intercepts the stream straight into our Download Manager.
 */
export function runInteractiveDownload(
  opts: InteractiveDownloadOptions
): Promise<InteractiveDownloadResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error('Cancelled'));
      return;
    }

    const ses = session.fromPartition('persist:download-sandbox');
    hardenSessionPermissions(ses);
    attachAdBlockerToSession(ses);

    const meta = getHostMeta(opts.hostSlug);
    let urlHost: string;
    try {
      urlHost = new URL(opts.url).hostname;
    } catch {
      urlHost = '';
    }
    const allowedDomains = [...(meta.allowedDomains || []), ...(urlHost ? [urlHost] : [])];

    const modal = new BrowserWindow({
      width: 980,
      height: 700,
      parent: opts.parentWindow || undefined,
      title: `Safe Download View (${meta.label}) — ${opts.gameTitle} [AdShield Active]`,
      backgroundColor: '#0c0c12',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:download-sandbox',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
      },
    });

    hardenWindowAgainstAds(modal, {
      allowedDomains,
      allowAnyCdnDownload: true,
    });

    let settled = false;
    let activeItem: Electron.DownloadItem | null = null;

    const cleanup = () => {
      ses.removeListener('will-download', onWillDownload);
      opts.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (activeItem && activeItem.getState() === 'progressing') {
        try {
          activeItem.cancel();
        } catch {
          // ignore
        }
      }
      if (!modal.isDestroyed()) modal.close();
      reject(err);
    };

    const onAbort = () => fail(new Error('Cancelled'));
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const onWillDownload = (_event: Electron.Event, item: Electron.DownloadItem, webContents: Electron.WebContents) => {
      if (webContents.id !== modal.webContents.id) return;
      if (activeItem) return; // already tracking download

      const fileName = sanitizeFileName(item.getFilename(), `${opts.gameTitle}.zip`);
      const totalBytes = item.getTotalBytes();

      try {
        assertSafeDownloadArtifact(fileName, totalBytes, opts.expectedGameBytes);
      } catch (secErr: unknown) {
        item.cancel();
        fail(secErr instanceof Error ? secErr : new Error(String(secErr)));
        return;
      }

      activeItem = item;
      void fs.promises.mkdir(opts.destDir, { recursive: true });
      const savePath = path.join(opts.destDir, fileName);
      item.setSavePath(savePath);

      // Hide modal once download begins — progress now streams inside the Launcher's Downloads UI!
      if (!modal.isDestroyed()) {
        modal.hide();
      }
      opts.onDownloadStarted?.(fileName, totalBytes);

      let lastBytes = 0;
      let lastTs = Date.now();

      item.on('updated', (_e, state) => {
        if (state === 'progressing') {
          const now = Date.now();
          const received = item.getReceivedBytes();
          const total = item.getTotalBytes() || totalBytes;
          const dt = (now - lastTs) / 1000;
          const speed = dt > 0.2 ? (received - lastBytes) / dt : 0;
          if (dt > 0.2) {
            lastBytes = received;
            lastTs = now;
          }
          opts.onProgress?.(received, total, Math.max(0, speed));
        }
      });

      item.once('done', async (_e, state) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (!modal.isDestroyed()) modal.close();

        if (state === 'completed') {
          let finalSize = item.getReceivedBytes();
          try {
            finalSize = (await fs.promises.stat(savePath)).size;
          } catch {
            // fallback to received bytes
          }
          try {
            assertSafeDownloadArtifact(fileName, finalSize, opts.expectedGameBytes);
            resolve({ filePath: savePath, fileName, totalBytes: finalSize });
          } catch (secErr: unknown) {
            await fs.promises.unlink(savePath).catch(() => undefined);
            reject(secErr instanceof Error ? secErr : new Error(String(secErr)));
          }
        } else {
          await fs.promises.unlink(savePath).catch(() => undefined);
          reject(new Error(`Download did not complete (${state})`));
        }
      });
    };

    ses.on('will-download', onWillDownload);

    modal.on('closed', () => {
      if (!settled && !activeItem) {
        fail(new Error('Safe Download View closed before download started'));
      }
    });

    opts.onStatus?.(
      `Complete verification / click Download in Safe Download View (${meta.label})...`
    );
    modal.loadURL(opts.url).catch((err: unknown) => {
      fail(new Error(`Failed to load ${meta.label}: ${err instanceof Error ? err.message : String(err)}`));
    });
  });
}
