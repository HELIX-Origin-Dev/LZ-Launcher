/**
 * Phase 1 of the Dual-Phase API Engine: `BrowserAPIEngine`.
 *
 * Operates a hidden, event-driven Chromium browser-session background service
 * bound to the app's persistent `persist:lz` session partition (same cookies,
 * TLS fingerprint, `Sec-Fetch-*` headers, and clearance as a real desktop
 * browser).
 *
 * Design guarantees:
 *  - **Zero polling:** stays completely idle until a real request arrives and
 *    reacts to window/navigation lifecycle events (`closed`,
 *    `render-process-gone`).
 *  - **Same-origin browser execution:** loads the target origin once lazily
 *    and executes `fetch()` inside that real browser context with
 *    `credentials: 'include'`.
 *  - **Clean lifecycle:** `dispose()` destroys the hidden window on app quit.
 */
import { BrowserWindow, type Session } from 'electron';
import log from './appLogger';

export interface BrowserResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

export interface BrowserRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface BrowserFetchTransport {
  request(url: string, init?: BrowserRequestOptions): Promise<BrowserResponse>;
  resetOrigin(): void;
  getStats(): { requests: number; originLoads: number; ready: boolean };
  dispose(): void;
}

export interface BrowserAPIEngineOptions {
  /** Base origin to bootstrap (e.g. `https://lewdzone.com`). */
  origin: string;
  /** Persistent Electron session carrying cookies and clearance. */
  session: Session;
  /** Optional log scope label. */
  label?: string;
}

function buildBrowserUserAgent(baseUa: string): string {
  return baseUa
    .replace(/\s+Electron\/[\d.]+/gi, '')
    .replace(/\s+LZ-?Launcher\/[\d.]+/gi, '')
    .trim();
}

export class BrowserAPIEngine implements BrowserFetchTransport {
  private readonly origin: string;
  private readonly session: Session;
  private readonly label: string;
  private readonly userAgent: string;

  private win: BrowserWindow | null = null;
  private ready = false;
  private initPromise: Promise<BrowserWindow> | null = null;
  private disposed = false;
  private requestCount = 0;
  private originLoadCount = 0;

  constructor(options: BrowserAPIEngineOptions) {
    this.origin = options.origin.replace(/\/+$/, '');
    this.session = options.session;
    this.label = options.label ?? 'lz-browser-api';
    this.userAgent = buildBrowserUserAgent(this.session.getUserAgent());
    this.session.setUserAgent(this.userAgent);
  }

  getStats(): { requests: number; originLoads: number; ready: boolean } {
    return {
      requests: this.requestCount,
      originLoads: this.originLoadCount,
      ready: this.ready && Boolean(this.win && !this.win.isDestroyed()),
    };
  }

  resetOrigin(): void {
    this.ready = false;
    this.initPromise = null;
  }

  private createHiddenWindow(): BrowserWindow {
    const win = new BrowserWindow({
      width: 1200,
      height: 800,
      show: false,
      paintWhenInitiallyHidden: false,
      skipTaskbar: true,
      webPreferences: {
        session: this.session,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        backgroundThrottling: false,
        images: false,
      },
    });

    win.webContents.setUserAgent(this.userAgent);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    win.on('closed', () => {
      if (this.win === win) {
        this.win = null;
        this.ready = false;
        this.initPromise = null;
      }
    });

    win.webContents.on('render-process-gone', (_event, details) => {
      log.warn(`[${this.label}] hidden browser renderer gone (${details.reason}) — will recreate on next request`);
      if (this.win === win) {
        this.ready = false;
        this.initPromise = null;
        if (!win.isDestroyed()) win.destroy();
        this.win = null;
      }
    });

    return win;
  }

  private async ensureOriginWindow(): Promise<BrowserWindow> {
    if (this.disposed) {
      throw new Error(`${this.label} engine has been disposed`);
    }
    if (this.ready && this.win && !this.win.isDestroyed()) {
      return this.win;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    const promise = (async () => {
      const win = this.win && !this.win.isDestroyed() ? this.win : this.createHiddenWindow();
      this.win = win;
      this.originLoadCount += 1;

      try {
        await win.loadURL(`${this.origin}/`, { userAgent: this.userAgent });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('ERR_ABORTED') && !win.webContents.getURL().startsWith(this.origin)) {
          this.ready = false;
          throw err;
        }
      }

      if (this.disposed || win.isDestroyed()) {
        throw new Error(`${this.label} window closed during init`);
      }
      this.ready = true;
      return win;
    })().finally(() => {
      this.initPromise = null;
    });

    this.initPromise = promise;
    return promise;
  }

  async request(url: string, init: BrowserRequestOptions = {}): Promise<BrowserResponse> {
    const win = await this.ensureOriginWindow();
    this.requestCount += 1;

    const method = (init.method ?? 'GET').toUpperCase();
    const safeHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) {
      const lower = k.toLowerCase();
      if (lower === 'user-agent' || lower === 'referer' || lower === 'origin' || lower === 'host') {
        continue;
      }
      safeHeaders[k] = v;
    }

    const payload = JSON.stringify({
      url,
      method,
      headers: safeHeaders,
      body: init.body ?? null,
    });

    const script = `
      (async () => {
        const req = ${payload};
        const opts = {
          method: req.method,
          credentials: 'include',
          headers: req.headers,
        };
        if (req.body !== null && req.method !== 'GET' && req.method !== 'HEAD') {
          opts.body = req.body;
        }
        const res = await fetch(req.url, opts);
        const body = await res.text();
        const headers = {};
        res.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        return {
          ok: res.ok,
          status: res.status,
          statusText: res.statusText || '',
          headers,
          body,
        };
      })()
    `;

    try {
      return (await win.webContents.executeJavaScript(script, true)) as BrowserResponse;
    } catch (err) {
      this.ready = false;
      throw err;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.ready = false;
    this.initPromise = null;
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
  }
}
