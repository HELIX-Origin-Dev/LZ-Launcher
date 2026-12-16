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
 * Resolves a LewdZone `/go/#t=...` token directly via `POST /go/api.php`
 * without ever loading the ad-heavy `/go/` HTML or pop-under scripts.
 * Honors the server's exact `wait` timer and respects `captcha` flags.
 */
export async function resolveTransferToken(
  token: string,
  options?: {
    signal?: AbortSignal;
    onCountdown?: (remainingSec: number, totalSec: number, host: string) => void;
  }
): Promise<TransferResolveResult> {
  const { signal, onCountdown } = options || {};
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
