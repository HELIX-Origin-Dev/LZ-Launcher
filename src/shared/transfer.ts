/**
 * Runtime-agnostic LewdZone `/go/#t=v1...` transfer token utilities.
 * Shared by the Electron main process and renderer.
 */

export interface TransferTokenPayload {
  u: string;
  h: string;
  p: string;
  r: string;
  g: number;
  w?: number;
}

export interface TransferStartResponse {
  ok: boolean;
  wait?: number;
  own?: number;
  captcha?: number;
  ticket?: string;
  host?: string;
  platform?: string;
  version?: string;
  game?: number;
  error?: string;
}

export interface TransferRevealResponse {
  ok: boolean;
  url?: string;
  retry_in?: number;
  error?: string;
}

export interface TransferResolveResult {
  url: string;
  host: string;
  platform: string;
  version: string;
  own: boolean;
  requiresInteractiveTransfer?: boolean;
  transferPageUrl?: string;
}

export const GO_API_URL = 'https://lewdzone.com/go/api.php';

function decodeBase64Utf8(paddedBase64: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(paddedBase64, 'base64').toString('utf8');
  }
  const binary = atob(paddedBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Decodes the unencrypted metadata payload from a `/go/#t=v1.<b64url>.<sig>` token.
 * Allows instant host/platform/version identification without calling `/go/api.php`.
 */
export function decodeTransferToken(token: string): TransferTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = decodeBase64Utf8(padded);
    return JSON.parse(json) as TransferTokenPayload;
  } catch {
    return null;
  }
}

/**
 * Extracts token from a `https://lewdzone.com/go/#t=...` URL.
 */
export function extractTokenFromHref(href: string): string | null {
  const m = href.match(/\/go\/#(?:[^&]*&)?t=([^&\s]+)/i);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * Fixes known bugs in URLs revealed by LewdZone's `/go/api.php`:
 * 1. Trailing `\r` / `\n` whitespace on many hosts
 * 2. Corrupted `\r/aff/<id>` affiliate suffix appended after MEGA decryption keys
 */
export function sanitizeRevealedUrl(raw: string): string {
  let cleaned = (raw || '').replace(/[\r\n]+.*$/s, '').trim();
  if (/^https?:\/\/(?:www\.)?mega\.nz\//i.test(cleaned)) {
    cleaned = cleaned.replace(/\/aff\/[A-Za-z0-9_-]+$/i, '');
  }
  return cleaned;
}
