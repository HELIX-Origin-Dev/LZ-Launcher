/**
 * Download-host provider plugin contract.
 *
 * Each host (pixeldrain, gofile, fileknot, transfaze, anonzip, mega,
 * catbox) is its own module implementing `resolve(url, ctx)` ->
 * direct stream. Provider-side changes (token endpoints, page flows)
 * are fixed in that host's file only; the download manager maps
 * mirrors to plugins by slug and never knows host internals.
 */
import type { DownloadTask } from '../../shared/types';

export interface HostHttpReply {
  status: number;
  url: string;
  text: string;
  headers: Record<string, string>;
}

export interface HostHttpInit {
  method?: string;
  headers?: Record<string, string>;
  data?: string;
  withLzSession?: boolean;
  followRedirects?: boolean;
}

export interface HostContext {
  httpRequest: (url: string, init?: HostHttpInit) => Promise<HostHttpReply>;
  getSecret: (key: string) => Promise<string | null>;
  onStatus: (stage: DownloadTask['stage'], msg: string) => void;
  sleep: (ms: number) => Promise<void>;
  userAgent: string;
}

export interface ResolvedStream {
  url: string;
  fileName?: string;
  cookieHeader?: string;
  headers?: Record<string, string>;
  totalBytes?: number;
  expectedHash?: { algorithm: 'sha256' | 'md5'; hex: string };
  /** MEGA links cannot be resolved to a plain HTTP stream; the bridge streams them via megajs instead. */
  megaUrl?: string;
}

export interface HostPlugin {
  slug: string;
  label: string;
  matches: (url: string, hostSlug: string) => boolean;
  resolve: (url: string, ctx: HostContext) => Promise<ResolvedStream>;
}

/** Join a raw Set-Cookie header into a Cookie request header value. */
export function extractResponseCookies(headers: Record<string, string>): string {
  const raw = headers['set-cookie'] || headers['Set-Cookie'] || '';
  if (!raw) return '';
  return raw
    .split(/,(?=[^;,=\s]+=[^;,]+)/g)
    .map((chunk) => chunk.split(';')[0].trim())
    .filter((pair) => pair.includes('='))
    .join('; ');
}

/** Cloudflare/Turnstile interstitial heuristic (status + markers). */
export function looksLikeBotGate(status: number, html: string): boolean {
  return status === 403 || status === 503 || /cf-turnstile|just a moment|g-recaptcha|hcaptcha/i.test(html);
}

export function isNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /404|not found|removed|expired/i.test(msg);
}
