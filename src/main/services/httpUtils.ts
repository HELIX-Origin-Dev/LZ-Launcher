import path from 'node:path';
import { getPlatform } from '../platform';

/**
 * Shared HTTP helpers for site/host fetches.
 *
 * The desktop-Chrome UA base varies only by platform segment
 * (decided by the platform adapter id, never `process.platform`);
 * callers append the dynamic app identity (`lz-launcher/<version>`
 * from `app.getName()`/`app.getVersion()`) — never hardcode it.
 */
function chromeMajor(): string {
  const full = process.versions?.chrome || '136.0.0.0';
  return full.split('.')[0] || '136';
}

function platformUaSegment(): string {
  switch (getPlatform().id) {
    case 'macos':
      return 'Macintosh; Intel Mac OS X 10_15_7';
    case 'linux':
      return 'X11; Linux x86_64';
    case 'windows':
      return 'Windows NT 10.0; Win64; x64';
  }
}

export const DESKTOP_CHROME_USER_AGENT = `Mozilla/5.0 (${platformUaSegment()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor()}.0.0.0 Safari/537.36`;

export function cancellableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Cancelled'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function extractCookies(res: Response): string {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') {
    return getSetCookie
      .call(res.headers)
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
  }
  const single = res.headers.get('set-cookie');
  if (!single) return '';
  return single
    .split(/,(?=[^;]+?=)/)
    .map((c) => c.split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

export function hasAntiBotChallenge(res: Response, body: string): boolean {
  if (res.headers.get('cf-mitigated')) return true;
  if (res.status === 403 && /Just a moment|cf-turnstile|challenges\.cloudflare\.com/i.test(body)) {
    return true;
  }
  return /cf-turnstile|challenges\.cloudflare\.com\/turnstile|g-recaptcha|h-captcha|Are you a human/i.test(body);
}

export function sanitizeFileName(raw: string, fallback = 'download.zip'): string {
  // eslint-disable-next-line no-control-regex -- stripping C0 controls from filenames is the point
  const base = path.basename(raw || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return base || fallback;
}

export function parseContentDispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i);
  if (star) {
    try {
      return sanitizeFileName(decodeURIComponent(star[1].replace(/^["']|["']$/g, '')));
    } catch {
      return sanitizeFileName(star[1].replace(/^["']|["']$/g, ''));
    }
  }
  const regular = header.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
  return regular ? sanitizeFileName(regular[1]) : undefined;
}

// Reject classic fake-download malvertising trap extensions
const DANGEROUS_STANDALONE_EXTS = new Set(['.msi', '.scr', '.vbs', '.vbe', '.bat', '.cmd', '.ps1', '.iso', '.lnk']);

export function assertSafeDownloadArtifact(
  fileName: string,
  actualBytes: number,
  expectedGameBytes?: number
): void {
  const ext = path.extname(fileName).toLowerCase();
  if (DANGEROUS_STANDALONE_EXTS.has(ext)) {
    throw new Error(
      `Security block: Refused unexpected file type "${ext}" (${fileName}). This looks like a fake download redirect.`
    );
  }
  // Tiny standalone .exe when the game is listed as >50 MB is a classic ad-network trap
  if (ext === '.exe' && actualBytes > 0 && actualBytes < 10 * 1024 * 1024 && (expectedGameBytes || 0) > 50 * 1024 * 1024) {
    throw new Error(
      `Security block: Downloaded file "${fileName}" is a small executable (${Math.round(actualBytes / 1024)} KB) that does not match the expected game size.`
    );
  }
}
