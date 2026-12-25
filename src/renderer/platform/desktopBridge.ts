/**
 * Tauri implementation of `window.desktop` (`DesktopBridge`) for the
 * LewdZone premade template. Same renderer logic as the backup app's
 * Capacitor bridge, with platform services swapped to Tauri:
 * HTTP goes through the Rust `http_request` command (CORS-free),
 * secure slots persist in localStorage (values the bridge stores are
 * already PBKDF2-encoded where it matters), interactive browser
 * sessions open a visible child webview window, and Android-only
 * download/install operations are explicit stubs (desktop downloads
 * land with the template download command wiring).
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { appLocalDataDir, join as pathJoin } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openPath, openUrl } from '@tauri-apps/plugin-opener';
import { check as checkUpdater, type Update } from '@tauri-apps/plugin-updater';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { exists, mkdir, open, readDir, readFile, remove, rename, stat, writeFile } from '@tauri-apps/plugin-fs';
import { buildZip, readZipEntry } from './zip';
import { appendShortcut, parseShortcutsVdf, serializeShortcutsVdf, steamShortcutAppId } from './steam';
import { findHostPlugin, resolveViaHostPlugin } from '../hosts';
import type { HostContext, ResolvedStream } from '../hosts';
import { register as registerGlobalShortcut } from '@tauri-apps/plugin-global-shortcut';

const Capacitor = {
  isNativePlatform: () => true,
  getPlatform: () => 'tauri',
};
const App = {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  addListener: (_event: string, _cb: (data: never) => void) => ({ remove: () => undefined }),
  getInfo: async () => ({ name: 'LZ Launcher', version: 'template' }),
  exitApp: async () => {
    await getCurrentWindow().close();
  },
  minimizeApp: async () => {
    await getCurrentWindow().minimize();
  },
};
const Browser = {
  // External URLs NEVER go to the user's default browser: they open
  // in a visible in-app webview window (or are refused for non-http).
  open: async ({ url }: { url: string }) => {
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('Only http(s) links can be opened.');
    }
    await invoke('open_web_window', { url, title: null });
  },
};
// Persistence on Taurifier's store commands (Rust SQLite worker
// thread): `cache` table for app JSON blobs, `secure` table for
// secrets (PIN verifier, host vault keys, auth hints) — the methods
// the bundled template provides, never webview localStorage.
const prefMemory = new Map<string, string>();
const Preferences = {
  get: async ({ key }: { key: string }) => {
    const fullKey = 'lz.pref.' + key;
    if (prefMemory.has(fullKey)) return { value: prefMemory.get(fullKey) ?? null };
    const value = await invoke<string | null>('cache_get', { key: fullKey }).catch(() => null);
    if (value != null) prefMemory.set(fullKey, value);
    return { value };
  },
  set: async ({ key, value }: { key: string; value: string }) => {
    const fullKey = 'lz.pref.' + key;
    prefMemory.set(fullKey, value);
    await invoke('cache_put', { key: fullKey, value }).catch(() => undefined);
  },
  remove: async ({ key }: { key: string }) => {
    const fullKey = 'lz.pref.' + key;
    prefMemory.delete(fullKey);
    await invoke('cache_delete', { key: fullKey }).catch(() => undefined);
  },
};
const CapacitorHttp = {
  request: async (opts: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    data?: unknown;
    responseType?: string;
    followRedirects?: boolean;
  }) => {
    const reply = await invoke<{ status: number; url: string; headers: Record<string, string>; text: string }>(
      'http_request',
      {
        request: {
          url: opts.url,
          method: opts.method ?? 'GET',
          headers: opts.headers ?? {},
          followRedirects: opts.followRedirects ?? true,
          body: typeof opts.data === 'string' ? opts.data : opts.data === undefined ? undefined : JSON.stringify(opts.data),
        },
      },
    );
    return { status: reply.status, headers: reply.headers, data: reply.text, url: reply.url };
  },
};
// ── Vault encryption (OS-keystore device key + AES-GCM) ──────────────
// Secure values (PIN verifier, host vault credentials, auth hints) are
// encrypted at rest with a per-device AES-256-GCM key held in the OS
// credential store (Rust `vault_device_key` command, keyring-backed).
// Stored form: `enc:v1:<ivB64>:<ctB64>`. Legacy plaintext values are
// read through and re-encrypted on next write. If the OS keystore is
// unavailable the bridge degrades to plaintext with a loud warning
// (documented gap vs Electron safeStorage parity).
const ENC_PREFIX = 'enc:v1:';
let vaultKeyPromise: Promise<CryptoKey | null> | null = null;

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getVaultCryptoKey(): Promise<CryptoKey | null> {
  if (!vaultKeyPromise) {
    vaultKeyPromise = (async () => {
      try {
        const hex = await invoke<string>('vault_device_key');
        const bytes = new Uint8Array(hex.length / 2);
        for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      } catch (e) {
        console.warn('[lz vault] OS keystore device key unavailable; secrets stored unencrypted (degraded)', e);
        return null;
      }
    })();
  }
  return vaultKeyPromise;
}

async function encryptVaultValue(plain: string): Promise<string> {
  const key = await getVaultCryptoKey();
  if (!key) return plain;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return ENC_PREFIX + bytesToB64(iv) + ':' + bytesToB64(ct);
}

async function decryptVaultValue(stored: string): Promise<string> {
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  const key = await getVaultCryptoKey();
  if (!key) throw new Error('Vault value is encrypted but the OS device key is unavailable.');
  const rest = stored.slice(ENC_PREFIX.length);
  const sep = rest.indexOf(':');
  const iv = b64ToBytes(rest.slice(0, sep));
  const ct = b64ToBytes(rest.slice(sep + 1));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(pt);
}

const secureMemory = new Map<string, string>();
const SecureStorage = {
  getSecret: async ({ key }: { key: string }) => {
    const fullKey = 'lz.secure.' + key;
    if (secureMemory.has(fullKey)) return { value: secureMemory.get(fullKey) ?? null };
    const stored = await invoke<string | null>('secure_get', { key: fullKey }).catch(() => null);
    if (stored == null) return { value: null };
    const value = await decryptVaultValue(stored).catch(() => stored);
    secureMemory.set(fullKey, value);
    return { value };
  },
  setSecret: async ({ key, value }: { key: string; value: string }) => {
    const fullKey = 'lz.secure.' + key;
    secureMemory.set(fullKey, value);
    const stored = await encryptVaultValue(value).catch(() => value);
    await invoke('secure_set', { key: fullKey, value: stored }).catch(() => undefined);
  },
  removeSecret: async ({ key }: { key: string }) => {
    const fullKey = 'lz.secure.' + key;
    secureMemory.delete(fullKey);
    await invoke('secure_delete', { key: fullKey }).catch(() => undefined);
  },
};
const SESSION_COOKIE_KEY = 'lz.session.cookies.v1';
async function getSessionCookieHeader(): Promise<string> {
  if (prefMemory.has(SESSION_COOKIE_KEY)) return prefMemory.get(SESSION_COOKIE_KEY) ?? '';
  const stored = await invoke<string | null>('cache_get', { key: SESSION_COOKIE_KEY }).catch(() => null);
  if (stored == null) return '';
  const value = await decryptVaultValue(stored).catch(() => stored);
  prefMemory.set(SESSION_COOKIE_KEY, value);
  return value;
}
async function setSessionCookieHeader(header: string): Promise<void> {
  prefMemory.set(SESSION_COOKIE_KEY, header);
  const stored = await encryptVaultValue(header).catch(() => header);
  await invoke('cache_put', { key: SESSION_COOKIE_KEY, value: stored }).catch(() => undefined);
}
const SafeBrowser = {
  // Session cookies harvested from the interactive sign-in window are
  // stored here (Taurifier cache store) and attached to LZ requests
  // by httpRequest below.
  getSessionInfo: async (_opts?: { url?: string }) => ({
    userAgent: navigator.userAgent,
    cookieHeader: await getSessionCookieHeader(),
  }),
  openBrowser: async ({ url, title }: { url: string; title?: string; closeOnDownload?: boolean }) => {
    await invoke('open_web_window', { url, title: title ?? null });
  },
  clearCookies: async () => {
    prefMemory.delete(SESSION_COOKIE_KEY);
    await invoke('cache_delete', { key: SESSION_COOKIE_KEY }).catch(() => undefined);
  },
};
// ── Desktop downloads (Rust download_file + progress events) ─────────────
// Same task/listener surface the backup Android bridge exposed, backed
// by the template's streaming download command. Pause cancels the
// transfer (partial file kept); resume restarts it to the same path.
interface DownloadSource {
  url: string;
  headers?: Record<string, string>;
  destPath: string;
  expectedSha256?: string;
  expectedMd5?: string;
  megaUrl?: string;
  speedLimitKbps?: number;
  expectedSizeBytes?: number;
}
const downloadTasks = new Map<string, DownloadTask>();
const downloadSources = new Map<string, DownloadSource>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const downloadListeners = new Map<string, Set<(payload: any) => void>>();
let downloadListenStarted = false;
let downloadSeq = 0;

function fireDownloadsUpdated(): void {
  downloadListeners.get('downloadsUpdated')?.forEach((cb) => cb({ tasks: [...downloadTasks.values()] }));
  scheduleDownloadSidecarSync();
}

async function ensureDownloadListener(): Promise<void> {
  if (downloadListenStarted) return;
  downloadListenStarted = true;
  const speedTrack = new Map<string, { at: number; bytes: number }>();
  await listen<{ id: string; received: number; total: number | null; done: boolean; error: string | null }>(
    'download-progress',
    (event) => {
      const p = event.payload;
      const task = downloadTasks.get(p.id);
      if (!task) return;
      const now = Date.now();
      const prev = speedTrack.get(p.id);
      if (prev && now > prev.at) {
        task.speedBytesPerSec = Math.round(((p.received - prev.bytes) * 1000) / (now - prev.at));
      }
      speedTrack.set(p.id, { at: now, bytes: p.received });
      task.downloadedBytes = p.received;
      if (p.total) {
        task.totalBytes = p.total;
        task.progress = Math.min(100, Math.round((p.received / p.total) * 100));
      }
      if (p.done) {
        task.finishedAt = now;
        task.stage = p.error ? (p.error === 'cancelled' ? 'cancelled' : 'failed') : 'completed';
        task.stageMessage = p.error ? p.error : 'Download complete';
        if (p.error) task.error = p.error;
        task.speedBytesPerSec = 0;
        if (!p.error) {
          // Mirror health 'ok' is earned by a completed, verified
          // transfer — not by starting one (backup semantics).
          if (task.host) {
            void setMirrorHealth(
              { host: task.host, platform: task.platform, variant: task.variant } as MirrorLink,
              'ok'
            ).catch(() => undefined);
          }
          void recordDownloadedGame(task).catch(() => undefined);
        }
      }
      fireDownloadsUpdated();
    },
  );
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'download.bin';
}

const downloadQueue: string[] = [];
let activeDownloads = 0;

async function runDownloadInner(id: string): Promise<void> {
  const src = downloadSources.get(id);
  const task = downloadTasks.get(id);
  if (!src || !task) return;
  task.stage = 'downloading';
  task.stageMessage = 'Downloading';
  fireDownloadsUpdated();
  try {
    if (src.megaUrl) {
      await runMegaDownloadInner(id, src, task);
      return;
    }
    await invoke('download_file', {
      id,
      url: src.url,
      destPath: src.destPath,
      headers: src.headers ?? null,
      expectedSha256: src.expectedSha256 ?? null,
      expectedMd5: src.expectedMd5 ?? null,
      speedLimitKbps: src.speedLimitKbps ?? null,
      expectedSizeBytes: src.expectedSizeBytes ?? null,
    });
  } catch {
    // terminal state already emitted via download-progress
  }
}


// MEGA encrypted download via megajs (backup downloadMegaStream
// semantics): attributes decryption in-process, largest file wins for
// folders, .part + byte-range resume via megajs `start`, throttled
// streaming writes through a plugin-fs handle, size verification.
function streamChunkReader(stream: {
  on: (ev: string, cb: (arg?: unknown) => void) => void;
}): () => Promise<{ done: boolean; value?: Uint8Array }> {
  const queue: Uint8Array[] = [];
  let done = false;
  let failure: unknown = null;
  let waiter: (() => void) | null = null;
  const wake = () => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w();
    }
  };
  stream.on('data', (chunk: unknown) => {
    queue.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayLike<number>));
    wake();
  });
  stream.on('end', () => {
    done = true;
    wake();
  });
  stream.on('error', (err: unknown) => {
    failure = err;
    done = true;
    wake();
  });
  return async () => {
    while (queue.length === 0 && !done) {
      await new Promise<void>((r) => {
        waiter = r;
      });
    }
    if (failure) throw failure;
    if (queue.length > 0) return { done: false, value: queue.shift() };
    return { done: true, value: undefined };
  };
}

async function runMegaDownloadInner(id: string, src: DownloadSource, task: DownloadTask): Promise<void> {
  if (!src.megaUrl) throw new Error('MEGA download started without a MEGA URL.');
  const stageIs = (s: string) => (task.stage as string) === s;
  task.stage = 'resolving_host';
  task.stageMessage = 'Connecting to encrypted storage...';
  fireDownloadsUpdated();
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    const { File: MegaFile } = await import('megajs');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const file: any = MegaFile.fromURL(src.megaUrl);
    await new Promise<void>((resolve, reject) => {
      file.loadAttributes((err: unknown) => (err ? reject(err) : resolve()));
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let target: any = file;
    if (file.directory && Array.isArray(file.children) && file.children.length > 0) {
      const filesOnly = file.children
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .filter((c: any) => !c.directory)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .sort((a: any, b: any) => (b.size || 0) - (a.size || 0));
      if (filesOnly.length === 0) throw new Error('MEGA folder contains no downloadable files');
      target = filesOnly[0];
    }
    const fileName = sanitizeFileName(target.name || task.fileName || 'download.bin');
    const unsafeExt = /\.(msi|scr|vbs|vbe|bat|cmd|ps1|iso|lnk)$/i.test(fileName);
    if (unsafeExt) {
      throw new Error(`Security block: Refused unexpected file type "${fileName.slice(fileName.lastIndexOf('.'))}" (${fileName}). This looks like a fake download redirect.`);
    }
    const dir = src.destPath.replace(/[\\/][^\\/]*$/, '');
    const finalPath = joinPath(dir, fileName);
    const partPath = finalPath + '.part';
    src.destPath = finalPath;
    task.archivePath = finalPath;
    task.fileName = fileName;
    const total: number = target.size || 0;
    task.totalBytes = total;
    let startOffset = 0;
    try {
      startOffset = (await stat(partPath)).size;
      if (total > 0 && startOffset >= total) startOffset = 0;
    } catch {
      startOffset = 0;
    }
    task.stage = 'downloading';
    task.stageMessage = startOffset > 0 ? `Resuming ${fileName} via MEGA...` : `Downloading ${fileName} via MEGA...`;
    task.downloadedBytes = startOffset;
    task.progress = total > 0 ? Math.min(99, Math.round((startOffset / total) * 100)) : 0;
    task.canResume = true;
    fireDownloadsUpdated();

    handle = await open(partPath, { create: true, write: true, append: startOffset > 0, truncate: startOffset === 0 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dlStream: any = target.download(startOffset > 0 ? { start: startOffset } : {});
    const readNext = streamChunkReader(dlStream);
    const streamStart = Date.now();
    let streamed = 0;
    let lastEmit = startOffset;
    for (;;) {
      if (stageIs('cancelled')) {
        dlStream.destroy?.();
        throw new Error('cancelled');
      }
      const next = await readNext();
      if (next.done) break;
      const chunk = next.value!;
      await handle.write(chunk);
      streamed += chunk.length;
      task.downloadedBytes = startOffset + streamed;
      task.progress = total > 0 ? Math.min(99, Math.round((task.downloadedBytes / total) * 100)) : 0;
      if (task.downloadedBytes - lastEmit >= 256 * 1024) {
        lastEmit = task.downloadedBytes;
        fireDownloadsUpdated();
      }
      const limit = src.speedLimitKbps || 0;
      if (limit > 0) {
        const targetMs = (streamed / (limit * 1024)) * 1000;
        const elapsed = Date.now() - streamStart;
        if (targetMs > elapsed) await sleep(Math.min(250, targetMs - elapsed));
      }
    }
    await handle.close().catch(() => undefined);
    handle = null;
    if (stageIs('cancelled')) {
      task.stageMessage = 'Paused (transfer cancelled; resume restarts)';
      fireDownloadsUpdated();
      return;
    }
    const receivedTotal = startOffset + streamed;
    if (total > 0 && receivedTotal !== total) {
      throw new Error(`incomplete download (${receivedTotal}/${total} bytes) — resume to continue`);
    }
    await remove(finalPath).catch(() => undefined);
    await rename(partPath, finalPath);
    task.stage = 'completed';
    task.stageMessage = 'Download complete';
    task.finishedAt = Date.now();
    task.speedBytesPerSec = 0;
    task.progress = 100;
    if (task.host) {
      void setMirrorHealth({ host: task.host, platform: task.platform, variant: task.variant } as MirrorLink, 'ok').catch(() => undefined);
    }
    fireDownloadsUpdated();
    void recordDownloadedGame(task).catch(() => undefined);
  } catch (err) {
    if (handle) await handle.close().catch(() => undefined);
    const cancelled = stageIs('cancelled') || (err instanceof Error && err.message === 'cancelled');
    task.stage = cancelled ? 'cancelled' : 'failed';
    task.stageMessage = cancelled ? 'Paused (transfer cancelled; resume restarts)' : err instanceof Error ? err.message : String(err);
    if (!cancelled) task.error = task.stageMessage;
    task.finishedAt = Date.now();
    task.speedBytesPerSec = 0;
    fireDownloadsUpdated();
  }
}

function pumpDownloadQueue(): void {
  void (async () => {
    const settings = await loadSettings().catch(() => null);
    const max = Math.min(4, Math.max(1, settings?.maxConcurrentDownloads ?? 1));
    while (activeDownloads < max && downloadQueue.length > 0) {
      const id = downloadQueue.shift()!;
      if (!downloadTasks.has(id) || !downloadSources.has(id)) continue;
      activeDownloads++;
      void runDownloadInner(id).finally(() => {
        activeDownloads--;
        pumpDownloadQueue();
      });
    }
  })();
}

async function runDownload(id: string): Promise<void> {
  const task = downloadTasks.get(id);
  if (!task) return;
  if (!downloadQueue.includes(id)) downloadQueue.push(id);
  task.stage = 'queued';
  task.stageMessage = 'Queued';
  fireDownloadsUpdated();
  pumpDownloadQueue();
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
const AndroidGames: any = {
  listDownloads: async () => ({ tasks: [...downloadTasks.values()] }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDownload: async (args: any) => {
    await ensureDownloadListener();
    let dir = '';
    try {
      dir = (await loadSettings()).downloadsDir ?? '';
    } catch {
      dir = '';
    }
    if (!dir || dir.startsWith('app-sandbox')) {
      dir = await invoke<string>('download_dir').catch(() => '');
    }
    const url: string = args.url;
    const urlName = (() => {
      try {
        return path__basename(new URL(url).pathname);
      } catch {
        return '';
      }
    })();
    const fileName = sanitizeFileName(args.fileName || urlName || `${args.gameSlug || 'download'}.zip`);
    const destPath = `${dir.replace(/[\\/]+$/, '')}/${fileName}`;
    const id = `dl-${args.gameSlug || 'game'}-${Date.now()}-${++downloadSeq}`;
    const task: DownloadTask = {
      id,
      gameSlug: args.gameSlug ?? '',
      gameTitle: args.gameTitle ?? '',
      gameVersion: args.gameVersion ?? '',
      gameCover: args.gameCover ?? '',
      gameEngine: args.gameEngine ?? '',
      gameDeveloper: args.gameDeveloper ?? '',
      platform: args.platform ?? 'windows',
      variant: args.variant ?? '',
      host: args.host ?? '',
      stage: 'downloading',
      stageMessage: 'Starting download',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speedBytesPerSec: 0,
      fileName,
      archivePath: destPath,
      attemptsLog: [],
      startedAt: Date.now(),
    };
    downloadTasks.set(id, task);
    downloadSources.set(id, {
      url,
      headers: {
        ...(args.headers ?? {}),
        ...(args.cookieHeader && !(args.headers as Record<string, string> | undefined)?.Cookie
          ? { Cookie: args.cookieHeader }
          : {}),
      },
      destPath,
      expectedSha256: args.expectedHash?.algorithm === 'sha256' ? args.expectedHash.hex : undefined,
      expectedMd5: args.expectedHash?.algorithm === 'md5' ? args.expectedHash.hex : undefined,
      speedLimitKbps: (await loadSettings().catch(() => null))?.speedLimitKBps || undefined,
      expectedSizeBytes: args.expectedGameBytes ?? args.totalBytes ?? undefined,
      megaUrl: args.megaUrl || undefined,
    });
    fireDownloadsUpdated();
    void runDownload(id);
    return { task };
  },
  pauseDownload: async ({ taskId }: { taskId: string }) => {
    { const qi = downloadQueue.indexOf(taskId); if (qi >= 0) downloadQueue.splice(qi, 1); }
    await invoke('download_cancel', { id: taskId }).catch(() => undefined);
    const task = downloadTasks.get(taskId);
    if (task) {
      task.stage = 'cancelled';
      task.stageMessage = 'Paused (transfer cancelled; resume restarts)';
      fireDownloadsUpdated();
    }
  },
  resumeDownload: async ({ taskId }: { taskId: string }) => {
    const task = downloadTasks.get(taskId);
    if (task) {
      task.error = undefined;
      void runDownload(taskId);
    }
  },
  reorderDownload: async () => undefined,
  cancelDownload: async ({ taskId }: { taskId: string }) => {
    { const qi = downloadQueue.indexOf(taskId); if (qi >= 0) downloadQueue.splice(qi, 1); }
    await invoke('download_cancel', { id: taskId }).catch(() => undefined);
    const task = downloadTasks.get(taskId);
    if (task && task.stage !== 'completed') {
      task.stage = 'cancelled';
      task.stageMessage = 'Cancelled';
      task.finishedAt = Date.now();
      task.speedBytesPerSec = 0;
    }
    fireDownloadsUpdated();
  },
  removeDownload: async ({ taskId }: { taskId: string }) => {
    { const qi = downloadQueue.indexOf(taskId); if (qi >= 0) downloadQueue.splice(qi, 1); }
    await invoke('download_cancel', { id: taskId }).catch(() => undefined);
    downloadTasks.delete(taskId);
    downloadSources.delete(taskId);
    fireDownloadsUpdated();
  },
  clearCompleted: async () => {
    for (const [id, t] of [...downloadTasks.entries()]) {
      if (t.stage === 'completed' || t.stage === 'failed' || t.stage === 'cancelled') {
        downloadTasks.delete(id);
        downloadSources.delete(id);
      }
    }
    fireDownloadsUpdated();
  },
  isInstalled: async ({ packageName }: { packageName: string }) => ({
    installed: await invoke<boolean>('android_is_installed', { packageName }).catch(() => false),
  }),
  installApk: async ({ apkPath }: { apkPath: string }) => {
    try {
      const packageName = await invoke<string>('android_install_apk', { path: apkPath });
      return { success: true, packageName: packageName || undefined };
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : String(e) };
    }
  },
  launchPackage: async ({ packageName }: { packageName: string }) => {
    try {
      await invoke('android_launch_package', { packageName });
      return { success: true, ok: true };
    } catch {
      return { success: false, ok: false };
    }
  },
  uninstallPackage: async ({ packageName }: { packageName: string }) => {
    await invoke('android_uninstall_package', { packageName }).catch(() => undefined);
    return { success: true };
  },
  openHiddenAppsMenu: async () => {
    await invoke('android_hidden_apps_menu').catch(() => undefined);
  },
  getActiveLauncher: async () => {
    const r = await invoke<[string, string] | null>('android_active_launcher').catch(() => null);
    return r ? { packageName: r[0], name: r[1], known: false, hint: '' } : { packageName: '' };
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addListener: (event: string, cb: (payload: any) => void) => {
    let set = downloadListeners.get(event);
    if (!set) {
      set = new Set();
      downloadListeners.set(event, set);
    }
    set.add(cb);
    return { remove: () => set?.delete(cb) };
  },
};

function path__basename(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}
import type { DesktopBridge, ImportLocalPayload } from '../../shared/ipc';
import type { RpgMakerRtpStatus, SaveBackupSnapshot } from '../../shared/types';
import { DEFAULT_MIRROR_PRIORITY, getHostMeta, isSupportedHost } from '../../shared/hosts';
import {
  LEWDZONE_BASE_URL,
  buildCatalogUrl,
  mergeMirrorLists,
  parseAzGamesHtml,
  parseBlogHtml,
  parseBlogPostHtml,
  parseCatalogHtml,
  parseCatalogTagsHtml,
  parseDevelopersHtml,
  parseGameDetailHtml,
  parseGameRequestsHtml,
  parseHomeFeaturedHtml,
  parseHomeRailsHtml,
  parseLeaderboardHtml,
  parsePlatformsPayload,
  parseProfileCollectionHtml,
  parseProfileListsHtml,
  parseSiteDiscordUrl,
  resolveLewdZoneUrl,
} from '../../shared/lewdzoneParser';
import { CURATED_TAGS } from '../../shared/tags';
import {
  GO_API_URL,
  extractTokenFromHref,
  sanitizeRevealedUrl,
  type TransferRevealResponse,
  type TransferStartResponse,
} from '../../shared/transfer';
import type {
  AppSettings,
  DownloadTask,
  ExtraLink,
  GameDetail,
  GameRequestItem,
  GameRequestStatus,
  GameRequestUserState,
  GameRequestVoteResult,
  HostVaultSummary,
  LewdZoneAuthState,
  LewdZoneGameUserState,
  LewdZoneNotification,
  LewdZoneUserProfile,
  LibraryCollection,
  LibraryGame,
  MirrorHealthRecord,
  MirrorLink,
  MirrorPlatform,
  ProfileListItem,
  QuickSearchItem,
  TagItem,
} from '../../shared/types';

const SETTINGS_KEY = 'lz.settings.v1';
const LIBRARY_KEY = 'lz.library.v1';
const COLLECTIONS_KEY = 'lz.collections.v1';
const PENDING_META_KEY = 'lz.pending.meta.v1';
const AUTH_CACHE_KEY = 'lz.auth.cache.v1';
const HEALTH_CACHE_KEY = 'lz.mirror.health.v1';

const SLOT_PIN = 'lz.pin.v1';
const SLOT_AUTH_HINT = 'lz.auth.hint.v1';
const SLOT_PIXELDRAIN = 'lz.vault.pixeldrain.v1';
const SLOT_GOFILE = 'lz.vault.gofile.v1';
const SLOT_FILEKNOT = 'lz.vault.fileknot.v1';
const SLOT_TRANSFAZE = 'lz.vault.transfaze.v1';

const PBKDF2_ITERATIONS = 100_000;
const FALLBACK_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const DEFAULT_COLLECTIONS: LibraryCollection[] = [
  { id: 'playing', name: 'Playing', color: '#22c55e', createdAt: 1 },
  { id: 'backlog', name: 'Backlog', color: '#38bdf8', createdAt: 2 },
  { id: 'completed', name: 'Completed', color: '#a855f7', createdAt: 3 },
];

type EventKey =
  | 'authChanged'
  | 'downloadsUpdated'
  | 'libraryUpdated'
  | 'collectionsUpdated'
  | 'runningUpdated'
  | 'adblockUpdated'
  | 'bossKey'
  | 'lockRequested';

type AnyListener = (payload: never) => void;
const eventBus = new Map<EventKey, Set<AnyListener>>();

function emit(key: EventKey, payload: unknown): void {
  eventBus.get(key)?.forEach((cb) => cb(payload as never));
}

function subscribe<T>(key: EventKey): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    let set = eventBus.get(key);
    if (!set) {
      set = new Set();
      eventBus.set(key, set);
    }
    const fn = cb as AnyListener;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };
}

/** OS-derived default storefront platform (no hardcoded OS). */
function osDefaultPlatform(): AppSettings['defaultPlatform'] {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const hay = `${platform} ${ua}`;
  if (/android/i.test(hay)) return 'Android';
  if (/mac/i.test(hay)) return 'Mac';
  if (/linux/i.test(hay)) return 'Linux';
  return 'PC';
}

function defaultSettings(): AppSettings {
  return {
    libraryDir: 'app-sandbox/games',
    downloadsDir: 'app-sandbox/downloads',
    defaultPlatform: osDefaultPlatform(),
    autoDeleteArchives: true,
    sfwBlurCovers: false,
    minimizeToTray: false,
    desktopNotifications: false,
    autoCheckUpdatesOnLaunch: true,
    scheduledUpdates: [],
    viewMode: 'grid',
    privacyPinEnabled: false,
    globalExcludedTags: [],
    mirrorPriority: [...DEFAULT_MIRROR_PRIORITY],
    maxConcurrentDownloads: 2,
    speedLimitKBps: 0,
    hideInstalledGamesPrompt: false,
  };
}

async function loadJson<T>(key: string, fallback: T): Promise<T> {
  const { value } = await Preferences.get({ key });
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

async function saveJson<T>(key: string, value: T): Promise<void> {
  await Preferences.set({ key, value: JSON.stringify(value) });
}

let sandboxDirsPromise: Promise<{ libraryDir: string; downloadsDir: string }> | null = null;
/** Real app-data dirs ( backup layout: <data>/Games + <data>/Downloads ),
 *  resolved via the Tauri path API; placeholders only if unavailable. */
function sandboxDirs(): Promise<{ libraryDir: string; downloadsDir: string }> {
  if (!sandboxDirsPromise) {
    sandboxDirsPromise = (async () => {
      try {
        const base = await appLocalDataDir();
        return {
          libraryDir: await pathJoin(base, 'Games'),
          downloadsDir: await pathJoin(base, 'Downloads'),
        };
      } catch {
        return { libraryDir: 'games', downloadsDir: 'downloads' };
      }
    })();
  }
  return sandboxDirsPromise;
}

async function loadSettings(): Promise<AppSettings> {
  const stored = await loadJson<Partial<AppSettings>>(SETTINGS_KEY, {});
  const defaults = { ...defaultSettings(), ...(await sandboxDirs()) };
  // Legacy placeholder values from the Capacitor-era defaults are not
  // real paths — treat them as unset so the resolved dirs win.
  if (typeof stored.libraryDir === 'string' && stored.libraryDir.startsWith('app-sandbox')) {
    delete stored.libraryDir;
  }
  if (typeof stored.downloadsDir === 'string' && stored.downloadsDir.startsWith('app-sandbox')) {
    delete stored.downloadsDir;
  }
  const savedPriority = Array.isArray(stored.mirrorPriority)
    ? stored.mirrorPriority.filter((slug) => isSupportedHost(slug))
    : [];
  for (const slug of DEFAULT_MIRROR_PRIORITY) {
    if (!savedPriority.includes(slug)) savedPriority.push(slug);
  }
  const resolved: AppSettings = {
    ...defaults,
    ...stored,
    mirrorPriority: savedPriority.length > 0 ? savedPriority : defaults.mirrorPriority,
  };
  allowSettingsDirs(resolved).catch(() => undefined);
  return resolved;
}

const fsAllowedDirs = new Set<string>();
async function allowSettingsDirs(settings: AppSettings): Promise<void> {
  // User-chosen library/download dirs may live outside the static fs
  // capability scopes; extend the runtime scope (Rust FsExt) so
  // plugin-fs sidecars/saves/extractions keep working there.
  for (const dir of [settings.libraryDir, settings.downloadsDir]) {
    if (!dir || fsAllowedDirs.has(dir)) continue;
    fsAllowedDirs.add(dir);
    await invoke('fs_allow_dir', { path: dir }).catch(() => undefined);
  }
}

async function loadLibraryMap(): Promise<Record<string, LibraryGame>> {
  return loadJson<Record<string, LibraryGame>>(LIBRARY_KEY, {});
}

async function saveLibraryMap(map: Record<string, LibraryGame>): Promise<void> {
  await saveJson(LIBRARY_KEY, map);
  emit('libraryUpdated', Object.values(map).sort((a, b) => b.installedAt - a.installedAt));
}

async function loadCollections(): Promise<LibraryCollection[]> {
  const stored = await loadJson<LibraryCollection[] | null>(COLLECTIONS_KEY, null);
  return Array.isArray(stored) && stored.length > 0 ? stored : [...DEFAULT_COLLECTIONS];
}

// ── PIN hashing via WebCrypto PBKDF2-SHA256 ──────────────────────────────

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    base,
    256
  );
  return new Uint8Array(bits);
}

async function hashPin(pin: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePinHash(pin, salt);
  return `pbkdf2-sha256$${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

async function verifyStoredPin(pin: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2-sha256') return false;
  const [, saltHex, expectedHex] = parts;
  if (
    !/^[0-9a-f]+$/i.test(saltHex) ||
    !/^[0-9a-f]+$/i.test(expectedHex) ||
    expectedHex.length % 2 !== 0
  ) {
    return false;
  }
  const actual = await derivePinHash(pin, hexToBytes(saltHex));
  return timingSafeEqual(actual, hexToBytes(expectedHex));
}

// ── Network & Session Helpers ────────────────────────────────────────────

interface HttpReply {
  status: number;
  url: string;
  text: string;
  headers: Record<string, string>;
}

const memCache = new Map<string, { value: unknown; expiresAt: number }>();

function memGet<T>(key: string): T | null {
  const hit = memCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memCache.delete(key);
    return null;
  }
  return hit.value as T;
}

const MEMCACHE_PREFIX = 'lz.apicache.';
const MEMCACHE_INDEX_KEY = 'lz.apicache.index.v1';
let memIndexTimer: ReturnType<typeof setTimeout> | undefined;

function memSet<T>(key: string, value: T, ttlMs: number): void {
  const expiresAt = Date.now() + ttlMs;
  memCache.set(key, { value, expiresAt });
  // Persist to the SQLite cache store (survives app quits; hydrates
  // on next launch for fast first paint instead of refetching).
  void saveJson(MEMCACHE_PREFIX + key, { v: value, e: expiresAt }).catch(() => undefined);
  if (memIndexTimer) clearTimeout(memIndexTimer);
  memIndexTimer = setTimeout(() => {
    void saveJson(MEMCACHE_INDEX_KEY, [...memCache.keys()]).catch(() => undefined);
  }, 500);
}

async function hydrateMemCache(): Promise<void> {
  try {
    const keys = await loadJson<string[]>(MEMCACHE_INDEX_KEY, []);
    for (const key of keys) {
      const hit = await loadJson<{ v: unknown; e: number } | null>(MEMCACHE_PREFIX + key, null);
      if (hit && typeof hit.e === 'number' && hit.e > Date.now()) {
        memCache.set(key, { value: hit.v, expiresAt: hit.e });
      }
    }
  } catch {
    // Cold cache is fine — entries refill on first fetch.
  }
}

async function httpRequest(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    data?: string;
    withLzSession?: boolean;
    followRedirects?: boolean;
  } = {}
): Promise<HttpReply> {
  const useSession = init.withLzSession !== false && url.startsWith(LEWDZONE_BASE_URL);
  const session = useSession
    ? await SafeBrowser.getSessionInfo({ url }).catch(() => ({
        userAgent: FALLBACK_UA,
        cookieHeader: '',
      }))
    : {
        // Host requests must carry this webview's REAL navigator UA:
        // gofile's wt fingerprint and host bot gates validate UA
        // consistency (the Android fallback UA broke both).
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : FALLBACK_UA,
        cookieHeader: '',
      };

  const headers: Record<string, string> = {
    'User-Agent': session.userAgent || FALLBACK_UA,
    'Accept-Language': 'en-US,en;q=0.9',
    ...(useSession ? { Referer: `${LEWDZONE_BASE_URL}/` } : {}),
    ...(init.headers ?? {}),
  };
  if (useSession && session.cookieHeader && !headers['Cookie']) {
    headers['Cookie'] = session.cookieHeader;
  }

  const res = await CapacitorHttp.request({
    url,
    method: init.method ?? 'GET',
    headers,
    data: init.data,
    responseType: 'text',
    followRedirects: init.followRedirects ?? true,
  });
  const text =
    typeof res.data === 'string'
      ? res.data
      : res.data === undefined || res.data === null
        ? ''
        : JSON.stringify(res.data);

  return {
    status: res.status,
    url: res.url || url,
    text,
    headers: res.headers ?? {},
  };
}

async function fetchHtml(url: string): Promise<string> {
  const res = await httpRequest(url, {
    headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
  });
  if (res.status < 200 || res.status >= 400) {
    throw new Error(`HTTP ${res.status} loading ${url}`);
  }
  return res.text;
}

async function fetchJson<T>(url: string, init?: { method?: string; headers?: Record<string, string>; data?: string }): Promise<{ status: number; ok: boolean; url: string; data: T }> {
  const res = await httpRequest(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  let data: T;
  try {
    data = (res.text ? JSON.parse(res.text) : {}) as T;
  } catch {
    data = {} as T;
  }
  return {
    status: res.status,
    ok: res.status >= 200 && res.status < 400,
    url: res.url,
    data,
  };
}

// ── Auth State ───────────────────────────────────────────────────────────

let cachedAuth: LewdZoneAuthState = { isAuthenticated: false, user: null };

async function setAuthState(next: LewdZoneAuthState): Promise<void> {
  cachedAuth = next;
  await saveJson(AUTH_CACHE_KEY, next);
  emit('authChanged', next);
}

function getUsername(value?: string | null): string | undefined {
  const trimmed = (value || '').trim();
  return trimmed && !trimmed.includes('@') ? trimmed : undefined;
}

async function refreshAuthState(): Promise<LewdZoneAuthState> {
  try {
    const res = await fetchJson<{
      user?: {
        id?: string | number;
        username?: string | null;
        displayName?: string | null;
        name?: string | null;
        email?: string | null;
        image?: string | null;
      };
    }>(`${LEWDZONE_BASE_URL}/api/auth/session`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return cachedAuth;
    const payload = res.data;
    if (
      payload?.user &&
      (payload.user.id ||
        payload.user.email ||
        payload.user.username ||
        payload.user.displayName ||
        payload.user.name)
    ) {
      const id = String(
        payload.user.id ??
          payload.user.email ??
          payload.user.name ??
          payload.user.username ??
          payload.user.displayName
      );
      const hintRaw = await SecureStorage.getSecret({ key: SLOT_AUTH_HINT }).catch(() => ({ value: null }));
      let hintName: string | undefined;
      if (hintRaw.value) {
        try {
          const parsed = JSON.parse(hintRaw.value) as { userId?: string; lastUsername?: string };
          if (parsed.userId === id) hintName = parsed.lastUsername;
        } catch {
          // ignore malformed hint
        }
      }
      const sessionUsername =
        getUsername(payload.user.displayName) ||
        getUsername(payload.user.username) ||
        getUsername(payload.user.name);
      const user: LewdZoneUserProfile = {
        id,
        name: sessionUsername || hintName || 'LewdZone Member',
        email: payload.user.email ? String(payload.user.email) : undefined,
        image: payload.user.image ? String(payload.user.image) : undefined,
        profileUrl: `${LEWDZONE_BASE_URL}/profile/`,
      };
      await setAuthState({ isAuthenticated: true, user });
      return cachedAuth;
    }
    await setAuthState({ isAuthenticated: false, user: null });
    return cachedAuth;
  } catch {
    return cachedAuth;
  }
}

/**
 * Interactive sign-in fallback: open the visible login window, wait
 * for the user to authenticate there (human verification happens in
 * that first-party webview), harvest its cookies into the session
 * store, and verify via refreshAuthState. Returns true only when the
 * harvested session actually authenticates.
 */
async function loginViaWindow(): Promise<boolean> {
  await invoke('open_login_window', { url: `${LEWDZONE_BASE_URL}/login/` });
  const deadline = Date.now() + 4 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const cookies = await invoke<Array<{ name: string; value: string; domain?: string | null }>>(
      'harvest_cookies',
      { label: 'login' },
    ).catch(() => [] as Array<{ name: string; value: string; domain?: string | null }>);
    const header = cookies
      .filter((c) => !c.domain || c.domain.includes('lewdzone'))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
    const hasSession = cookies.some((c) => /session|auth|token/i.test(c.name));
    if (header && hasSession) {
      await setSessionCookieHeader(header);
      const state = await refreshAuthState();
      if (state.isAuthenticated) {
        await invoke('close_window', { label: 'login' }).catch(() => undefined);
        return true;
      }
    }
    const currentUrl = await invoke<string | null>('login_window_url', { label: 'login' }).catch(() => null);
    if (currentUrl === null) return false; // user closed the window
  }
  await invoke('close_window', { label: 'login' }).catch(() => undefined);
  return false;
}

// ── Pending Install Metadata & Mirror Health ─────────────────────────────

interface PendingInstallMeta {
  slug: string;
  title: string;
  developer: string;
  engine: string;
  coverUrl: string;
  version: string;
  tags: string[];
  packageName?: string;
}

const pendingInstallBySlug = new Map<string, PendingInstallMeta>();
const transientResolvingTasks = new Map<string, DownloadTask>();
let nativeTasksCache: DownloadTask[] = [];
let mirrorHealthCache: Record<string, MirrorHealthRecord> = {};

function mergedDownloadTasks(): DownloadTask[] {
  return [...transientResolvingTasks.values(), ...nativeTasksCache];
}

function broadcastDownloads(): void {
  emit('downloadsUpdated', mergedDownloadTasks());
}

async function persistPendingMeta(meta: PendingInstallMeta): Promise<void> {
  pendingInstallBySlug.set(meta.slug, meta);
  const stored = await loadJson<Record<string, PendingInstallMeta>>(PENDING_META_KEY, {});
  stored[meta.slug] = meta;
  await saveJson(PENDING_META_KEY, stored);
}

async function recordInstalledGame(slug: string, packageName: string): Promise<void> {
  if (!slug || !packageName) return;
  const storedMeta = await loadJson<Record<string, PendingInstallMeta>>(PENDING_META_KEY, {});
  const meta = pendingInstallBySlug.get(slug) ?? storedMeta[slug];
  const lib = await loadLibraryMap();
  const existing = lib[slug];
  const next: LibraryGame = {
    slug,
    title: meta?.title || existing?.title || slug,
    developer: meta?.developer || existing?.developer || 'LewdZone',
    engine: meta?.engine || existing?.engine || 'Android APK',
    coverUrl: meta?.coverUrl || existing?.coverUrl || '',
    installedVersion: meta?.version || existing?.installedVersion || '1.0',
    latestKnownVersion: meta?.version || existing?.latestKnownVersion,
    hasUpdate: false,
    managedByLauncher: true,
    installDir: existing?.installDir || `android-package://${packageName}`,
    executablePath: packageName,
    executableType: 'apk',
    platform: 'android',
    androidPackageName: packageName,
    installedAt: existing?.installedAt || Date.now(),
    playtimeSeconds: existing?.playtimeSeconds || 0,
    favorite: existing?.favorite || false,
    collections: existing?.collections || [],
    tags: meta?.tags || existing?.tags || [],
  };
  lib[slug] = next;
  await saveLibraryMap(lib);

  const settings = await loadSettings();
  if (settings.hideInstalledGamesPrompt) {
    await AndroidGames.openHiddenAppsMenu({ packageName }).catch(() => undefined);
  }
}

/** Desktop path: a finished download_file lands in the library as the
 *  downloaded archive (installDir = its folder, executablePath = the
 *  archive) so the Library page lists it alongside Android installs. */
// ── Backup-parity helpers: launch discovery, running tracking, saves ────
// Ported from the backup app's gameLauncher/saveManager semantics:
// engine-aware launch-target discovery, process tracking with playtime,
// and save-folder detection + snapshot backup/restore.

let cachedHomeDir: string | null = null;
async function userHomeDir(): Promise<string> {
  if (cachedHomeDir) return cachedHomeDir;
  const local = await appLocalDataDir().catch(() => '');
  // Windows: <home>/AppData/Local/<identifier>; macOS:
  // <home>/Library/Application Support/<identifier>; Linux:
  // <home>/.local/share/<identifier>.
  const home = local
    .replace(/[\\/]AppData[\\/]Local[\\/][^\\/]+$/, '')
    .replace(/[\\/]Library[\\/]Application Support[\\/][^\\/]+$/, '')
    .replace(/[\\/]\.local[\\/]share[\\/][^\\/]+$/, '');
  cachedHomeDir = home || local;
  return cachedHomeDir;
}

async function isDirPath(p: string): Promise<boolean> {
  if (!p) return false;
  try {
    await readDir(p);
    return true;
  } catch {
    return false;
  }
}

interface WalkEntry {
  path: string;
  name: string;
  depth: number;
  isDir: boolean;
  size: number;
}

async function walkFiles(root: string, maxDepth = 4): Promise<WalkEntry[]> {
  const out: WalkEntry[] = [];
  if (!root) return out;
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: Awaited<ReturnType<typeof readDir>>;
    try {
      entries = await readDir(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      const full = joinPath(dir, e.name);
      if (e.isDirectory) {
        out.push({ path: full, name: e.name, depth, isDir: true, size: 0 });
        if (depth < maxDepth) await walk(full, depth + 1);
      } else if (e.isFile) {
        let size = 0;
        try {
          size = (await stat(full)).size;
        } catch {
          // size unknown — discovery scoring treats it as 0
        }
        out.push({ path: full, name: e.name, depth, isDir: false, size });
      }
    }
  };
  await walk(root, 0);
  return out;
}

async function copyTree(src: string, dst: string): Promise<void> {
  await mkdir(dst, { recursive: true });
  const entries = await readDir(src);
  for (const e of entries) {
    const s = joinPath(src, e.name);
    const d = joinPath(dst, e.name);
    if (e.isDirectory) {
      await copyTree(s, d);
    } else if (e.isFile) {
      await writeFile(d, await readFile(s));
    }
  }
}

async function dirStats(root: string): Promise<{ fileCount: number; totalBytes: number }> {
  const files = (await walkFiles(root, 32).catch(() => [] as WalkEntry[])).filter((f) => !f.isDir);
  return {
    fileCount: files.length,
    totalBytes: files.reduce((sum, f) => sum + (f.size || 0), 0),
  };
}

const IGNORED_EXE_PATTERNS = [
  /^unins\d*\.exe$/i,
  /^uninstall.*\.exe$/i,
  /^unitycrashhandler(?:32|64)?\.exe$/i,
  /^crashreporter.*\.exe$/i,
  /^ue4prereqsetup.*\.exe$/i,
  /^vc_redist.*\.exe$/i,
  /^dxsetup\.exe$/i,
  /^pythonw?\.exe$/i,
  /^zsync(?:make)?\.exe$/i,
  /^notification_helper\.exe$/i,
  /^chrome_proxy\.exe$/i,
  /^elevate\.exe$/i,
  /_console\.exe$/i,
  /^setup\.exe$/i,
];
const IGNORED_DIRS = new Set(['lib', 'renpy', 'redist', '_commonredist', '__macosx', 'locales', 'swiftshader']);

async function isElfFile(p: string, size: number): Promise<boolean> {
  if (size <= 0 || size > 64 * 1024 * 1024) return false;
  try {
    const buf = await readFile(p);
    return buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;
  } catch {
    return false;
  }
}

/** Engine-aware launch-target discovery (backup gameLauncher semantics). */
async function discoverLaunchTarget(
  installDir: string,
  engineHint = '',
  titleHint = '',
  platformHint?: string
): Promise<{ executablePath: string; executableType: LibraryGame['executableType'] }> {
  if (platformHint === 'cg') return { executablePath: installDir, executableType: 'cg' };
  if (!installDir || !(await isDirPath(installDir))) {
    return { executablePath: '', executableType: 'native' };
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isLinuxHost = /linux/i.test(ua) && !/android/i.test(ua);
  const isMacHost = /macintosh|mac os/i.test(ua);
  const entries = await walkFiles(installDir, 4);
  const winExes = entries.filter(
    (e) => !e.isDir && /\.exe$/i.test(e.name) && !IGNORED_EXE_PATTERNS.some((rx) => rx.test(e.name)) && !IGNORED_DIRS.has(e.name.toLowerCase())
  );
  const macApps = entries.filter((e) => e.isDir && /\.app$/i.test(e.name));
  const macDmgs = entries.filter((e) => !e.isDir && /\.dmg$/i.test(e.name));
  const apks = entries.filter((e) => !e.isDir && /\.apk$/i.test(e.name));
  const htmls = entries.filter((e) => !e.isDir && /\.html?$/i.test(e.name));
  const linuxBins: Array<WalkEntry & { priority: number }> = [];
  for (const e of entries) {
    if (e.isDir) continue;
    const lower = e.name.toLowerCase();
    if (lower.endsWith('.appimage')) linuxBins.push({ ...e, priority: 1 });
    else if (lower.endsWith('.sh') && !/uninstall/i.test(lower)) linuxBins.push({ ...e, priority: 2 });
    else if (lower.endsWith('.x86_64') || lower.endsWith('.x86')) linuxBins.push({ ...e, priority: 3 });
    else if (isLinuxHost && e.depth <= 2 && !lower.includes('.') && (await isElfFile(e.path, e.size))) {
      linuxBins.push({ ...e, priority: 4 });
    }
  }
  const byDepth = (a: WalkEntry, b: WalkEntry) => a.depth - b.depth;
  if (platformHint === 'android' || (apks.length > 0 && winExes.length === 0 && macApps.length === 0 && linuxBins.length === 0)) {
    if (apks.length > 0) {
      apks.sort(byDepth);
      return { executablePath: apks[0].path, executableType: 'apk' };
    }
  }
  const normalizedTitle = titleHint.toLowerCase().replace(/[^a-z0-9]/g, '');
  const eng = engineHint.toLowerCase();
  const pickHtml = () => {
    htmls.sort((a, b) => {
      const ai = /^index\.html?$/i.test(a.name) ? -10 : 0;
      const bi = /^index\.html?$/i.test(b.name) ? -10 : 0;
      return a.depth + ai - (b.depth + bi);
    });
    return htmls[0];
  };
  if (eng.includes('html') && htmls.length > 0) {
    const h = pickHtml();
    return { executablePath: h.path, executableType: 'html' };
  }
  if (isMacHost || platformHint === 'mac') {
    if (macApps.length > 0) {
      macApps.sort(byDepth);
      return { executablePath: macApps[0].path, executableType: 'native' };
    }
    if (macDmgs.length > 0) {
      macDmgs.sort(byDepth);
      return { executablePath: macDmgs[0].path, executableType: 'dmg' };
    }
    if (linuxBins.length > 0) {
      linuxBins.sort((a, b) => a.depth * 10 + a.priority - (b.depth * 10 + b.priority));
      return { executablePath: linuxBins[0].path, executableType: 'native' };
    }
  }
  if (isLinuxHost || platformHint === 'linux') {
    if (linuxBins.length > 0) {
      linuxBins.sort((a, b) => a.depth * 10 + a.priority - (b.depth * 10 + b.priority));
      return { executablePath: linuxBins[0].path, executableType: 'native' };
    }
  }
  if (winExes.length > 0) {
    const scored = winExes.map((e) => {
      let score = e.depth * 100;
      const lower = e.name.toLowerCase();
      const base = lower.replace(/\.exe$/, '').replace(/[^a-z0-9]/g, '');
      if ((eng.includes('rpg') || eng.includes('wolf')) && (lower === 'game.exe' || lower === 'nw.exe')) score -= 80;
      if (lower.endsWith('-win64-shipping.exe')) score -= 60;
      if (normalizedTitle && base && (base.includes(normalizedTitle.slice(0, 6)) || normalizedTitle.includes(base))) score -= 70;
      if (e.size > 500_000) score -= 15;
      return { e, score };
    });
    scored.sort((a, b) => a.score - b.score);
    return { executablePath: scored[0].e.path, executableType: 'native' };
  }
  if (htmls.length > 0) {
    const h = pickHtml();
    return { executablePath: h.path, executableType: 'html' };
  }
  return { executablePath: '', executableType: 'native' };
}

// Running-game tracking (backup gameLauncher semantics): spawned pids,
// prune-on-exit, playtime accrual on stop/exit.
const runningGames = new Map<string, { pid?: number; startedAt: number }>();

function emitRunningGames(): void {
  emit(
    'runningUpdated',
    [...runningGames.entries()].map(([slug, r]) => ({ slug, pid: r.pid, startedAt: r.startedAt }))
  );
}

async function accruePlaytime(slug: string, startedAt: number): Promise<void> {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  if (seconds <= 0) return;
  const map = await loadLibraryMap().catch(() => null);
  const game = map?.[slug];
  if (!game) return;
  game.playtimeSeconds = (game.playtimeSeconds || 0) + seconds;
  game.lastPlayedAt = Date.now();
  map[slug] = game;
  await saveLibraryMap(map).catch(() => undefined);
}

async function pruneRunningGames(): Promise<void> {
  for (const [slug, r] of [...runningGames.entries()]) {
    if (r.pid == null) continue;
    const alive = await invoke<boolean>('process_alive', { pid: r.pid }).catch(() => false);
    if (!alive) {
      runningGames.delete(slug);
      await accruePlaytime(slug, r.startedAt).catch(() => undefined);
      emitRunningGames();
    }
  }
}

// Save discovery + snapshots (backup saveManager semantics).
async function detectGameSavePaths(game: LibraryGame): Promise<string[]> {
  const found: string[] = [];
  const addIfPresent = async (p: string | null | undefined) => {
    if (!p) return;
    const norm = p.replace(/\\/g, '/');
    if (!found.includes(norm) && (await isDirPath(norm))) found.push(norm);
  };
  if (game.customSaveDir) await addIfPresent(game.customSaveDir);
  const eng = (game.engine || '').toLowerCase();
  const dir = game.installDir;
  if (dir) {
    for (const rel of ['game/saves', 'www/save', 'save', 'saves', 'Save', 'Saves', 'Data/SaveData', 'SaveData']) {
      await addIfPresent(joinPath(dir, rel));
    }
  }
  const home = await userHomeDir().catch(() => '');
  if (home && dir && (eng.includes('ren') || (await isDirPath(joinPath(dir, 'game'))))) {
    const renpyRoot = joinPath(home, 'AppData/Roaming/RenPy');
    let saveDirName: string | null = null;
    try {
      const raw = new TextDecoder().decode(await readFile(joinPath(dir, 'game/options.rpy')));
      const m = raw.match(/config\.save_directory\s*=\s*["']([^"']+)["']/);
      saveDirName = m ? m[1] : null;
    } catch {
      // no options.rpy — fall back to title matching below
    }
    if (saveDirName) {
      await addIfPresent(joinPath(renpyRoot, saveDirName));
    } else if (await isDirPath(renpyRoot)) {
      const normTitle = game.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      try {
        for (const entry of await readDir(renpyRoot)) {
          if (!entry.isDirectory) continue;
          const normEntry = entry.name.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (normTitle.length >= 4 && normEntry.includes(normTitle.slice(0, 8))) {
            await addIfPresent(joinPath(renpyRoot, entry.name));
          }
        }
      } catch {
        // ignore
      }
    }
  }
  if (home && eng.includes('unity') && game.developer && game.title) {
    await addIfPresent(joinPath(home, `AppData/LocalLow/${game.developer}/${game.title}`));
  }
  return found;
}

async function saveBackupsRoot(slug: string): Promise<string> {
  const local = await appLocalDataDir().catch(() => '');
  return joinPath(local, 'Backups', slug);
}

async function listSaveBackupsImpl(slug: string): Promise<SaveBackupSnapshot[]> {
  const root = await saveBackupsRoot(slug);
  if (!(await isDirPath(root))) return [];
  const snapshots: SaveBackupSnapshot[] = [];
  try {
    for (const entry of await readDir(root)) {
      if (!entry.isDirectory) continue;
      try {
        const raw = new TextDecoder().decode(await readFile(joinPath(root, entry.name, 'manifest.json')));
        snapshots.push(JSON.parse(raw) as SaveBackupSnapshot);
      } catch {
        // ignore missing or corrupted manifest
      }
    }
  } catch {
    // ignore
  }
  return snapshots.sort((a, b) => b.createdAt - a.createdAt);
}

async function backupGameSavesImpl(
  slug: string,
  label = 'Manual Backup'
): Promise<{ ok: boolean; snapshot?: SaveBackupSnapshot; error?: string }> {
  const map = await loadLibraryMap().catch(() => null);
  const game = map?.[slug];
  if (!game) return { ok: false, error: 'Game not found in library.' };
  const paths = await detectGameSavePaths(game);
  if (paths.length === 0) {
    return { ok: false, error: 'No save folder detected yet. Play & save once, or set a Custom Save Folder in Properties.' };
  }
  let sourcePath = paths[0];
  let sourceStats = await dirStats(sourcePath).catch(() => ({ fileCount: 0, totalBytes: 0 }));
  for (const p of paths) {
    const stats = p === sourcePath ? sourceStats : await dirStats(p).catch(() => ({ fileCount: 0, totalBytes: 0 }));
    if (stats.fileCount > 0) {
      sourcePath = p;
      sourceStats = stats;
      break;
    }
  }
  if (sourceStats.fileCount === 0) {
    return { ok: false, error: `Save folder (${sourcePath}) is currently empty.` };
  }
  const now = Date.now();
  const id = `bk-${now}`;
  const backupDir = joinPath(await saveBackupsRoot(slug), id);
  const dataDir = joinPath(backupDir, 'data');
  await mkdir(dataDir, { recursive: true });
  await copyTree(sourcePath, dataDir);
  const copiedStats = await dirStats(dataDir).catch(() => sourceStats);
  const snapshot: SaveBackupSnapshot = {
    id,
    slug,
    label,
    gameVersion: game.installedVersion || 'Unknown',
    createdAt: now,
    sourcePath,
    backupDir,
    fileCount: copiedStats.fileCount,
    totalBytes: copiedStats.totalBytes,
  };
  await writeFile(joinPath(backupDir, 'manifest.json'), new TextEncoder().encode(JSON.stringify(snapshot, null, 2)));
  return { ok: true, snapshot };
}

async function restoreSaveBackupImpl(
  slug: string,
  backupId: string
): Promise<{ ok: boolean; error?: string }> {
  const snapshots = await listSaveBackupsImpl(slug);
  const target = snapshots.find((s) => s.id === backupId);
  if (!target) return { ok: false, error: 'Backup snapshot not found.' };
  const dataDir = joinPath(target.backupDir, 'data');
  if (!(await isDirPath(dataDir))) return { ok: false, error: 'Backup payload is missing.' };
  await mkdir(target.sourcePath, { recursive: true });
  await copyTree(dataDir, target.sourcePath);
  return { ok: true };
}

async function deleteSaveBackupImpl(slug: string, backupId: string): Promise<void> {
  const targetDir = joinPath(await saveBackupsRoot(slug), backupId);
  await remove(targetDir, { recursive: true }).catch(() => undefined);
}

async function checkRpgMakerRtpImpl(slug: string): Promise<RpgMakerRtpStatus> {
  const map = await loadLibraryMap().catch(() => null);
  const game = map?.[slug];
  if (!game || !(await isDirPath(game.installDir))) return { isRpgMaker: false };
  const eng = (game.engine || '').toLowerCase();
  const gameIniPath = joinPath(game.installDir, 'Game.ini');
  const [hasGameIni, hasWww, hasDataSystem] = await Promise.all([
    exists(gameIniPath).catch(() => false),
    exists(joinPath(game.installDir, 'www/index.html')).catch(() => false),
    exists(joinPath(game.installDir, 'data/System.json')).catch(() => false),
  ]);
  if (!eng.includes('rpg') && !hasGameIni && !hasWww) return { isRpgMaker: false };
  if (hasWww || hasDataSystem) {
    return { isRpgMaker: true, bundledLocally: true, note: 'RPG Maker MV/MZ build — self-contained (no external RTP required).' };
  }
  if (hasGameIni) {
    try {
      const ini = new TextDecoder().decode(await readFile(gameIniPath));
      const rtpMatch = ini.match(/^\s*RTP\d*\s*=\s*(.+)$/im);
      const rtpName = rtpMatch ? rtpMatch[1].trim() : '';
      if (!rtpName) {
        return { isRpgMaker: true, bundledLocally: true, note: 'Game.ini specifies no external RTP (assets bundled locally).' };
      }
      return {
        isRpgMaker: true,
        requiredRtp: rtpName,
        bundledLocally: false,
        note: `Game.ini requires "${rtpName}" Run Time Package if graphics/audio fail to load.`,
      };
    } catch {
      // ignore read errors
    }
  }
  return { isRpgMaker: true, note: 'RPG Maker game detected.' };
}

async function recordDownloadedGame(task: DownloadTask): Promise<void> {
  const slug = task.gameSlug;
  const archivePath = task.archivePath || '';
  if (!slug || !archivePath) return;
  const storedMeta = await loadJson<Record<string, PendingInstallMeta>>(PENDING_META_KEY, {});
  const meta = pendingInstallBySlug.get(slug) ?? storedMeta[slug];
  const lib = await loadLibraryMap();
  const existing = lib[slug];
  const dir = archivePath.replace(/[\\/][^\\/]*$/, '');
  const lower = archivePath.toLowerCase();
  let installDir = existing?.installDir && existing.executablePath === archivePath ? existing.installDir : dir;
  let executablePath = archivePath;
  let executableType: LibraryGame['executableType'] = lower.endsWith('.apk')
    ? 'apk'
    : lower.endsWith('.dmg')
      ? 'dmg'
      : 'native';

  // Install step (backup parity): archives extract into the library
  // folder (bundled 7-Zip, zip-crate fallback) and the launch target is
  // discovered from the extracted tree.
  if (/\.(zip|rar|7z|tar|gz|tgz|bz2|xz|001)$/i.test(lower)) {
    try {
      const settings = await loadSettings().catch(() => null);
      const libraryRoot =
        settings?.libraryDir && !settings.libraryDir.startsWith('app-sandbox') ? settings.libraryDir : dir;
      const extractRoot = joinPath(libraryRoot, slug);
      // Backup parity: stash local save dirs aside before extraction
      // overwrites the install tree, merge them back afterwards.
      const stashRoot = joinPath(extractRoot, '.lz-save-stash-' + Date.now());
      const saveRels = ['game/saves', 'www/save', 'save', 'saves', 'Save', 'Saves', 'Data/SaveData', 'SaveData'];
      const stashed: string[] = [];
      for (const rel of saveRels) {
        const srcSave = joinPath(extractRoot, rel);
        if (await isDirPath(srcSave)) {
          try {
            await copyTree(srcSave, joinPath(stashRoot, rel));
            await remove(srcSave, { recursive: true });
            stashed.push(rel);
          } catch {
            // leave this save dir in place; extraction overwriting is the fallback
          }
        }
      }
      await invoke('extract_zip', { archivePath, destDir: extractRoot });
      for (const rel of stashed) {
        try {
          await copyTree(joinPath(stashRoot, rel), joinPath(extractRoot, rel));
        } catch {
          // best effort merge-back
        }
      }
      if (stashed.length > 0) await remove(stashRoot, { recursive: true }).catch(() => undefined);
      const target = await discoverLaunchTarget(
        extractRoot,
        meta?.engine || task.gameEngine || '',
        task.gameTitle || meta?.title || slug,
        task.platform
      );
      installDir = extractRoot;
      if (target.executablePath) {
        executablePath = target.executablePath;
        executableType = target.executableType;
      }
      task.attemptsLog.push(`Extracted ${task.fileName || archivePath} into ${extractRoot}`);
      if (settings?.autoDeleteArchives) {
        await remove(archivePath).catch(() => undefined);
      }
    } catch (err) {
      task.attemptsLog.push(
        `Extraction failed (${err instanceof Error ? err.message : String(err)}); kept archive entry — extract manually.`
      );
    }
  }

  const next: LibraryGame = {
    slug,
    title: task.gameTitle || meta?.title || existing?.title || slug,
    developer: task.gameDeveloper || meta?.developer || existing?.developer || 'LewdZone',
    engine: task.gameEngine || meta?.engine || existing?.engine || '',
    coverUrl: task.gameCover || meta?.coverUrl || existing?.coverUrl || '',
    installedVersion: task.gameVersion || meta?.version || existing?.installedVersion || '1.0',
    latestKnownVersion: task.gameVersion || meta?.version || existing?.latestKnownVersion,
    hasUpdate: false,
    managedByLauncher: true,
    installDir,
    executablePath,
    executableType,
    platform: task.platform,
    diskSizeBytes: task.downloadedBytes || task.totalBytes || existing?.diskSizeBytes,
    installedAt: existing?.installedAt || Date.now(),
    lastPlayedAt: existing?.lastPlayedAt,
    playtimeSeconds: existing?.playtimeSeconds || 0,
    favorite: existing?.favorite || false,
    collections: existing?.collections || [],
    tags: meta?.tags || existing?.tags || [],
  };
  lib[slug] = next;
  await saveLibraryMap(lib);
  void writeMetadataSidecar(next, meta).catch(() => undefined);
  fireDownloadsUpdated();
}


// ── Persistence: download sidecars, restore, metadata CBZ, scan ─────────
// Backup model: each active task writes a sidecar ZIP
// (<downloadsDir>/<slug>/lz-download.zip with download.json + cover)
// on every state change and is restored at startup (interrupted
// downloads requeue and resume; paused stay paused). Completed
// installs additionally write lz-metadata.cbz into their folder, and
// startup scans libraryDir + downloadsDir so the library is rebuilt
// from what's on disk across reboots AND reinstalls.

const DOWNLOAD_ZIP = 'lz-download.zip';
const METADATA_ZIP = 'lz-metadata.cbz';
const knownDownloadSidecars = new Set<string>();
const sidecarCoverCache = new Map<string, { ext: string; data: Uint8Array } | null>();
let sidecarTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleDownloadSidecarSync(): void {
  if (sidecarTimer) clearTimeout(sidecarTimer);
  sidecarTimer = setTimeout(() => {
    void syncDownloadSidecars().catch(() => undefined);
  }, 800);
}

async function fetchSidecarImage(url: string): Promise<{ ext: string; data: Uint8Array } | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  if (sidecarCoverCache.has(url)) return sidecarCoverCache.get(url) ?? null;
  let out: { ext: string; data: Uint8Array } | null = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      const data = new Uint8Array(await res.arrayBuffer());
      if (data.length > 0 && data.length <= 8 * 1024 * 1024) {
        const typeExt = (res.headers.get('content-type') || '').split(';')[0].trim();
        const byType: Record<string, string> = {
          'image/jpeg': 'jpg',
          'image/png': 'png',
          'image/webp': 'webp',
          'image/gif': 'gif',
          'image/avif': 'avif',
        };
        const pathExt = url.split('?')[0].split('.').pop()?.toLowerCase();
        const ext = byType[typeExt] || (pathExt && /^[a-z0-9]{2,5}$/.test(pathExt) ? pathExt : 'jpg');
        out = { ext, data };
      }
    }
  } catch {
    out = null;
  }
  sidecarCoverCache.set(url, out);
  return out;
}

function joinPath(base: string, ...parts: string[]): string {
  return [base.replace(/[\\/]+$/, ''), ...parts].join('/');
}

async function syncDownloadSidecars(): Promise<void> {
  const settings = await loadSettings().catch(() => null);
  const root = settings?.downloadsDir;
  if (!root || root.startsWith('app-sandbox')) return;
  const desired = new Map<string, { task: DownloadTask; source?: DownloadSource }>();
  for (const task of downloadTasks.values()) {
    if (task.stage === 'cancelled') continue;
    desired.set(joinPath(root, task.gameSlug, DOWNLOAD_ZIP), {
      task,
      source: downloadSources.get(task.id),
    });
  }
  for (const [sidecarPath, item] of desired) {
    try {
      const dir = sidecarPath.slice(0, sidecarPath.lastIndexOf('/'));
      await mkdir(dir, { recursive: true });
      const payload = {
        app: 'lz-launcher',
        kind: 'download-task',
        task: item.task,
        resumeSpec: item.source
          ? { url: item.source.url, headers: item.source.headers, destPath: item.source.destPath }
          : undefined,
        savedAt: Date.now(),
      };
      const entries: { name: string; data: Uint8Array }[] = [
        { name: 'download.json', data: new TextEncoder().encode(JSON.stringify(payload, null, 2) + '\n') },
      ];
      const cover = item.task.gameCover ? await fetchSidecarImage(item.task.gameCover) : null;
      if (cover) entries.push({ name: `images/cover.${cover.ext}`, data: cover.data });
      try {
        await writeFile(sidecarPath + '.tmp', buildZip(entries));
        await rename(sidecarPath + '.tmp', sidecarPath);
        knownDownloadSidecars.add(sidecarPath);
      } catch (zipErr) {
        // Fall back to the plain-JSON sidecar (restoreDownloads reads
        // both) and surface the failure instead of swallowing it —
        // silent sidecar loss previously left empty slug dirs behind.
        console.error('[lz sidecar] zip write failed; falling back to plain json', sidecarPath, zipErr);
        item.task.attemptsLog.push(`Sidecar zip write failed (${zipErr instanceof Error ? zipErr.message : String(zipErr)}); wrote plain-json sidecar`);
        const jsonPath = sidecarPath.replace(DOWNLOAD_ZIP, 'lz-download.json');
        await writeFile(jsonPath + '.tmp', new TextEncoder().encode(JSON.stringify(payload, null, 2) + '\n'));
        await rename(jsonPath + '.tmp', jsonPath);
        knownDownloadSidecars.add(jsonPath);
      }
    } catch (err) {
      // Sidecar persistence must never fail a download, but it must
      // never fail silently either.
      console.error('[lz sidecar] sync failed', sidecarPath, err);
      item.task.attemptsLog.push(`Sidecar sync failed (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  for (const stale of [...knownDownloadSidecars]) {
    if (!desired.has(stale)) {
      await remove(stale).catch(() => undefined);
      knownDownloadSidecars.delete(stale);
    }
  }
}

async function restoreDownloads(): Promise<void> {
  const settings = await loadSettings().catch(() => null);
  const root = settings?.downloadsDir;
  if (!root || root.startsWith('app-sandbox')) return;
  let dirs: Awaited<ReturnType<typeof readDir>>;
  try {
    dirs = await readDir(root);
  } catch {
    return;
  }
  for (const dir of dirs) {
    if (!dir.isDirectory || dir.name.startsWith('.')) continue;
    const zipPath = joinPath(root, dir.name, DOWNLOAD_ZIP);
    let parsed: { app?: string; kind?: string; task?: DownloadTask; resumeSpec?: { url: string; headers?: Record<string, string>; destPath: string } } | null = null;
    try {
      const buf = await readFile(zipPath);
      const entry = await readZipEntry(buf, 'download.json');
      if (entry) parsed = JSON.parse(new TextDecoder().decode(entry));
    } catch {
      parsed = null;
    }
    if (!parsed) {
      try {
        const text = new TextDecoder().decode(await readFile(joinPath(root, dir.name, 'lz-download.json')));
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!parsed || parsed.app !== 'lz-launcher' || parsed.kind !== 'download-task' || !parsed.task?.id) continue;
    knownDownloadSidecars.add(zipPath);
    if (downloadTasks.has(parsed.task.id)) continue;
    const task: DownloadTask = { ...parsed.task, speedBytesPerSec: 0 };
    if (!['paused', 'failed', 'completed', 'cancelled'].includes(task.stage)) {
      task.stage = 'queued';
    }
    downloadTasks.set(task.id, task);
    if (parsed.resumeSpec?.url) {
      downloadSources.set(task.id, {
        url: parsed.resumeSpec.url,
        headers: parsed.resumeSpec.headers,
        destPath: parsed.resumeSpec.destPath,
      });
    }
  }
  broadcastDownloads();
  for (const task of [...downloadTasks.values()]) {
    if (task.stage === 'queued') void runDownload(task.id);
  }
}

async function writeMetadataSidecar(game: LibraryGame, meta?: PendingInstallMeta): Promise<void> {
  const dir = game.installDir;
  if (!dir) return;
  const payload = {
    app: 'lz-launcher',
    kind: 'game-install',
    slug: game.slug,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    version: game.installedVersion,
    platform: String(game.platform || ''),
    coverUrl: game.coverUrl,
    tags: game.tags,
    executablePath: game.executablePath,
    executableType: game.executableType,
    source: 'smart',
    installedAt: game.installedAt,
  };
  const entries: { name: string; data: Uint8Array }[] = [
    { name: 'metadata.json', data: new TextEncoder().encode(JSON.stringify(payload, null, 2) + '\n') },
  ];
  const cover = game.coverUrl ? await fetchSidecarImage(game.coverUrl) : null;
  if (cover) entries.push({ name: `images/cover.${cover.ext}`, data: cover.data });
  const target = joinPath(dir, METADATA_ZIP);
  await mkdir(dir, { recursive: true });
  await writeFile(target + '.tmp', buildZip(entries));
  await rename(target + '.tmp', target);
}

async function readMetadataSidecar(folder: string): Promise<Record<string, unknown> | null> {
  try {
    const buf = await readFile(joinPath(folder, METADATA_ZIP));
    const entry = await readZipEntry(buf, 'metadata.json');
    if (!entry) return null;
    const parsed = JSON.parse(new TextDecoder().decode(entry)) as Record<string, unknown>;
    if (parsed.app !== 'lz-launcher' || parsed.kind !== 'game-install' || !parsed.slug) return null;
    return parsed;
  } catch {
    return null;
  }
}

function humanizeFolderTitle(folderName: string): string {
  return folderName
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function scanLibraryRoot(root: string, adoptDiscovered: boolean): Promise<void> {
  if (!root || root.startsWith('app-sandbox')) return;
  let entries: Awaited<ReturnType<typeof readDir>>;
  try {
    entries = await readDir(root);
  } catch {
    return;
  }
  const lib = await loadLibraryMap();
  let changed = false;
  for (const entry of entries) {
    if (!entry.isDirectory || entry.name.startsWith('.')) continue;
    const folder = joinPath(root, entry.name);
    const meta = await readMetadataSidecar(folder);
    const metaSlug = typeof meta?.slug === 'string' ? meta.slug : null;
    if (meta && metaSlug && !lib[metaSlug]) {
      lib[metaSlug] = {
        slug: metaSlug,
        title: typeof meta.title === 'string' ? meta.title : entry.name,
        developer: typeof meta.developer === 'string' ? meta.developer : 'LewdZone',
        engine: typeof meta.engine === 'string' ? meta.engine : '',
        coverUrl: typeof meta.coverUrl === 'string' ? meta.coverUrl : '',
        installedVersion: typeof meta.version === 'string' ? meta.version : 'Local',
        managedByLauncher: meta.source !== 'scan',
        installDir: folder,
        executablePath: typeof meta.executablePath === 'string' && meta.executablePath ? meta.executablePath : folder,
        executableType: (meta.executableType as LibraryGame['executableType']) || 'native',
        platform: (meta.platform as LibraryGame['platform']) || 'windows',
        diskSizeBytes: 0,
        installedAt: typeof meta.installedAt === 'number' ? meta.installedAt : Date.now(),
        playtimeSeconds: 0,
        favorite: false,
        collections: [],
        tags: Array.isArray(meta.tags) ? (meta.tags as string[]) : [],
      };
      changed = true;
      continue;
    }
    if (adoptDiscovered && !meta) {
      const slug = entry.name.toLowerCase();
      if (lib[slug]) continue;
      // Staging folders for in-flight downloads are restored as
      // tasks, not adopted as installed games.
      if (await exists(joinPath(folder, DOWNLOAD_ZIP)).catch(() => false)) continue;
      const files = await readDir(folder).catch(() => []);
      const hasFile = files.some((f) => f.isFile && !f.name.endsWith('.tmp'));
      if (!hasFile) continue;
      lib[slug] = {
        slug,
        title: humanizeFolderTitle(entry.name),
        developer: 'Unknown',
        engine: 'Other',
        coverUrl: '',
        installedVersion: 'Local',
        managedByLauncher: false,
        installDir: folder,
        executablePath: folder,
        executableType: 'native',
        platform: 'windows',
        diskSizeBytes: 0,
        installedAt: Date.now(),
        playtimeSeconds: 0,
        favorite: false,
        collections: [],
        tags: [],
      };
      changed = true;
    }
  }
  if (changed) await saveLibraryMap(lib);
}

async function scanConfiguredFolders(): Promise<void> {
  const settings = await loadSettings().catch(() => null);
  if (!settings) return;
  await scanLibraryRoot(settings.libraryDir, true).catch(() => undefined);
  if (settings.downloadsDir !== settings.libraryDir) {
    await scanLibraryRoot(settings.downloadsDir, false).catch(() => undefined);
  }
}

async function setMirrorHealth(mirror: MirrorLink, status: MirrorHealthRecord['status'], detail?: string): Promise<void> {
  const key = `${mirror.host}:${mirror.platform}:${mirror.variant}`;
  mirrorHealthCache[key] = { key, host: mirror.host, status, detail, updatedAt: Date.now() };
  await saveJson(HEALTH_CACHE_KEY, mirrorHealthCache).catch(() => undefined);
}

function rankAndroidMirrors(
  mirrors: MirrorLink[],
  preferredPlatform: MirrorPlatform,
  priorityOrder: string[],
  variantFilter?: string
): MirrorLink[] {
  const pool = mirrors.filter((m) => m.platform === preferredPlatform && m.tier !== 'dead');
  const filtered = variantFilter
    ? pool.filter((m) => m.variant.toLowerCase() === variantFilter.toLowerCase())
    : pool;
  const target = filtered.length > 0 ? filtered : pool;

  const score = (m: MirrorLink): number => {
    const idx = priorityOrder.indexOf(m.host);
    const hostScore = idx === -1 ? 500 : idx * 10;
    const tierPenalty = m.tier === 'native' ? 0 : 1000;
    const splitPenalty = !variantFilter && m.splitPart ? 2000 : 0;
    const patchPenalty = !variantFilter && /update only|patch|dlc|compressed/i.test(m.variant) ? 1500 : 0;
    const health = mirrorHealthCache[`${m.host}:${m.platform}:${m.variant}`];
    const healthPenalty =
      health?.status === 'ok'
        ? -50
        : health?.status === 'quota'
          ? 4000
          : health?.status === 'dead'
            ? 9000
            : health?.status === 'failed'
              ? 3000
              : 0;
    return hostScore + tierPenalty + splitPenalty + patchPenalty + healthPenalty;
  };
  return [...target].sort((a, b) => score(a) - score(b));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Revealed-URL cache per token (backup semantics): every reveal counts
// against LewdZone's per-IP rate limit, so resolving the same token
// twice in one run must never hit the server again while fresh.
const revealCache = new Map<string, { url: string; expiresAt: number }>();

function isTransferRateLimit(message: string): boolean {
  return /too many download pages|rate.?limit|too many requests|wait a few minutes/i.test(message);
}

async function resolveTransferLinkForAndroid(
  mirror: MirrorLink,
  onStatus: (stage: DownloadTask['stage'], msg: string) => void
): Promise<ResolvedStream> {
  if (!isSupportedHost(mirror.host)) {
    throw new Error(`${mirror.hostLabel || mirror.host} is not a supported in-app download provider.`);
  }

  let targetUrl = mirror.directUrl || '';
  const token = mirror.token || (targetUrl ? extractTokenFromHref(targetUrl) || undefined : undefined);

  if (!targetUrl && token) {
    const cachedReveal = revealCache.get(token);
    if (cachedReveal && Date.now() < cachedReveal.expiresAt) {
      targetUrl = cachedReveal.url;
    } else {
      const revealOnce = async (): Promise<string> => {
        onStatus('resolving_transfer', 'Contacting LewdZone transfer gate...');
        const startRes = await fetchJson<TransferStartResponse>(GO_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: LEWDZONE_BASE_URL,
            Referer: `${LEWDZONE_BASE_URL}/go/`,
          },
          data: JSON.stringify({ action: 'start', token }),
        });
        const start = startRes.data;
        if (!start.ok || start.captcha || !start.ticket) {
          throw new Error(
            start.captcha
              ? 'Mirror requested human CAPTCHA verification at LewdZone transfer gate.'
              : start.error || 'LewdZone transfer gate could not start this mirror.'
          );
        }

        const waitSec = Math.max(1, Number(start.wait ?? 9));
        for (let s = waitSec + 1; s > 0; s--) {
          onStatus('waiting_transfer', `Waiting for ${mirror.hostLabel} link (${s}s)...`);
          await sleep(1000);
        }

        for (let attempt = 0; attempt <= 4; attempt++) {
          const rev = await fetchJson<TransferRevealResponse>(GO_API_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: LEWDZONE_BASE_URL,
              Referer: `${LEWDZONE_BASE_URL}/go/`,
            },
            data: JSON.stringify({ action: 'reveal', token, ticket: start.ticket }),
          });
          if (rev.data.ok && rev.data.url) {
            return sanitizeRevealedUrl(rev.data.url);
          }
          if (rev.data.retry_in && attempt < 4) {
            await sleep((Number(rev.data.retry_in) + 1) * 1000);
            continue;
          }
          throw new Error(rev.data.error || 'Could not reveal destination mirror URL.');
        }
        throw new Error('Could not reveal destination mirror URL.');
      };

      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          targetUrl = await revealOnce();
          break;
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err);
          if (!isTransferRateLimit(msg) || attempt >= 2) throw err;
          onStatus('waiting_transfer', 'LewdZone transfer rate limit — waiting before retry...');
          await sleep((attempt === 0 ? 60 : 150) * 1000);
        }
      }
      if (!targetUrl) {
        throw lastErr instanceof Error ? lastErr : new Error('Could not reveal destination mirror URL.');
      }
      revealCache.set(token, { url: targetUrl, expiresAt: Date.now() + 30 * 60 * 1000 });
    }
  }

  if (!targetUrl) {
    throw new Error('Mirror does not contain a valid URL.');
  }

  const host = mirror.host.toLowerCase();
  // Direct archive links need no resolution — but ONLY when no host
  // plugin matches. Plugin file-page URLs often end in .zip (FileKnot
  // pages do), and treating those as direct streams downloads the
  // interstitial HTML and saves it as a fake archive.
  if (!findHostPlugin(targetUrl, host) && /\.(apk|apks|xapk|zip)(\?|#|$)/i.test(targetUrl)) {
    return { url: targetUrl };
  }
  const pluginCtx: HostContext = {
    httpRequest,
    getSecret: async (key) => {
      const r = await SecureStorage.getSecret({ key }).catch(() => ({ value: null }));
      return r.value;
    },
    onStatus,
    sleep,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
  };
  return resolveViaHostPlugin(targetUrl, host, mirror.hostLabel, pluginCtx);
}

async function queueMirrorDownload(game: GameDetail, mirror: MirrorLink): Promise<DownloadTask> {
  const tempId = `resolving-${game.slug}-${Date.now()}`;
  const tempTask: DownloadTask = {
    id: tempId,
    gameSlug: game.slug,
    gameTitle: game.title,
    gameVersion: game.version || '',
    gameCover: game.coverUrl || '',
    gameEngine: game.engine || '',
    gameDeveloper: game.developer || '',
    platform: mirror.platform,
    variant: mirror.variant || '',
    host: mirror.host,
    stage: 'resolving_transfer',
    stageMessage: `Preparing ${mirror.hostLabel || mirror.host}...`,
    progress: 0,
    downloadedBytes: 0,
    totalBytes: game.expectedSizeBytes || 0,
    speedBytesPerSec: 0,
    attemptsLog: [`Selected ${mirror.hostLabel || mirror.host} (${mirror.platform})`],
    startedAt: Date.now(),
  };

  transientResolvingTasks.set(tempId, tempTask);
  broadcastDownloads();

  await persistPendingMeta({
    slug: game.slug,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    coverUrl: game.coverUrl,
    version: game.version,
    tags: game.tags.map((t) => t.label),
  });

  const updateStage = (stage: DownloadTask['stage'], stageMessage: string) => {
    const cur = transientResolvingTasks.get(tempId);
    if (!cur) return;
    cur.stage = stage;
    cur.stageMessage = stageMessage;
    cur.attemptsLog.push(stageMessage);
    broadcastDownloads();
  };

  try {
    const resolved = await resolveTransferLinkForAndroid(mirror, updateStage);
    const settings = await loadSettings();
    const { task } = await AndroidGames.startDownload({
      gameSlug: game.slug,
      gameTitle: game.title,
      gameVersion: game.version || '',
      gameCover: game.coverUrl || '',
      gameEngine: game.engine || '',
      gameDeveloper: game.developer || '',
      platform: mirror.platform,
      variant: mirror.variant || '',
      host: mirror.host,
      url: resolved.url,
      cookieHeader: resolved.cookieHeader,
      headers: resolved.headers,
      fileName: resolved.fileName,
      totalBytes: resolved.totalBytes,
      expectedHash: resolved.expectedHash,
      expectedGameBytes: game.expectedSizeBytes,
      megaUrl: resolved.megaUrl,
      maxConcurrentDownloads: settings.maxConcurrentDownloads,
    });
    transientResolvingTasks.delete(tempId);
    broadcastDownloads();
    return task;
  } catch (err) {
    transientResolvingTasks.delete(tempId);
    const message = err instanceof Error ? err.message : String(err);
    await setMirrorHealth(mirror, /404|removed|expired/i.test(message) ? 'dead' : 'failed', message);
    broadcastDownloads();
    throw err;
  }
}

// ── Backup-parity helpers 2: detail fetch, extra installs, updates ──────

async function fetchGameDetailFull(slug: string): Promise<GameDetail> {
  const baseUrl = `${LEWDZONE_BASE_URL}/game/${encodeURIComponent(slug)}/`;
  const html = await fetchHtml(baseUrl);
  let detail = parseGameDetailHtml(html, slug, baseUrl);
  if (cachedAuth.isAuthenticated) {
    try {
      const params = new URLSearchParams({ slug });
      const mh = await fetchJson<unknown>(`${LEWDZONE_BASE_URL}/api/lz/more-hosts?${params.toString()}`);
      if (mh.ok) {
        const unlocked = parsePlatformsPayload(mh.data);
        if (unlocked.length > 0) {
          detail = {
            ...detail,
            mirrors: mergeMirrorLists(detail.mirrors, unlocked),
            lockedMirrorsCount: 0,
            lockedMirrorsSummary: undefined,
          };
        }
      }
    } catch {
      // keep official mirrors if /api/lz/more-hosts fails
    }
  }
  return detail;
}

function inferHostSlug(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    if (h.includes('pixeldrain')) return 'pixeldrain';
    if (h.includes('gofile')) return 'gofile';
    if (h.includes('anonzip')) return 'anonzip';
    if (h.includes('catbox')) return 'catbox';
    if (h.includes('fileknot')) return 'fileknot';
    if (h.includes('transfaze')) return 'transfaze';
    if (h.includes('mega')) return 'mega';
    if (h.includes('mediafire')) return 'mediafire';
    if (h.includes('drive.google')) return 'drive';
    return h.split('.')[0] || 'external';
  } catch {
    return 'external';
  }
}

function waitForTaskDone(id: string): Promise<DownloadTask | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const task = downloadTasks.get(id);
      if (!task || ['completed', 'failed', 'cancelled'].includes(task.stage)) {
        resolve(task ?? null);
        return;
      }
      if (Date.now() - started > 30 * 60 * 1000) {
        resolve(task);
        return;
      }
      setTimeout(tick, 400);
    };
    tick();
  });
}

/**
 * Extra-content installer (backup modInstaller semantics, minus the
 * removed interactive Safe Download View): resolves the extra through
 * its host plugin, downloads programmatically, then places it —
 * Ren'Py loose files into `game/`, walkthrough docs into
 * `Walkthroughs/`, archives extracted and merged into the game
 * folder, anything else into `Extras/`.
 */
async function installExtraImpl(
  slug: string,
  extra: ExtraLink
): Promise<{ ok: boolean; installedPath?: string; message: string }> {
  const map = await loadLibraryMap().catch(() => null);
  const game = map?.[slug];
  if (!game || !(await isDirPath(game.installDir))) {
    return { ok: false, message: 'Install the base game into your Library first before auto-installing mods or walkthroughs.' };
  }
  const settings = await loadSettings().catch(() => null);
  const dlRoot =
    settings?.downloadsDir && !settings.downloadsDir.startsWith('app-sandbox')
      ? settings.downloadsDir
      : await invoke<string>('download_dir').catch(() => '');
  const stageDir = joinPath(dlRoot, `${slug}-extras`);
  await mkdir(stageDir, { recursive: true });

  try {
    const hostSlug = inferHostSlug(extra.url);
    let streamUrl = extra.url;
    let headers: Record<string, string> | undefined;
    let fileNameHint: string | undefined;
    let expectedHash: ResolvedStream['expectedHash'];
    const plugin = findHostPlugin(extra.url, hostSlug);
    if (plugin) {
      const resolved = await plugin.resolve(extra.url, {
        httpRequest,
        getSecret: async (key) => {
          const r = await SecureStorage.getSecret({ key }).catch(() => ({ value: null }));
          return r.value;
        },
        onStatus: (_stage, msg) => {
          console.warn('[lz extra]', msg);
        },
        sleep,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      });
      streamUrl = resolved.url;
      headers = { ...(resolved.headers || {}) };
      if (resolved.cookieHeader && !headers.Cookie) headers.Cookie = resolved.cookieHeader;
      fileNameHint = resolved.fileName;
      expectedHash = resolved.expectedHash;
    } else if (/mega|mediafire|drive\.google/i.test(extra.url)) {
      return {
        ok: false,
        message: 'This extra host needs interactive download, which LZ Launcher does not support — download it manually and place it in the game folder.',
      };
    }

    const urlBase = (() => {
      try {
        return decodeURIComponent(streamUrl.split(/[?#]/)[0].split(/[\\/]/).pop() || '');
      } catch {
        return '';
      }
    })();
    const fileName = sanitizeFileName(fileNameHint || urlBase || `${extra.category || 'extra'}.zip`);
    const downloadedPath = joinPath(stageDir, fileName);
    await invoke('download_file', {
      id: `extra-${slug}-${Date.now()}`,
      url: streamUrl,
      destPath: downloadedPath,
      headers: headers ?? null,
      expectedSha256: expectedHash?.algorithm === 'sha256' ? expectedHash.hex : null,
      expectedMd5: expectedHash?.algorithm === 'md5' ? expectedHash.hex : null,
      speedLimitKbps: settings?.speedLimitKBps || null,
      expectedSizeBytes: null,
    });

    const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
    const isRenPy = (game.engine || '').toLowerCase().includes('ren') || (await isDirPath(joinPath(game.installDir, 'game')));

    if (isRenPy && ['.rpa', '.rpy', '.rpyc'].includes(ext)) {
      const targetDir = joinPath(game.installDir, 'game');
      await mkdir(targetDir, { recursive: true });
      const dst = joinPath(targetDir, fileName);
      await writeFile(dst, await readFile(downloadedPath));
      await remove(downloadedPath).catch(() => undefined);
      return { ok: true, installedPath: dst, message: `Installed Ren'Py mod to game/${fileName}` };
    }

    if (['.pdf', '.txt', '.rtf', '.md', '.html', '.htm', '.docx'].includes(ext)) {
      const targetDir = joinPath(game.installDir, 'Walkthroughs');
      await mkdir(targetDir, { recursive: true });
      const dst = joinPath(targetDir, fileName);
      await writeFile(dst, await readFile(downloadedPath));
      await remove(downloadedPath).catch(() => undefined);
      void openPath(dst).catch(() => undefined);
      return { ok: true, installedPath: dst, message: `Saved walkthrough to Walkthroughs/${fileName}` };
    }

    if (['.zip', '.rar', '.7z', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.001'].includes(ext)) {
      const tempExtract = joinPath(stageDir, `extract-${Date.now()}`);
      await invoke('extract_zip', { archivePath: downloadedPath, destDir: tempExtract });
      const topEntries = await readDir(tempExtract).catch(() => []);
      const topNames = topEntries.map((e) => e.name);
      const hasLooseRenPyFiles =
        isRenPy && !topNames.includes('game') && topEntries.some((e) => /\.(?:rpa|rpy|rpyc)$/i.test(e.name));
      const destDir = hasLooseRenPyFiles
        ? joinPath(game.installDir, 'game')
        : extra.category === 'walkthrough'
          ? joinPath(game.installDir, 'Walkthroughs')
          : game.installDir;
      await copyTree(tempExtract, destDir);
      await remove(tempExtract, { recursive: true }).catch(() => undefined);
      await remove(downloadedPath).catch(() => undefined);
      return { ok: true, installedPath: destDir, message: `Extracted & installed ${extra.label} into ${destDir.split(/[\\/]/).pop()}/` };
    }

    const fallbackDir = joinPath(game.installDir, 'Extras');
    await mkdir(fallbackDir, { recursive: true });
    const dst = joinPath(fallbackDir, fileName);
    await writeFile(dst, await readFile(downloadedPath));
    await remove(downloadedPath).catch(() => undefined);
    return { ok: true, installedPath: dst, message: `Saved to Extras/${fileName}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to install extra file.' };
  }
}

async function checkUpdatesImpl(): Promise<{
  checked: number;
  updatesFound: number;
  convertibleFound: number;
  updatedSlugs: string[];
}> {
  const map = await loadLibraryMap().catch(() => ({} as Record<string, LibraryGame>));
  let checked = 0;
  let updatesFound = 0;
  const updatedSlugs: string[] = [];
  for (const game of Object.values(map)) {
    if (!game.slug || game.slug.startsWith('local-')) continue;
    try {
      const detail = await fetchGameDetailFull(game.slug);
      checked++;
      const latest = (detail.version || '').trim();
      if (latest && game.installedVersion && latest !== game.installedVersion) {
        game.latestKnownVersion = latest;
        game.hasUpdate = true;
        updatesFound++;
        updatedSlugs.push(game.slug);
      } else if (latest) {
        game.latestKnownVersion = latest;
        game.hasUpdate = false;
      }
      map[game.slug] = game;
    } catch {
      // keep the entry untouched on fetch failure
    }
  }
  await saveLibraryMap(map).catch(() => undefined);
  return { checked, updatesFound, convertibleFound: 0, updatedSlugs };
}


// ── Bridge Registration ──────────────────────────────────────────────────

/**
 * Boss key (backup semantics): cover blur ON (persisted), notify the
 * shell, then hide to tray when minimize-to-tray is set, else minimize.
 * The tray is created by the Taurifier runtime when built with a tray.
 */
async function triggerBossKeyAction(): Promise<void> {
  const cur = await loadSettings();
  if (!cur.sfwBlurCovers) {
    await saveJson(SETTINGS_KEY, { ...cur, sfwBlurCovers: true });
  }
  emit('bossKey', true);
  try {
    const win = getCurrentWindow();
    if (cur.minimizeToTray) {
      await win.hide();
    } else {
      await win.minimize();
    }
  } catch {
    // Window already gone — nothing to hide.
  }
}

// ── System accent colorization (device-themed, ported from NH Reader) ─────
// The OS accent (Rust `system_accent` command) replaces the fixed accent
// choices: shades are derived per resolved theme and written as inline
// CSS vars on <html>, overriding the platform palette blocks. Recomputed
// when data-theme flips (system light/dark) and re-read on window focus
// so changing the OS accent while the app runs is picked up.

function platformId(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const hay = `${platform} ${ua}`;
  if (/android/i.test(hay)) return 'android';
  if (/iphone|ipad|ipod/i.test(hay)) return 'ios';
  if (/mac/i.test(hay)) return 'darwin';
  if (/win/i.test(hay)) return 'win32';
  return 'linux';
}

type Rgb = { r: number; g: number; b: number };

function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}
function rgbToHex({ r, g, b }: Rgb): string {
  const p = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`;
}
function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}
function luminance({ r, g, b }: Rgb): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = luminance(a) >= luminance(b) ? [luminance(a), luminance(b)] : [luminance(b), luminance(a)];
  return (hi + 0.05) / (lo + 0.05);
}

let systemAccentHex: string | null = null;

// Synchronous cache of the last-read system accent (per theme — the
// OS accent shade itself varies light/dark): applied at install
// before the async Rust read resolves, so reloads/launches never flash
// a stale or stylesheet color first.
function accentCacheKey(light: boolean): string {
  return `lz.system-accent.${light ? 'light' : 'dark'}.v1`;
}
function cachedAccentHex(light: boolean): string | null {
  try {
    const v = window.localStorage.getItem(accentCacheKey(light));
    return v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
  } catch {
    return null;
  }
}
function storeAccentHex(hex: string, light: boolean): void {
  try {
    window.localStorage.setItem(accentCacheKey(light), hex);
  } catch {
    // storage unavailable — live reads still apply
  }
}

interface AccentShades {
  accent: string;
  hover: string;
  deep: string;
  text: string;
  soft: string;
  onAccent: string;
}

function deriveAccentShades(base: Rgb, light: boolean): AccentShades {
  const white: Rgb = { r: 255, g: 255, b: 255 };
  const black: Rgb = { r: 0, g: 0, b: 0 };
  let accent: Rgb;
  let hover: Rgb;
  let deep: Rgb;
  let text: Rgb;
  let softAlpha: number;
  // The OS accent is used as-is in both themes (the system keys already
  // carry theme-appropriate values; re-read on every theme flip/focus —
  // see refreshSystemAccent). Only hover/deep derivatives and a
  // contrast-safe text shade are computed.
  if (light) {
    accent = base;
    hover = mixRgb(base, white, 0.1);
    deep = mixRgb(base, black, 0.14);
    text = base;
    // Accent-as-text must stay readable on the light window (#F3F3F3):
    // darken stepwise until it clears 3.5:1.
    const bg: Rgb = { r: 243, g: 243, b: 243 };
    let guard = 0;
    while (contrast(text, bg) < 3.5 && guard++ < 8) text = mixRgb(text, black, 0.12);
    softAlpha = 0.1;
  } else {
    accent = base;
    hover = mixRgb(base, white, 0.1);
    deep = mixRgb(base, black, 0.12);
    text = base;
    const bg: Rgb = { r: 32, g: 32, b: 32 };
    let guard = 0;
    while (contrast(text, bg) < 3.5 && guard++ < 8) text = mixRgb(text, white, 0.12);
    softAlpha = 0.16;
  }
  const onAccent = contrast(accent, white) >= contrast(accent, black) ? '#ffffff' : '#000000';
  return {
    accent: rgbToHex(accent),
    hover: rgbToHex(hover),
    deep: rgbToHex(deep),
    text: rgbToHex(text),
    soft: `rgba(${base.r}, ${base.g}, ${base.b}, ${softAlpha})`,
    onAccent,
  };
}

function applySystemAccent(): void {
  if (!systemAccentHex) return;
  const base = hexToRgb(systemAccentHex);
  if (!base) return;
  const light = document.documentElement.dataset.theme === 'light';
  const shades = deriveAccentShades(base, light);
  const root = document.documentElement.style;
  root.setProperty('--color-accent', shades.accent, 'important');
  root.setProperty('--color-accent-hover', shades.hover, 'important');
  root.setProperty('--color-accent-deep', shades.deep, 'important');
  root.setProperty('--color-accent-text', shades.text, 'important');
  root.setProperty('--color-accent-soft', shades.soft, 'important');
  root.setProperty('--color-on-accent', shades.onAccent, 'important');
}

interface SystemColorsReply {
  background: string;
  foreground: string;
}

// Whole-palette derivation from the system anchors (Windows
// UISettings Background/Foreground via Rust; other platforms use the
// CSS Canvas/CanvasText keywords, which resolve to the same anchors
// in their native webviews). Mix percentages mirror _tokens.scss.
function sysColorsCacheKey(light: boolean): string {
  return `lz.syscolors.${light ? 'light' : 'dark'}.v1`;
}

function applySystemPalette(bgHex: string, fgHex: string, light: boolean): void {
  const bg = hexToRgb(bgHex);
  const fg = hexToRgb(fgHex);
  if (!bg || !fg) return;
  const root = document.documentElement.style;
  const set = (name: string, value: string) => root.setProperty(name, value, 'important');
  const mix = (t: number) => rgbToHex(mixRgb(bg, fg, t));
  set('--color-bg', rgbToHex(bg));
  set('--color-bg-raised', mix(light ? 0.04 : 0.08));
  set('--color-surface', mix(light ? 0 : 0.12));
  set('--color-surface-hover', mix(light ? 0.05 : 0.16));
  set('--color-surface-active', mix(light ? 0.09 : 0.2));
  set('--color-text', rgbToHex(fg));
  set('--color-text-muted', mix(0.72));
  set('--color-text-subtle', mix(0.52));
  set('--color-text-disabled', mix(0.36));
  set('--color-border', `rgba(${fg.r}, ${fg.g}, ${fg.b}, 0.1)`);
  set('--color-border-strong', `rgba(${fg.r}, ${fg.g}, ${fg.b}, 0.22)`);
  set('--frame-from', mix(light ? 0.12 : 0.06));
  set('--frame-to', rgbToHex(bg));
}

function cachedSystemColors(light: boolean): SystemColorsReply | null {
  try {
    const raw = window.localStorage.getItem(sysColorsCacheKey(light));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SystemColorsReply;
    return parsed && /^#[0-9a-f]{6}$/i.test(parsed.background) && /^#[0-9a-f]{6}$/i.test(parsed.foreground)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

async function refreshSystemAccent(): Promise<void> {
  const light = document.documentElement.dataset.theme === 'light';
  const hex = await invoke<string | null>('system_accent', { light }).catch(() => null);
  if (hex && /^#[0-9a-f]{6}$/i.test(hex)) {
    systemAccentHex = hex.toLowerCase();
    storeAccentHex(systemAccentHex, light);
    applySystemAccent();
  }
  const colors = await invoke<SystemColorsReply | null>('system_colors', { light }).catch(() => null);
  if (colors && /^#[0-9a-f]{6}$/i.test(colors.background) && /^#[0-9a-f]{6}$/i.test(colors.foreground)) {
    applySystemPalette(colors.background, colors.foreground, light);
    try {
      window.localStorage.setItem(sysColorsCacheKey(light), JSON.stringify(colors));
    } catch {
      // storage unavailable — live reads still apply
    }
  }
}

function initSystemAccent(): void {
  const plat = document.documentElement.dataset.platform;
  if (!plat || plat === 'tauri' || plat === 'web') {
    document.documentElement.dataset.platform = platformId();
  }
  const light = document.documentElement.dataset.theme === 'light';
  systemAccentHex = cachedAccentHex(light);
  if (systemAccentHex) applySystemAccent();
  const cachedColors = cachedSystemColors(light);
  if (cachedColors) applySystemPalette(cachedColors.background, cachedColors.foreground, light);
  void refreshSystemAccent();
  // Theme flips change the OS accent values themselves (Windows DWM
  // keys, macOS dark variants), so re-read from the system on every
  // data-theme change rather than reusing the previous theme's read.
  let themeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    if (themeRefreshTimer) clearTimeout(themeRefreshTimer);
    themeRefreshTimer = setTimeout(() => void refreshSystemAccent(), 60);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  void getCurrentWindow()
    .onFocusChanged(({ payload: focused }) => {
      if (focused) void refreshSystemAccent();
    })
    .catch(() => undefined);
}

let bridgeInstalled = false;

export function installCapacitorBridge(): boolean {
  if (bridgeInstalled) return true;
  if (!Capacitor.isNativePlatform() || window.desktop) return false;
  bridgeInstalled = true;

  const platform = Capacitor.getPlatform();
  document.documentElement.dataset.platform = platform;
  initSystemAccent();

  void loadJson<LewdZoneAuthState>(AUTH_CACHE_KEY, cachedAuth).then((saved) => {
    cachedAuth = saved;
    void refreshAuthState();
  });
  void loadJson<Record<string, MirrorHealthRecord>>(HEALTH_CACHE_KEY, {}).then((saved) => {
    mirrorHealthCache = saved;
  });
  void AndroidGames.listDownloads()
    .then(({ tasks }: { tasks: DownloadTask[] }) => {
      nativeTasksCache = tasks;
      broadcastDownloads();
    })
    .catch(() => undefined);
  // Persistence restore: SQLite API cache hydrate, download sidecars
  // (interrupted downloads requeue/resume), library scan from disk.
  void (async () => {
    await hydrateMemCache();
    await restoreDownloads();
    await scanConfiguredFolders();
  })().catch(() => undefined);

  void App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) {
      window.history.back();
    } else {
      void App.minimizeApp();
    }
  });

  // Boss key (backup fixed accelerator). Registration failure (taken
  // by another app) is non-fatal — the in-app trigger still works.
  void registerGlobalShortcut('CommandOrControl+Shift+B', () => {
    void triggerBossKeyAction();
  }).catch(() => undefined);

  void App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) return;
    void (async () => {
      const pending = [...pendingInstallBySlug.values()];
      for (const item of pending) {
        if (!item.packageName) continue;
        const { installed } = await AndroidGames.isInstalled({ packageName: item.packageName }).catch(
          () => ({ installed: false })
        );
        if (installed) {
          pendingInstallBySlug.delete(item.slug);
          await recordInstalledGame(item.slug, item.packageName);
        }
      }
    })();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  void AndroidGames.addListener('downloadsUpdated', (payload: any) => {
    nativeTasksCache = payload.tasks || [];
    broadcastDownloads();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  void AndroidGames.addListener('downloadCompleted', (payload: any) => {
    void (async () => {
      if (!payload.apkPath) return;
      const existing = pendingInstallBySlug.get(payload.task.gameSlug);
      await persistPendingMeta({
        slug: payload.task.gameSlug,
        title: existing?.title || payload.task.gameTitle || payload.task.gameSlug,
        developer: existing?.developer || payload.task.gameDeveloper || 'LewdZone',
        engine: existing?.engine || payload.task.gameEngine || 'Android APK',
        coverUrl: existing?.coverUrl || payload.task.gameCover || '',
        version: existing?.version || payload.task.gameVersion || '',
        tags: existing?.tags || [],
        packageName: payload.packageName,
      });
      const installRes = await AndroidGames.installApk({
        apkPath: payload.apkPath,
        apkPaths: payload.apkPaths,
        slug: payload.task.gameSlug,
      }).catch(() => null);
      if (installRes?.packageName) {
        const meta = pendingInstallBySlug.get(payload.task.gameSlug);
        if (meta) {
          meta.packageName = installRes.packageName;
          await persistPendingMeta(meta);
        }
      }
    })();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  void AndroidGames.addListener('installResult', (payload: any) => {
    if (payload.ok && payload.slug && payload.packageName) {
      pendingInstallBySlug.delete(payload.slug);
      void recordInstalledGame(payload.slug, payload.packageName);
    }
  });

  const getStorePathRef = async (ref: string, defaultPrefix: string): Promise<string> => {
    const trimmed = (ref || '').trim();
    if (!trimmed) return '';
    let p: string;
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
      p = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed).pathname;
    } else if (trimmed.startsWith('/')) {
      p = trimmed;
    } else {
      p = `${defaultPrefix}${trimmed.split('/').map(encodeURIComponent).join('/')}`;
    }
    return p.endsWith('/') ? p : `${p}/`;
  };

  // The update found by the most recent check, held for installUpdate
  // so the banner's Install button acts on exactly what was checked.
  let pendingAppUpdate: Update | null = null;

  const bridge: DesktopBridge = {
    app: {
      getInfo: async () => {
        const info = await App.getInfo().catch(() => null);
        return {
          name: info?.name || 'LZ Launcher',
          version: info?.version || '0.0.0',
          electron: '',
          chrome: '',
          node: '',
          platform,
          windowControls: 'custom',
          isPackaged: true,
        };
      },
      openExternal: async (url: string) => {
        try {
          await Browser.open({ url });
          return true;
        } catch {
          return false;
        }
      },
      quit: async () => {
        await App.exitApp();
      },
      checkForUpdate: async () => {
        try {
          const update = await checkUpdater();
          if (!update) return null;
          pendingAppUpdate = update;
          return { version: update.version, notes: update.body ?? '', date: update.date ?? '' };
        } catch {
          return null;
        }
      },
      installUpdate: async (onProgress?: (percent: number) => void) => {
        try {
          if (!pendingAppUpdate) {
            pendingAppUpdate = await checkUpdater();
            if (!pendingAppUpdate) return false;
          }
          // deb/rpm installs have no signed updater artifact (the
          // bundler only signs AppImage/NSIS/DMG payloads): send the
          // user to the release page to install the new package there.
          const layout = await invoke<string>('install_layout').catch(() => 'portable');
          if (layout === 'package') {
            await openUrl(
              `https://github.com/HELIX-Origin-Dev/LZ-Launcher/releases/tag/v${pendingAppUpdate.version}`,
            ).catch(() => undefined);
            return false;
          }
          let downloaded = 0;
          let total = 0;
          await pendingAppUpdate.downloadAndInstall((event) => {
            if (event.event === 'Started') {
              total = event.data.contentLength ?? 0;
            } else if (event.event === 'Progress') {
              downloaded += event.data.chunkLength;
              onProgress?.(total > 0 ? Math.round((downloaded / total) * 100) : 0);
            }
          });
          await invoke('relaunch_app').catch(() => undefined);
          return true;
        } catch {
          return false;
        }
      },
      notifyUpdate: async (version: string) => {
        try {
          let granted = await isPermissionGranted();
          if (!granted) granted = (await requestPermission()) === 'granted';
          if (!granted) return;
          sendNotification({
            title: 'LZ Launcher update available',
            body: `Version ${version} is ready to install.`,
          });
        } catch {
          // Notifications are best-effort; the in-app banner still shows.
        }
      },
    },

    window: {
      minimize: async () => {
        await getCurrentWindow().minimize();
      },
      maximize: async () => {
        await getCurrentWindow().toggleMaximize();
      },
      close: async () => {
        await getCurrentWindow().close();
      },
      isMaximized: async () => getCurrentWindow().isMaximized(),
      openWebGame: async (title: string, url: string) => {
        await SafeBrowser.openBrowser({ url, title, closeOnDownload: false });
      },
      openFolder: async (folderPath?: string) => {
        if (folderPath) await openPath(folderPath);
      },
      pickDirectory: async () => {
        const picked = await openDialog({ directory: true, multiple: false });
        return typeof picked === 'string' ? picked : null;
      },
      pickExecutable: async () => {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: 'Executable', extensions: ['exe', 'bat', 'cmd', 'sh', 'AppImage'] }],
        });
        return typeof picked === 'string' ? picked : null;
      },
    },

    store: {
      getHome: async (forceRefresh = false) => {
        const key = 'home';
        if (!forceRefresh) {
          const hit = memGet<Awaited<ReturnType<DesktopBridge['store']['getHome']>>>(key);
          if (hit) return hit;
        }
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/`);
        const rails = parseHomeRailsHtml(html);
        const data = {
          featured: parseHomeFeaturedHtml(html, rails.popular),
          popular: rails.popular.slice(0, 12),
          recentlyUpdated: rails.recentlyUpdated.slice(0, 12),
          newGames: rails.newGames.slice(0, 12),
          topRated: rails.topRated.slice(0, 12),
          completed: rails.completed.slice(0, 12),
          discordUrl: parseSiteDiscordUrl(html),
        };
        memSet(key, data, 5 * 60 * 1000);
        return data;
      },
      getCatalog: async (query) => {
        const { page, url } = buildCatalogUrl(query);
        const key = `catalog:${url}`;
        const hit = memGet<ReturnType<typeof parseCatalogHtml>>(key);
        if (hit) return hit;
        const html = await fetchHtml(url);
        const res = parseCatalogHtml(html, page);
        memSet(key, res, 10 * 60 * 1000);
        return res;
      },
      getFeedPage: async (req) => {
        const page = Math.max(1, Math.floor(req.page || 1));
        const pageSize = Math.max(1, Math.min(64, Math.floor(req.pageSize || 8)));
        const query = req.query ?? {};
        const start = (page - 1) * pageSize;
        const end = page * pageSize;
        const seen = new Set<string>();
        const pool: ReturnType<typeof parseCatalogHtml>['games'] = [];
        let upstreamPage = 1;
        let totalUpstreamPages = 1;
        let upstreamPerPage = 24;
        let title = 'Browse Catalog';
        let fetchedUpstreamPages = 0;
        while (pool.length < end && upstreamPage <= totalUpstreamPages && fetchedUpstreamPages < 4) {
          const { url } = buildCatalogUrl({ ...query, page: upstreamPage });
          const cacheKey = `catalog:${url}`;
          let res = !req.forceRefresh ? memGet<ReturnType<typeof parseCatalogHtml>>(cacheKey) : null;
          if (!res) {
            const html = await fetchHtml(url);
            res = parseCatalogHtml(html, upstreamPage);
            memSet(cacheKey, res, 10 * 60 * 1000);
            fetchedUpstreamPages += 1;
          }
          totalUpstreamPages = Math.max(totalUpstreamPages, res.totalPages || upstreamPage);
          if (res.games.length > 0) upstreamPerPage = res.games.length;
          if (res.title) title = res.title;
          if (res.games.length === 0) break;
          for (const g of res.games) {
            if (!g.slug || seen.has(g.slug)) continue;
            seen.add(g.slug);
            pool.push(g);
          }
          upstreamPage += 1;
        }
        const games = pool.slice(start, end);
        const exhausted = upstreamPage > totalUpstreamPages;
        const hasNext = pool.length > end || !exhausted;
        const totalPages = exhausted
          ? Math.max(1, Math.ceil(pool.length / pageSize))
          : Math.max(page + (hasNext ? 1 : 0), Math.ceil((totalUpstreamPages * upstreamPerPage) / pageSize));
        return { games, page, pageSize, totalPages, hasNext, title, fetchedUpstreamPages };
      },
      getGameDetail: async (slug, forceRefresh = false, version) => {
        const ver = (version || '').trim();
        const key = `game:${slug}:${ver || 'latest'}:${cachedAuth.isAuthenticated ? cachedAuth.user?.id : 'guest'}`;
        if (!forceRefresh) {
          const hit = memGet<GameDetail>(key);
          if (hit) return hit;
        }
        const baseUrl = `${LEWDZONE_BASE_URL}/game/${encodeURIComponent(slug)}/`;
        const url = ver ? `${baseUrl}?ver=${encodeURIComponent(ver)}` : baseUrl;
        const html = await fetchHtml(url);
        let detail = parseGameDetailHtml(html, slug, url);
        if (cachedAuth.isAuthenticated) {
          try {
            const params = new URLSearchParams({ slug });
            if (ver) params.set('ver', ver);
            const mh = await fetchJson<unknown>(`${LEWDZONE_BASE_URL}/api/lz/more-hosts?${params.toString()}`);
            if (mh.ok) {
              const unlocked = parsePlatformsPayload(mh.data);
              if (unlocked.length > 0) {
                detail = {
                  ...detail,
                  mirrors: mergeMirrorLists(detail.mirrors, unlocked),
                  lockedMirrorsCount: 0,
                  lockedMirrorsSummary: undefined,
                };
              }
            }
          } catch {
            // keep official mirrors if /api/lz/more-hosts fails
          }
        }
        memSet(key, detail, 10 * 60 * 1000);
        return detail;
      },
      getTags: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<TagItem[]>('tags');
          if (hit) return hit;
        }
        try {
          const html = await fetchHtml(`${LEWDZONE_BASE_URL}/game-genres/`);
          const tags = parseCatalogTagsHtml(html);
          if (tags.length > 0) {
            memSet('tags', tags, 30 * 60 * 1000);
            return tags;
          }
        } catch {
          // fallback below
        }
        return CURATED_TAGS;
      },
      searchQuick: async (query) => {
        const q = query.trim();
        if (q.length < 2) return [];
        const res = await fetchJson<{
          games?: Array<{
            id?: number;
            title?: string;
            slug?: string;
            cover?: string;
            coverThumb?: string;
            engine?: string;
            developer?: string;
          }>;
        }>(`${LEWDZONE_BASE_URL}/api/search?q=${encodeURIComponent(q)}`);
        if (!res.ok) return [];
        return (res.data.games || [])
          .filter((g) => g?.slug && g?.title)
          .slice(0, 10)
          .map(
            (g): QuickSearchItem => ({
              id: Number(g.id || 0),
              title: String(g.title),
              slug: String(g.slug),
              coverUrl: resolveLewdZoneUrl(g.coverThumb || g.cover || ''),
              engine: String(g.engine || ''),
              developer: String(g.developer || ''),
            })
          );
      },
      getVersionNotes: async (slug, versionId) => {
        if (!slug || !versionId) return '';
        const res = await fetchJson<{ html?: string }>(
          `${LEWDZONE_BASE_URL}/api/lz/version-notes?slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(String(versionId))}`
        );
        if (!res.ok) return '';
        return String(res.data.html || '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/on[a-z]+\s*=\s*(['"]).*?\1/gi, '');
      },
      getGameStats: async (slug) => {
        if (!slug) return null;
        const res = await fetchJson<{
          game?: { ratingAvg?: number; ratingCount?: number; viewCount?: number; versions?: number };
          stats?: { downloads?: { total?: number; last30?: number } };
        }>(`${LEWDZONE_BASE_URL}/api/lz/game-stats?slug=${encodeURIComponent(slug)}`);
        if (!res.ok) return null;
        return {
          ratingAvg: Number(res.data.game?.ratingAvg || 0),
          ratingCount: Number(res.data.game?.ratingCount || 0),
          viewCount: Number(res.data.game?.viewCount || 0),
          versionsCount: Number(res.data.game?.versions || 0),
          downloadsTotal: Number(res.data.stats?.downloads?.total || 0),
          downloadsLast30: Number(res.data.stats?.downloads?.last30 || 0),
        };
      },
      getGameComments: async (gameId) => {
        if (!gameId || gameId <= 0) return { comments: [], totalCount: 0 };
        const res = await fetchJson<{
          comments?: Array<{
            id?: number;
            body?: string;
            score?: number;
            pinned?: boolean;
            createdAt?: string;
            moreReplies?: number;
            replies?: unknown[];
            user?: { username?: string; displayName?: string | null };
          }>;
          totalCount?: number;
        }>(`${LEWDZONE_BASE_URL}/api/comments?gameId=${encodeURIComponent(String(gameId))}&limit=12`);
        if (!res.ok) return { comments: [], totalCount: 0 };
        const comments = (res.data.comments || []).map((c) => ({
          id: Number(c.id || 0),
          body: String(c.body || ''),
          score: Number(c.score || 0),
          username: String(c.user?.displayName || c.user?.username || 'Member'),
          createdAt: String(c.createdAt || ''),
          pinned: Boolean(c.pinned),
          repliesCount: Number(c.moreReplies || 0) + (Array.isArray(c.replies) ? c.replies.length : 0),
        }));
        return { comments, totalCount: Number(res.data.totalCount ?? comments.length) };
      },
      getDevelopers: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseDevelopersHtml>>('developers');
          if (hit) return hit;
        }
        const data = parseDevelopersHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/developers/`));
        memSet('developers', data, 30 * 60 * 1000);
        return data;
      },
      getBlogPosts: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseBlogHtml>>('blog');
          if (hit) return hit;
        }
        const data = parseBlogHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/blog/`));
        memSet('blog', data, 30 * 60 * 1000);
        return data;
      },
      getAzGames: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseAzGamesHtml>>('az');
          if (hit) return hit;
        }
        const data = parseAzGamesHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/a-z-games/`));
        memSet('az', data, 60 * 60 * 1000);
        return data;
      },
      getLeaderboard: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseLeaderboardHtml>>('leaderboard');
          if (hit) return hit;
        }
        const data = parseLeaderboardHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/leaderboard/`));
        memSet('leaderboard', data, 10 * 60 * 1000);
        return data;
      },
      getCommunityLists: async (forceRefresh = false) => {
        if (!forceRefresh) {
          const hit = memGet<ReturnType<typeof parseProfileListsHtml>>('lists');
          if (hit) return hit;
        }
        const data = parseProfileListsHtml(await fetchHtml(`${LEWDZONE_BASE_URL}/lists/`));
        memSet('lists', data, 30 * 60 * 1000);
        return data;
      },
      getListGames: async (listRef) => {
        const p = await getStorePathRef(listRef, '/lists/').catch(() => '');
        if (!p) return [];
        return parseProfileCollectionHtml(await fetchHtml(`${LEWDZONE_BASE_URL}${p}`));
      },
      getDeveloperGames: async (devRef) => {
        const p = await getStorePathRef(devRef, '/developer/').catch(() => '');
        if (!p) return [];
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}${p}`);
        const games = parseProfileCollectionHtml(html);
        return games.length > 0 ? games : parseCatalogHtml(html, 1).games;
      },
      getBlogPost: async (postRef) => {
        const p = await getStorePathRef(postRef, '/').catch(() => '');
        if (!p) return null;
        const slug = p.split('/').filter(Boolean).pop() || '';
        return parseBlogPostHtml(await fetchHtml(`${LEWDZONE_BASE_URL}${p}`), slug, `${LEWDZONE_BASE_URL}${p}`);
      },
      clearCache: async () => {
        const keys = [...memCache.keys()];
        memCache.clear();
        for (const key of keys) {
          await invoke('cache_delete', { key: 'lz.pref.' + MEMCACHE_PREFIX + key }).catch(() => undefined);
        }
        await invoke('cache_delete', { key: 'lz.pref.' + MEMCACHE_INDEX_KEY }).catch(() => undefined);
      },
      getCacheStats: async () => ({
        entries: memCache.size,
        bytes: [...memCache.values()].reduce((sum, v) => sum + JSON.stringify(v).length, 0),
      }),
    },

    auth: {
      getState: async () => cachedAuth,
      refresh: refreshAuthState,
      loginWithWindow: async () => {
        // Visible native sign-in window on the site's own login page:
        // the user picks Google / Discord / password there themselves;
        // we harvest the resulting LewdZone session cookies (own
        // profile only — never the system browser's).
        const ok = await loginViaWindow().catch(() => false);
        if (!ok) {
          throw new Error('Sign-in window closed before authentication completed.');
        }
        return refreshAuthState();
      },
      syncFavorites: async () => {
        // Baseline-based two-way sync: changes since the last synced
        // state propagate in their direction of change — deletions
        // included (unfavorite locally → push the removal; unfavorite
        // remotely → pull it). Conflicts (both sides changed since
        // baseline, differently) resolve local-wins and are counted.
        // First sync (no baseline) falls back to union merge.
        const BASELINE_KEY = 'sync.favorites.baseline.v1';
        const baseline = await loadJson<Record<string, boolean>>(BASELINE_KEY, {});
        const games = Object.values(await loadLibraryMap().catch(() => ({} as Record<string, LibraryGame>)));
        const withIds = games.filter((g) => g.postId && g.postId > 0);
        const state = await window.desktop?.auth
          .getGameStates(withIds.map((g) => g.postId as number))
          .catch(() => null);
        const remoteFavs: Record<number, boolean> = (state?.favorites as Record<number, boolean>) || {};
        let pushed = 0;
        let pulled = 0;
        let conflicts = 0;
        const nextBaseline: Record<string, boolean> = {};
        const localById = new Map<number, LibraryGame>();
        for (const g of withIds) localById.set(g.postId as number, g);

        const ids = new Set<number>([
          ...withIds.map((g) => g.postId as number),
          ...Object.keys(baseline).map((k) => Number(k)).filter((n) => Number.isFinite(n)),
        ]);
        for (const id of ids) {
          const game = localById.get(id);
          const local = game ? Boolean(game.favorite) : false;
          const remote = Boolean(remoteFavs[id]);
          const base = baseline[String(id)] as boolean | undefined;
          let finalState = local;
          if (base === undefined) {
            // First sync for this game: union merge.
            if (local && !remote) {
              await window.desktop?.auth.toggleFavorite(id);
              pushed++;
              finalState = true;
            } else if (remote && !local) {
              if (game) await window.desktop?.library.toggleFavorite(game.slug);
              pulled++;
              finalState = true;
            } else {
              finalState = local;
            }
          } else {
            const localChanged = local !== base;
            const remoteChanged = remote !== base;
            if (localChanged && !remoteChanged) {
              await window.desktop?.auth.toggleFavorite(id);
              pushed++;
              finalState = local;
            } else if (remoteChanged && !localChanged) {
              if (game && Boolean(game.favorite) !== remote) {
                await window.desktop?.library.toggleFavorite(game.slug);
              }
              pulled++;
              finalState = remote;
            } else if (localChanged && remoteChanged && local !== remote) {
              conflicts++;
              await window.desktop?.auth.toggleFavorite(id);
              pushed++;
              finalState = local;
            } else {
              finalState = local;
            }
          }
          nextBaseline[String(id)] = finalState;
        }
        await saveJson(BASELINE_KEY, nextBaseline).catch(() => undefined);
        return { pushed, pulled, conflicts };
      },
      loginWithCredentials: async (usernameOrEmail, password) => {
        const identifier = usernameOrEmail.trim();
        if (!identifier || !password) {
          throw new Error('Username/email and password are required.');
        }
        const csrfRes = await fetchJson<{ csrfToken?: string }>(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
          headers: { 'Cache-Control': 'no-cache' },
        });
        const csrfVal = csrfRes.data?.csrfToken || '';
        if (!csrfRes.ok || !csrfVal) {
          throw new Error('Could not initialize LewdZone sign-in.');
        }
        const form = new URLSearchParams({
          email: identifier,
          password,
          csrfToken: csrfVal,
          callbackUrl: `${LEWDZONE_BASE_URL}/`,
          json: 'true',
        });
        const postRes = await httpRequest(`${LEWDZONE_BASE_URL}/api/auth/callback/credentials`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Auth-Return-Redirect': '1',
            Origin: LEWDZONE_BASE_URL,
            Referer: `${LEWDZONE_BASE_URL}/login/`,
          },
          data: form.toString(),
        });
        if (postRes.status >= 400) {
          throw new Error(`Sign-in failed (HTTP ${postRes.status}).`);
        }
        let nextState = await refreshAuthState();
        if (!nextState.isAuthenticated) {
          // Credential POST alone didn't establish a session (human
          // verification / cookie binding): fall back to the visible
          // sign-in window and harvest its cookies into the session.
          const viaWindow = await loginViaWindow().catch(() => false);
          if (viaWindow) nextState = await refreshAuthState();
          if (!nextState.isAuthenticated) {
            throw new Error('Invalid credentials or human verification required.');
          }
        }
        const hintName = getUsername(identifier);
        if (nextState.user && hintName && nextState.user.name === 'LewdZone Member') {
          await setAuthState({ ...nextState, user: { ...nextState.user, name: hintName } });
        }
        if (nextState.user?.id && hintName) {
          await SecureStorage.setSecret({
            key: SLOT_AUTH_HINT,
            value: JSON.stringify({ userId: nextState.user.id, lastUsername: hintName }),
          }).catch(() => undefined);
        }
        return cachedAuth;
      },
      logout: async () => {
        try {
          const csrfRes = await fetchJson<{ csrfToken?: string }>(`${LEWDZONE_BASE_URL}/api/auth/csrf`, {
            headers: { 'Cache-Control': 'no-cache' },
          });
          if (csrfRes.data?.csrfToken) {
            await httpRequest(`${LEWDZONE_BASE_URL}/api/auth/signout`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Origin: LEWDZONE_BASE_URL,
              },
              data: new URLSearchParams({
                csrfToken: csrfRes.data.csrfToken,
                callbackUrl: `${LEWDZONE_BASE_URL}/`,
                json: 'true',
              }).toString(),
            });
          }
        } catch {
          // ignore network errors during logout
        }
        await SafeBrowser.clearCookies().catch(() => undefined);
        await setAuthState({ isAuthenticated: false, user: null });
        return cachedAuth;
      },
      reportBrokenLink: async (payload) => {
        if (!cachedAuth.isAuthenticated) {
          return { ok: false, message: 'Sign in to your LewdZone account to submit broken link reports.' };
        }
        const res = await fetchJson<{ error?: string; message?: string }>(`${LEWDZONE_BASE_URL}/api/link-reports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
          data: JSON.stringify(payload),
        });
        if (res.status === 409) {
          return { ok: true, message: res.data.message || 'This mirror issue was already reported recently.' };
        }
        if (!res.ok) {
          return { ok: false, message: res.data.error || res.data.message || `Report failed (HTTP ${res.status}).` };
        }
        return { ok: true, message: res.data.message || 'Broken link report submitted. Thank you!' };
      },
      getGameStates: async (gameIds): Promise<LewdZoneGameUserState> => {
        const cleanIds = [...new Set(gameIds.filter((n) => Number.isFinite(n) && n > 0))];
        if (cleanIds.length === 0 || !cachedAuth.isAuthenticated) {
          return { favorites: {}, shelves: {} };
        }
        const res = await fetchJson<{ favorites?: number[]; shelves?: Record<string, string> }>(
          `${LEWDZONE_BASE_URL}/api/user/game-state?ids=${cleanIds.join(',')}`,
          { headers: { 'Cache-Control': 'no-cache' } }
        );
        if (!res.ok) return { favorites: {}, shelves: {} };
        const favorites: Record<number, boolean> = {};
        for (const id of res.data.favorites || []) favorites[Number(id)] = true;
        const shelves: Record<number, string> = {};
        for (const [k, v] of Object.entries(res.data.shelves || {})) shelves[Number(k)] = String(v);
        return { favorites, shelves };
      },
      toggleFavorite: async (gameId) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to manage remote favorites.');
        }
        const res = await fetchJson<{ is_favorited?: boolean }>(`${LEWDZONE_BASE_URL}/api/favorites/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
          data: JSON.stringify({ game_id: gameId }),
        });
        if (!res.ok) throw new Error(`LewdZone favorites API returned HTTP ${res.status}.`);
        return { ok: true, isFavorited: Boolean(res.data?.is_favorited) };
      },
      getProfileCollection: async (kind) => {
        if (!cachedAuth.isAuthenticated) return [];
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/profile/${kind}/`);
        return parseProfileCollectionHtml(html);
      },
      getProfileLists: async (): Promise<ProfileListItem[]> => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to view your lists.');
        }
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/profile/lists/`);
        return parseProfileListsHtml(html);
      },
      submitGameComment: async (gameId, body) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to comment.');
        }
        const res = await fetchJson<{ held?: boolean; message?: string; error?: string; comment?: { id?: number } }>(
          `${LEWDZONE_BASE_URL}/api/comments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: JSON.stringify({ body: body.trim(), gameId }),
          }
        );
        if (!res.ok) {
          throw new Error(res.data.message || res.data.error || `Comment failed (HTTP ${res.status}).`);
        }
        return {
          held: Boolean(res.data.held),
          message: res.data.message,
          commentId: res.data.comment?.id ? Number(res.data.comment.id) : undefined,
        };
      },
      getGameReviews: async (gameId) => {
        const res = await fetchJson<{
          overview?: { average?: number; totalCount?: number };
          reviewCount?: number;
          userRating?: number | null;
        }>(`${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`, {
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) throw new Error(`Could not load reviews (HTTP ${res.status}).`);
        const rating = Number(res.data.userRating);
        return {
          average: Number(res.data.overview?.average || 0),
          totalCount: Number(res.data.overview?.totalCount || 0),
          reviewCount: Number(res.data.reviewCount || 0),
          userRating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
        };
      },
      submitGameReview: async (gameId, score, review) => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to review games.');
        }
        const payload: { score: number; review?: string } = { score };
        if (review?.trim()) payload.review = review.trim();
        const res = await fetchJson<{ message?: string; error?: string; userRating?: number }>(
          `${LEWDZONE_BASE_URL}/api/games/${gameId}/reviews`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: JSON.stringify(payload),
          }
        );
        if (!res.ok) {
          throw new Error(res.data.message || res.data.error || `Review failed (HTTP ${res.status}).`);
        }
        return {
          userRating: Number(res.data.userRating || score),
          message: res.data.message,
        };
      },
      getRequests: async (status: GameRequestStatus, sort: 'votes' | 'new' = 'votes'): Promise<GameRequestItem[]> => {
        const query = new URLSearchParams();
        if (status !== 'open') query.set('status', status);
        if (sort === 'new') query.set('sort', 'new');
        const suffix = query.toString();
        const html = await fetchHtml(`${LEWDZONE_BASE_URL}/requests/${suffix ? `?${suffix}` : ''}`);
        return parseGameRequestsHtml(html, status);
      },
      getRequestUserState: async (requestIds): Promise<GameRequestUserState> => {
        const ids = [...new Set(requestIds.filter((id) => Number.isInteger(id) && id > 0))];
        if (!cachedAuth.isAuthenticated) return { signedIn: false, voted: [], mine: [] };
        if (ids.length === 0) return { signedIn: true, voted: [], mine: [] };
        const res = await fetchJson<{ signedIn?: boolean; voted?: number[]; mine?: number[] }>(
          `${LEWDZONE_BASE_URL}/api/requests/me?ids=${encodeURIComponent(ids.join(','))}`
        );
        if (!res.ok) return { signedIn: true, voted: [], mine: [] };
        return {
          signedIn: Boolean(res.data.signedIn),
          voted: res.data.voted || [],
          mine: res.data.mine || [],
        };
      },
      voteForRequest: async (requestId): Promise<GameRequestVoteResult> => {
        if (!cachedAuth.isAuthenticated) {
          throw new Error('Sign in to your LewdZone account to vote for requests.');
        }
        const res = await fetchJson<{ voted?: boolean; votes?: number; error?: string; message?: string }>(
          `${LEWDZONE_BASE_URL}/api/requests/${requestId}/vote`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: LEWDZONE_BASE_URL },
            data: '{}',
          }
        );
        if (!res.ok || typeof res.data.voted !== 'boolean' || typeof res.data.votes !== 'number') {
          throw new Error(res.data.message || res.data.error || `Vote failed (HTTP ${res.status}).`);
        }
        return { voted: res.data.voted, votes: res.data.votes };
      },
      getNotifications: async (limit = 20): Promise<{ notifications: LewdZoneNotification[]; unreadCount: number }> => {
        if (!cachedAuth.isAuthenticated) return { notifications: [], unreadCount: 0 };
        const res = await fetchJson<{
          unreadCount?: number;
          notifications?: Array<{
            id?: number;
            title?: string;
            message?: string;
            body?: string;
            url?: string;
            href?: string;
            isRead?: boolean;
            createdAt?: string;
          }>;
        }>(`${LEWDZONE_BASE_URL}/api/notifications?limit=${encodeURIComponent(String(limit))}`);
        if (!res.ok) return { notifications: [], unreadCount: 0 };
        const notifications: LewdZoneNotification[] = (res.data.notifications || []).map((n) => ({
          id: Number(n.id || 0),
          title: n.title ? String(n.title) : undefined,
          message: n.message ? String(n.message) : n.body ? String(n.body) : undefined,
          url: n.url || n.href || undefined,
          isRead: Boolean(n.isRead),
          createdAt: String(n.createdAt || ''),
        }));
        return {
          notifications,
          unreadCount: Number(res.data.unreadCount ?? notifications.filter((n) => !n.isRead).length),
        };
      },
      markNotificationsRead: async () => {
        if (!cachedAuth.isAuthenticated) return;
        await httpRequest(`${LEWDZONE_BASE_URL}/api/notifications/mark-read`, {
          method: 'POST',
          headers: { Origin: LEWDZONE_BASE_URL },
        }).catch(() => undefined);
      },
      onStateChanged: subscribe<LewdZoneAuthState>('authChanged'),
    },

    downloads: {
      list: async () => {
        const res = await AndroidGames.listDownloads().catch(() => ({ tasks: [] as DownloadTask[] }));
        nativeTasksCache = res.tasks;
        return mergedDownloadTasks();
      },
      smartInstall: async (game, preferredPlatform = 'android', variant) => {
        const settings = await loadSettings();
        const ranked = rankAndroidMirrors(game.mirrors, preferredPlatform, settings.mirrorPriority, variant);
        if (ranked.length === 0) {
          throw new Error(`No ${preferredPlatform} mirrors are available for this build on Android.`);
        }
        let lastErr: unknown;
        for (const candidate of ranked) {
          try {
            return await queueMirrorDownload(game, candidate);
          } catch (err) {
            lastErr = err;
          }
        }
        throw lastErr instanceof Error ? lastErr : new Error('All Android mirrors failed.');
      },
      installExtra: async (slug, extra: ExtraLink) => installExtraImpl(slug, extra),
      installMirror: async (game, mirror) => queueMirrorDownload(game, mirror),
      installSplitGroup: async (game, mirrors) => {
        if (mirrors.length === 0) throw new Error('No mirror parts selected.');
        let lastTask: DownloadTask | undefined;
        for (const mirror of mirrors) {
          lastTask = await queueMirrorDownload(game, mirror);
          const done = await waitForTaskDone(lastTask.id);
          if (!done || done.stage === 'failed') {
            throw new Error(`Split part ${mirror.variant || mirror.hostLabel || mirror.host} failed: ${downloadTasks.get(lastTask.id)?.error || 'unknown error'}`);
          }
        }
        return lastTask!;
      },
      pause: async (taskId) => {
        await AndroidGames.pauseDownload({ taskId });
      },
      resume: async (taskId) => {
        await AndroidGames.resumeDownload({ taskId });
      },
      reorder: async (taskId, direction) => {
        const ids = [...downloadTasks.keys()];
        const i = ids.indexOf(taskId);
        if (i < 0) return;
        const j = direction === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        const entries = ids.map((id) => [id, downloadTasks.get(id)!] as const);
        downloadTasks.clear();
        for (const [k, v] of entries) downloadTasks.set(k, v);
        const qi = downloadQueue.indexOf(taskId);
        const qj = direction === 'up' ? qi - 1 : qi + 1;
        if (qi >= 0 && qj >= 0 && qj < downloadQueue.length) {
          [downloadQueue[qi], downloadQueue[qj]] = [downloadQueue[qj], downloadQueue[qi]];
        }
        fireDownloadsUpdated();
      },
      cancel: async (taskId) => {
        await AndroidGames.cancelDownload({ taskId });
      },
      remove: async (taskId) => {
        await AndroidGames.removeDownload({ taskId });
      },
      clearCompleted: async () => {
        await AndroidGames.clearCompleted();
      },
      getMirrorHealth: async () => ({ ...mirrorHealthCache }),
      onUpdated: subscribe<DownloadTask[]>('downloadsUpdated'),
    },

    library: {
      list: async () => {
        const map = await loadLibraryMap();
        return Object.values(map).sort((a, b) => b.installedAt - a.installedAt);
      },
      getRunning: async () => {
        await pruneRunningGames().catch(() => undefined);
        return [...runningGames.entries()].map(([slug, r]) => ({ slug, pid: r.pid, startedAt: r.startedAt }));
      },
      launch: async (slug) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return { ok: false, error: 'Game not found in library.' };
        await pruneRunningGames().catch(() => undefined);
        if (runningGames.has(slug)) return { ok: true };
        const target = game.executablePath || '';
        if (!target) return { ok: false, error: 'No executable is registered for this game.' };
        const isFsPath = /[\\/]/.test(target) || /^[a-zA-Z]:/.test(target);
        try {
          if (game.executableType === 'html' && isFsPath) {
            const url = 'file:///' + target.replace(/\\/g, '/');
            await invoke('open_web_window', { url, title: game.title }).catch(async () => {
              await openPath(target);
            });
          } else if (game.executableType === 'cg') {
            await openPath(game.installDir || target);
          } else if (game.executableType === 'apk' || game.executableType === 'dmg') {
            await openPath(target.replace(/[\\/][^\\/]*$/, ''));
          } else if (isFsPath && game.platform !== 'android') {
            const pid = await invoke<number>('launch_executable', { path: target });
            runningGames.set(slug, { pid, startedAt: Date.now() });
            emitRunningGames();
          } else {
            const launchRes = await AndroidGames.launchPackage({ packageName: target });
            if (!launchRes.ok) return launchRes;
            runningGames.set(slug, { startedAt: Date.now() });
            emitRunningGames();
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        game.lastPlayedAt = Date.now();
        map[slug] = game;
        await saveLibraryMap(map).catch(() => undefined);
        return { ok: true };
      },
      stop: async (slug) => {
        const r = runningGames.get(slug);
        if (!r) return;
        if (r.pid != null) await invoke('kill_pid', { pid: r.pid }).catch(() => undefined);
        runningGames.delete(slug);
        await accruePlaytime(slug, r.startedAt).catch(() => undefined);
        emitRunningGames();
      },
      toggleFavorite: async (slug) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.favorite = !game.favorite;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setExecutable: async (slug, exePath) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.executablePath = exePath;
        game.androidPackageName = exePath;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setCustomSaveDir: async (slug, saveDir) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.customSaveDir = saveDir;
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      setGameCollections: async (slug, collectionIds) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return null;
        game.collections = [...collectionIds];
        map[slug] = game;
        await saveLibraryMap(map);
        return game;
      },
      listCollections: loadCollections,
      createCollection: async (name, color = '#e11d48') => {
        const list = await loadCollections();
        const entry: LibraryCollection = {
          id: `col-${Date.now().toString(36)}`,
          name: name.trim() || 'Collection',
          color,
          createdAt: Date.now(),
        };
        const next = [...list, entry];
        await saveJson(COLLECTIONS_KEY, next);
        emit('collectionsUpdated', next);
        return entry;
      },
      deleteCollection: async (id) => {
        const list = await loadCollections();
        const next = list.filter((c) => c.id !== id);
        await saveJson(COLLECTIONS_KEY, next);
        emit('collectionsUpdated', next);
      },
      uninstall: async (slug, deleteFiles) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        const pkg = game?.androidPackageName || game?.executablePath || '';
        if (pkg) {
          await AndroidGames.uninstallPackage({ packageName: pkg, slug, deleteFiles });
        }
        delete map[slug];
        await saveLibraryMap(map);
      },
      addToLibrary: async (payload, collectionIds = []) => {
        const map = await loadLibraryMap();
        const existing = map[payload.slug];
        if (existing) return existing;
        const entry: LibraryGame = {
          slug: payload.slug,
          title: payload.title || payload.slug,
          developer: payload.developer || 'LewdZone',
          engine: payload.engine || '',
          coverUrl: payload.coverUrl || '',
          installedVersion: payload.version || '1.0',
          latestKnownVersion: payload.version || undefined,
          hasUpdate: false,
          managedByLauncher: false,
          installDir: '',
          executablePath: '',
          executableType: 'native',
          platform: (payload.platform as LibraryGame['platform']) || 'windows',
          diskSizeBytes: 0,
          installedAt: Date.now(),
          playtimeSeconds: 0,
          favorite: false,
          collections: [...collectionIds],
          tags: payload.tags || [],
        };
        map[payload.slug] = entry;
        await saveLibraryMap(map);
        await persistPendingMeta({
          slug: entry.slug,
          title: entry.title,
          developer: entry.developer,
          engine: entry.engine,
          coverUrl: entry.coverUrl,
          version: entry.installedVersion,
          tags: entry.tags,
        }).catch(() => undefined);
        return entry;
      },
      removeFromLibrary: async (slug) => {
        const map = await loadLibraryMap();
        const game = map[slug];
        if (!game) return;
        // Refuse to drop the catalog entry for a game that is actually
        // installed on disk — that path goes through uninstall.
        if (game.executablePath && (await exists(game.executablePath).catch(() => false))) {
          throw new Error('This game is installed on disk — use Uninstall from the Library to remove it.');
        }
        delete map[slug];
        await saveLibraryMap(map);
      },
      addAllToSteam: async () => {
        // Bulk itch-style integration: every installed game (real
        // executable on disk) gets a Steam shortcut tagged into the
        // "LewdZone" collection, plus grid artwork from its cover.
        const dirs = await invoke<string[]>('steam_userdata_dirs').catch(() => [] as string[]);
        if (!dirs.length) {
          return { ok: false, message: 'Steam userdata folder not found on this computer.', added: 0, skipped: 0 };
        }
        const map = await loadLibraryMap();
        const games = Object.values(map).filter((g) => {
          const exe = g.executablePath || '';
          return Boolean(exe) && !/\.(zip|rar|7z|cbz|apk|apks|xapk)$/i.test(exe) && g.executableType !== 'apk';
        });
        if (!games.length) {
          return { ok: false, message: 'No installed games with a launchable executable found.', added: 0, skipped: 0 };
        }
        // Parse each profile's shortcuts once, append all, write once.
        interface ProfileState { dir: string; configDir: string; gridDir: string; vdfPath: string; root: ReturnType<typeof parseShortcutsVdf>; dirty: boolean }
        const profiles: ProfileState[] = [];
        for (const dir of dirs) {
          try {
            const configDir = joinPath(dir, 'config');
            const vdfPath = joinPath(configDir, 'shortcuts.vdf');
            let root: ReturnType<typeof parseShortcutsVdf>;
            if (await exists(vdfPath)) {
              const raw = await readFile(vdfPath);
              root = parseShortcutsVdf(raw);
              await writeFile(`${vdfPath}.bak`, raw).catch(() => undefined);
            } else {
              root = new Map();
            }
            profiles.push({ dir, configDir, gridDir: joinPath(configDir, 'grid'), vdfPath, root, dirty: false });
          } catch {
            // Skip unreadable profiles; others still get the games.
          }
        }
        if (!profiles.length) {
          return { ok: false, message: 'No readable Steam profiles found.', added: 0, skipped: 0 };
        }
        let added = 0;
        let skipped = 0;
        for (const game of games) {
          const exe = game.executablePath || '';
          if (!(await exists(exe).catch(() => false))) {
            skipped++;
            continue;
          }
          const appid = steamShortcutAppId(exe, game.title);
          const cover =
            game.coverUrl && /^https?:\/\//i.test(game.coverUrl)
              ? await fetchSidecarImage(game.coverUrl).catch(() => null)
              : null;
          let gameAdded = false;
          for (const profile of profiles) {
            try {
              let iconPath = '';
              if (cover) {
                await mkdir(profile.gridDir, { recursive: true });
                iconPath = joinPath(profile.gridDir, `${appid}_icon.${cover.ext}`);
                await writeFile(iconPath, cover.data);
                await writeFile(joinPath(profile.gridDir, `${appid}p.${cover.ext}`), cover.data);
                await writeFile(joinPath(profile.gridDir, `${appid}.${cover.ext}`), cover.data);
                await writeFile(joinPath(profile.gridDir, `${appid}_hero.${cover.ext}`), cover.data);
              }
              const appended = appendShortcut(profile.root, {
                appName: game.title,
                exe,
                startDir: game.installDir || '',
                icon: cover ? iconPath : '',
                tag: 'LewdZone',
              });
              if (appended) {
                profile.dirty = true;
                gameAdded = true;
              }
            } catch {
              // Per-profile failures don't block the rest.
            }
          }
          if (gameAdded) added++;
          else skipped++;
        }
        for (const profile of profiles) {
          if (!profile.dirty) continue;
          try {
            await mkdir(profile.configDir, { recursive: true });
            await writeFile(profile.vdfPath + '.tmp', serializeShortcutsVdf(profile.root));
            await rename(profile.vdfPath + '.tmp', profile.vdfPath);
          } catch {
            // best effort per profile
          }
        }
        return {
          ok: added > 0,
          message:
            added > 0
              ? `Added ${added} game${added === 1 ? '' : 's'} to Steam (collection: LewdZone)${skipped ? ` · skipped ${skipped}` : ''}. Restart Steam to see them.`
              : 'All installed games are already in your Steam library.',
          added,
          skipped,
        };
      },
      importLocal: async (payload: ImportLocalPayload) => {
        const slug = `local-${Date.now().toString(36)}`;
        const entry: LibraryGame = {
          slug,
          title: payload.title,
          developer: payload.developer || 'Local Android App',
          engine: payload.engine || 'Android',
          coverUrl: '',
          installedVersion: payload.version || '1.0',
          managedByLauncher: false,
          installDir: payload.installDir,
          executablePath: payload.executablePath,
          executableType: 'apk',
          platform: 'android',
          androidPackageName: payload.executablePath,
          installedAt: Date.now(),
          playtimeSeconds: 0,
          favorite: false,
          collections: [],
          tags: [],
        };
        const map = await loadLibraryMap();
        map[slug] = entry;
        await saveLibraryMap(map);
        return entry;
      },
      updateAll: async () => {
        const res = await checkUpdatesImpl();
        let queued = 0;
        let skipped = 0;
        const settings = await loadSettings().catch(() => null);
        for (const slug of res.updatedSlugs) {
          try {
            const detail = await fetchGameDetailFull(slug);
            const map = await loadLibraryMap();
            const game = map[slug];
            const preferred = (game?.platform as MirrorPlatform) || 'windows';
            const ranked = rankAndroidMirrors(detail.mirrors || [], preferred, settings?.mirrorPriority || []);
            const mirror = ranked[0];
            if (!mirror) {
              skipped++;
              continue;
            }
            await backupGameSavesImpl(slug, 'Pre-update backup').catch(() => undefined);
            await queueMirrorDownload(detail, mirror);
            queued++;
          } catch {
            skipped++;
          }
        }
        return { checked: res.checked, updatesFound: res.updatesFound, convertibleFound: res.convertibleFound, queued, skipped };
      },
      detectSavePaths: async (slug) => {
        const map = await loadLibraryMap().catch(() => null);
        const game = map?.[slug];
        return game ? detectGameSavePaths(game) : [];
      },
      listSaveBackups: async (slug) => listSaveBackupsImpl(slug),
      backupSaves: async (slug, label) => backupGameSavesImpl(slug, label),
      restoreSaveBackup: async (slug, backupId) => restoreSaveBackupImpl(slug, backupId),
      deleteSaveBackup: async (slug, backupId) => deleteSaveBackupImpl(slug, backupId),
      checkRpgMakerRtp: async (slug) => checkRpgMakerRtpImpl(slug),
      checkUpdates: async () => checkUpdatesImpl(),
      onUpdated: subscribe<LibraryGame[]>('libraryUpdated'),
      onCollections: subscribe<LibraryCollection[]>('collectionsUpdated'),
      onRunning: subscribe('runningUpdated'),
    },

    system: {
      getHostOS: async () => {
        const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
        const p = typeof navigator !== 'undefined' ? navigator.platform : '';
        if (/android/i.test(ua)) return 'android' as const;
        if (/win/i.test(p)) return 'win32' as const;
        if (/mac/i.test(p)) return 'darwin' as const;
        if (/linux/i.test(p)) return 'linux' as const;
        return 'other' as const;
      },
      openHiddenAppsMenu: async (packageName?: string) => AndroidGames.openHiddenAppsMenu({ packageName }),
      getActiveLauncher: async () => AndroidGames.getActiveLauncher(),
    },

    settings: {
      get: loadSettings,
      update: async (patch) => {
        const current = await loadSettings();
        const next: AppSettings = { ...current, ...patch };
        await saveJson(SETTINGS_KEY, next);
        // Concurrency/speed changes apply immediately to queued work.
        if (patch.maxConcurrentDownloads !== undefined || patch.speedLimitKBps !== undefined) {
          pumpDownloadQueue();
        }
        return next;
      },
    },

    privacy: {
      hasPin: async () => {
        const { value } = await SecureStorage.getSecret({ key: SLOT_PIN }).catch(() => ({ value: null }));
        return Boolean(value);
      },
      setPin: async (pin) => {
        const clean = pin.trim();
        if (clean.length < 4) return false;
        const encoded = await hashPin(clean);
        await SecureStorage.setSecret({ key: SLOT_PIN, value: encoded });
        const settings = await loadSettings();
        await saveJson(SETTINGS_KEY, { ...settings, privacyPinEnabled: true });
        return true;
      },
      verifyPin: async (pin) => {
        const { value } = await SecureStorage.getSecret({ key: SLOT_PIN }).catch(() => ({ value: null }));
        if (!value) return false;
        return verifyStoredPin(pin.trim(), value);
      },
      clearPin: async () => {
        await SecureStorage.removeSecret({ key: SLOT_PIN });
        const settings = await loadSettings();
        await saveJson(SETTINGS_KEY, { ...settings, privacyPinEnabled: false });
      },
      triggerBossKey: triggerBossKeyAction,
      onBossKey: subscribe<boolean>('bossKey'),
      onLockRequested: subscribe<boolean>('lockRequested'),
    },

    vault: {
      getSummary: async (): Promise<HostVaultSummary> => {
        const [pd, gf, fk, tf] = await Promise.all([
          SecureStorage.getSecret({ key: SLOT_PIXELDRAIN }).catch(() => ({ value: null })),
          SecureStorage.getSecret({ key: SLOT_GOFILE }).catch(() => ({ value: null })),
          SecureStorage.getSecret({ key: SLOT_FILEKNOT }).catch(() => ({ value: null })),
          SecureStorage.getSecret({ key: SLOT_TRANSFAZE }).catch(() => ({ value: null })),
        ]);
        return {
          encryptionAvailable: true,
          configuredHosts: {
            pixeldrainApiKey: Boolean(pd.value),
            gofileToken: Boolean(gf.value),
            fileknotCookie: Boolean(fk.value),
            transfazeCookie: Boolean(tf.value),
          },
        };
      },
      setCredential: async (key, value) => {
        const slotMap: Record<string, string> = {
          pixeldrainApiKey: SLOT_PIXELDRAIN,
          gofileToken: SLOT_GOFILE,
          fileknotCookie: SLOT_FILEKNOT,
          transfazeCookie: SLOT_TRANSFAZE,
        };
        const slot = slotMap[key];
        if (slot && value.trim()) {
          await SecureStorage.setSecret({ key: slot, value: value.trim() });
        }
        return bridge.vault.getSummary();
      },
      clearCredential: async (key) => {
        const slotMap: Record<string, string> = {
          pixeldrainApiKey: SLOT_PIXELDRAIN,
          gofileToken: SLOT_GOFILE,
          fileknotCookie: SLOT_FILEKNOT,
          transfazeCookie: SLOT_TRANSFAZE,
        };
        const slot = slotMap[key];
        if (slot) {
          await SecureStorage.removeSecret({ key: slot });
        }
        return bridge.vault.getSummary();
      },
    },

  };

  window.desktop = bridge;
  void getHostMeta; // Keep host registry helper linked for mirror diagnostics
  return true;
}
