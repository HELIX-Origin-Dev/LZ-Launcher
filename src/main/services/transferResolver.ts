import { cancellableSleep } from './httpUtils';
import { fetchWithLzSession, userAgent } from './authService';
import {
  decodeTransferToken,
  extractTokenFromHref,
  GO_API_URL,
  sanitizeRevealedUrl,
  type TransferResolveResult,
  type TransferRevealResponse,
  type TransferStartResponse,
  type TransferTokenPayload,
} from '../../shared/transfer';

export {
  decodeTransferToken,
  extractTokenFromHref,
  sanitizeRevealedUrl,
  type TransferResolveResult,
  type TransferRevealResponse,
  type TransferStartResponse,
  type TransferTokenPayload,
};

async function postGoApi<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const init: RequestInit = {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': userAgent(),
      Origin: 'https://lewdzone.com',
      Referer: 'https://lewdzone.com/go/',
    },
    body: JSON.stringify(body),
  };
  const res = await fetchWithLzSession(GO_API_URL, init);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`LewdZone transfer API returned non-JSON (HTTP ${res.status})`);
  }
}

/**
 * Revealed-URL cache per token. Every reveal counts against LewdZone's
 * per-IP "download pages opened" rate limit, so resolving the same
 * token twice in one run (multi-source probe, then sequential fallback,
 * retries after a restart) must never hit the server again while the
 * revealed URL is still fresh.
 */
const revealCache = new Map<string, { result: TransferResolveResult; expiresAt: number }>();
const REVEAL_CACHE_TTL_MS = 30 * 60 * 1000;

function isTransferRateLimit(message: string): boolean {
  return /too many download pages|rate.?limit|too many requests|wait a few minutes/i.test(message);
}

/**
 * Resolves a LewdZone `/go/#t=...` token directly via `POST /go/api.php`
 * without ever loading the ad-heavy `/go/` HTML or pop-under scripts.
 * Honors the server's exact `wait` timer and respects `captcha` flags.
 * On the server's per-IP rate limit ("wait a few minutes") it backs off
 * and retries instead of failing the download outright.
 */
export async function resolveTransferToken(
  token: string,
  options?: {
    signal?: AbortSignal;
    onCountdown?: (remainingSec: number, totalSec: number, host: string) => void;
  }
): Promise<TransferResolveResult> {
  const { signal, onCountdown } = options || {};
  const cached = revealCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.result;
  if (cached) revealCache.delete(token);

  const MAX_RATE_LIMIT_RETRIES = 2;
  for (let rateAttempt = 0; ; rateAttempt++) {
    try {
      const result = await resolveTransferTokenOnce(token, signal, onCountdown);
      if (!result.requiresInteractiveTransfer && result.url) {
        revealCache.set(token, { result, expiresAt: Date.now() + REVEAL_CACHE_TTL_MS });
      }
      return result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isTransferRateLimit(msg) || rateAttempt >= MAX_RATE_LIMIT_RETRIES) throw err;
      // Server asked for a few minutes: ride out the cooldown (60s, then
      // 150s) and retry the whole start/wait/reveal cycle once or twice
      // instead of failing every queued download on this IP.
      const remaining = Math.max(1, 10 - rateAttempt * 4);
      onCountdown?.(0, remaining, '');
      await cancellableSleep((rateAttempt === 0 ? 60 : 150) * 1000, signal);
    }
  }
}

async function resolveTransferTokenOnce(
  token: string,
  signal: AbortSignal | undefined,
  onCountdown:
    | ((remainingSec: number, totalSec: number, host: string) => void)
    | undefined
): Promise<TransferResolveResult> {
  const start = await postGoApi<TransferStartResponse>({ action: 'start', token }, signal);
  if (!start.ok) {
    throw new Error(start.error || 'LewdZone transfer API rejected this link.');
  }

  const host = (start.host || '').toLowerCase();
  const platform = (start.platform || '').toLowerCase();
  const version = start.version || '';
  const own = Boolean(start.own);

  // If the server ever enables a CAPTCHA on /go/, never attempt to bypass it:
  // signal caller to open the ad-blocked interactive modal instead.
  if (start.captcha) {
    return {
      url: '',
      host,
      platform,
      version,
      own,
      requiresInteractiveTransfer: true,
      transferPageUrl: `https://lewdzone.com/go/#t=${encodeURIComponent(token)}`,
    };
  }

  if (!start.ticket) {
    throw new Error('LewdZone transfer API did not return a reveal ticket.');
  }

  const waitSec = Math.max(1, Number(start.wait ?? 9));
  const totalSec = waitSec + 1;
  for (let remaining = totalSec; remaining > 0; remaining--) {
    onCountdown?.(remaining, totalSec, host);
    await cancellableSleep(1000, signal);
  }
  onCountdown?.(0, totalSec, host);

  const MAX_RETRIES = 4;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const rev = await postGoApi<TransferRevealResponse>(
      { action: 'reveal', token, ticket: start.ticket },
      signal
    );
    if (rev.ok && rev.url) {
      return {
        url: sanitizeRevealedUrl(rev.url),
        host,
        platform,
        version,
        own,
      };
    }
    if (rev.retry_in && attempt < MAX_RETRIES) {
      await cancellableSleep((Number(rev.retry_in) + 1) * 1000, signal);
      continue;
    }
    throw new Error(rev.error || 'Failed to reveal destination URL from LewdZone.');
  }

  throw new Error('Transfer link reveal timed out after retries.');
}
