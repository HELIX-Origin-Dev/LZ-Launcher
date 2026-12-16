import type { MirrorLink, MirrorPlatform } from '../../shared/types';
import { DEFAULT_MIRROR_PRIORITY, getHostMeta } from '../../shared/hosts';
import {
  cancellableSleep as sleep,
  extractCookies,
  hasAntiBotChallenge,
} from './httpUtils';
import { userAgent } from './authService';
import { getVaultCredential } from './credentialsVault';
import { getMirrorHealthFor } from './mirrorHealth';

export interface ResolvedStreamTarget {
  kind: 'http' | 'mega' | 'interactive';
  url: string;
  headers?: Record<string, string>;
  fileName?: string;
  totalBytes?: number;
  expectedHash?: { algorithm: 'sha256' | 'md5'; hex: string };
  reason?: string;
}

interface ResolveContext {
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
}

// --- 1. Pixeldrain ---
async function getPixeldrainAuthHeader(): Promise<Record<string, string>> {
  const apiKey = await getVaultCredential('pixeldrainApiKey');
  if (!apiKey) return {};
  const b64 = Buffer.from(`:${apiKey}`, 'utf8').toString('base64');
  return { Authorization: `Basic ${b64}` };
}

async function resolvePixeldrain(url: string, ctx: ResolveContext): Promise<ResolvedStreamTarget> {
  const m = url.match(/pixeldrain\.com\/(?:u|l)\/([A-Za-z0-9_-]+)/i);
  if (!m) {
    return { kind: 'interactive', url, reason: 'Unrecognized Pixeldrain URL format' };
  }
  const fileId = m[1];
  const authHeaders = await getPixeldrainAuthHeader();

  if (url.includes('/l/')) {
    const listRes = await fetch(`https://pixeldrain.com/api/list/${fileId}`, {
      signal: ctx.signal,
      headers: { 'User-Agent': userAgent(), ...authHeaders },
    });
    if (!listRes.ok) throw new Error(`Pixeldrain list unavailable (HTTP ${listRes.status})`);
    const listData = (await listRes.json()) as {
      files?: Array<{ id: string; name: string; size: number; hash_sha256?: string }>;
    };
    const first = listData.files?.[0];
    if (!first) throw new Error('Pixeldrain list is empty');
    return {
      kind: 'http',
      url: `https://pixeldrain.com/api/file/${first.id}?download`,
      headers: authHeaders,
      fileName: first.name,
      totalBytes: first.size,
      expectedHash: first.hash_sha256 ? { algorithm: 'sha256', hex: first.hash_sha256 } : undefined,
    };
  }

  ctx.onStatus?.('Checking Pixeldrain file metadata & SHA-256...');
  const infoRes = await fetch(`https://pixeldrain.com/api/file/${fileId}/info`, {
    signal: ctx.signal,
    headers: { 'User-Agent': userAgent(), ...authHeaders },
  });
  if (infoRes.status === 404) throw new Error('File removed or expired on Pixeldrain (404)');
  if (!infoRes.ok) throw new Error(`Pixeldrain API error (HTTP ${infoRes.status})`);

  const info = (await infoRes.json()) as {
    success?: boolean;
    name?: string;
    size?: number;
    hash_sha256?: string;
    can_download?: boolean;
    availability_message?: string;
    download_speed_limit?: number;
  };
  if (info.can_download === false) {
    throw new Error(info.availability_message || 'File is unavailable for download on Pixeldrain');
  }
  if (!authHeaders.Authorization && info.download_speed_limit && info.download_speed_limit > 0) {
    ctx.onStatus?.(
      `Pixeldrain daily free quota reached (throttled to ${Math.round(info.download_speed_limit / 1024)} KB/s)`
    );
  }

  return {
    kind: 'http',
    url: `https://pixeldrain.com/api/file/${fileId}?download`,
    headers: authHeaders,
    fileName: info.name,
    totalBytes: info.size,
    expectedHash: info.hash_sha256 ? { algorithm: 'sha256', hex: info.hash_sha256 } : undefined,
  };
}

// --- 2. Gofile ---
let cachedGofileWt: { value: string; expiresAt: number } | null = null;

async function getGofileWebsiteToken(signal?: AbortSignal): Promise<string> {
  if (cachedGofileWt && Date.now() < cachedGofileWt.expiresAt) {
    return cachedGofileWt.value;
  }
  try {
    const jsRes = await fetch('https://gofile.io/dist/js/config.js', {
      signal,
      headers: { 'User-Agent': userAgent() },
    });
    if (jsRes.ok) {
      const js = await jsRes.text();
      const m = js.match(/wt\s*[:=]\s*["']([^"']+)["']/);
      if (m) {
        cachedGofileWt = { value: m[1], expiresAt: Date.now() + 30 * 60 * 1000 };
        return m[1];
      }
    }
  } catch {
    // Fallback below
  }
  return '4fd6sg89d7s6';
}

async function resolveGofile(url: string, ctx: ResolveContext): Promise<ResolvedStreamTarget> {
  const m = url.match(/gofile\.io\/d\/([A-Za-z0-9_-]+)/i);
  if (!m) return { kind: 'interactive', url, reason: 'Unrecognized Gofile URL format' };
  const contentId = m[1];

  let token = await getVaultCredential('gofileToken');
  if (!token) {
    ctx.onStatus?.('Requesting anonymous Gofile guest session...');
    const accRes = await fetch('https://api.gofile.io/accounts', {
      method: 'POST',
      signal: ctx.signal,
      headers: { 'User-Agent': userAgent() },
    });
    if (!accRes.ok) throw new Error(`Gofile guest account API failed (HTTP ${accRes.status})`);
    const accJson = (await accRes.json()) as { status?: string; data?: { token?: string } };
    token = accJson.data?.token;
  } else {
    ctx.onStatus?.('Using configured Gofile account token...');
  }
  if (!token) throw new Error('Gofile did not issue a session token');

  const wt = await getGofileWebsiteToken(ctx.signal);
  ctx.onStatus?.('Fetching Gofile direct download link...');
  const contentRes = await fetch(`https://api.gofile.io/contents/${contentId}?wt=${encodeURIComponent(wt)}`, {
    signal: ctx.signal,
    headers: {
      'User-Agent': userAgent(),
      Authorization: `Bearer ${token}`,
    },
  });
  if (!contentRes.ok) {
    if (contentRes.status === 404) throw new Error('File removed or expired on Gofile (404)');
    return { kind: 'interactive', url, reason: `Gofile API returned HTTP ${contentRes.status}` };
  }

  const contentJson = (await contentRes.json()) as {
    status?: string;
    data?: {
      children?: Record<
        string,
        { type?: string; name?: string; size?: number; link?: string; md5?: string }
      >;
    };
  };

  if (contentJson.status !== 'ok' || !contentJson.data?.children) {
    throw new Error(`Gofile content unavailable (${contentJson.status || 'empty'})`);
  }

  const files = Object.values(contentJson.data.children).filter(
    (c) => c.type === 'file' && c.link
  );
  if (files.length === 0) {
    return { kind: 'interactive', url, reason: 'Gofile folder contains no direct file links' };
  }

  // Pick largest file if folder contains readme + archive
  files.sort((a, b) => (b.size || 0) - (a.size || 0));
  const best = files[0];

  return {
    kind: 'http',
    url: best.link!,
    headers: {
      Cookie: `accountToken=${token}`,
      Referer: 'https://gofile.io/',
    },
    fileName: best.name,
    totalBytes: best.size,
    expectedHash: best.md5 ? { algorithm: 'md5', hex: best.md5 } : undefined,
  };
}

// --- 3. Anonzip ---
async function resolveAnonzip(url: string, ctx: ResolveContext): Promise<ResolvedStreamTarget> {
  ctx.onStatus?.('Loading Anonzip file page & SHA-256 checksum...');
  const res = await fetch(url, {
    signal: ctx.signal,
    headers: { 'User-Agent': userAgent() },
  });
  if (res.status === 404) throw new Error('File expired or removed on Anonzip (404)');
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('text/html')) {
    return { kind: 'http', url: res.url };
  }

  const html = await res.text();
  if (hasAntiBotChallenge(res, html)) {
    return { kind: 'interactive', url, reason: 'Anonzip requested human verification' };
  }

  const hrefM = html.match(/<a[^>]*id=["']go["'][^>]*href=["']([^"']+)["']/i) ||
    html.match(/<a[^>]*href=["']([^"']+)["'][^>]*id=["']go["']/i);
  if (!hrefM) {
    return { kind: 'interactive', url, reason: 'Could not locate Anonzip download link' };
  }

  const waitM = html.match(/id=["']go["'][^>]*data-wait=["'](\d+)["']/i) || html.match(/data-wait=["'](\d+)["']/i);
  const waitSec = waitM ? parseInt(waitM[1], 10) : 10;
  const nameM = html.match(/<h1[^>]*class=["']fname["'][^>]*>([^<]+)<\/h1>/i);
  const shaM = html.match(/<code[^>]*id=["']sha["'][^>]*>([a-f0-9]{64})<\/code>/i);
  const bytesM = html.match(/\(([\d,]+)\s*bytes\)/i);

  const totalWait = Math.max(0, waitSec) + 1;
  for (let s = totalWait; s > 0; s--) {
    ctx.onStatus?.(`Waiting for Anonzip download slot (${s}s)...`);
    await sleep(1000, ctx.signal);
  }

  const finalHref = new URL(hrefM[1], res.url).toString();
  const cookies = extractCookies(res);
  return {
    kind: 'http',
    url: finalHref,
    headers: {
      Referer: res.url,
      ...(cookies ? { Cookie: cookies } : {}),
    },
    fileName: nameM ? nameM[1].trim() : undefined,
    totalBytes: bytesM ? parseInt(bytesM[1].replace(/,/g, ''), 10) : undefined,
    expectedHash: shaM ? { algorithm: 'sha256', hex: shaM[1].toLowerCase() } : undefined,
  };
}

// --- 4. FileKnot (YetiShare) ---
async function resolveFileKnot(url: string, ctx: ResolveContext): Promise<ResolvedStreamTarget> {
  ctx.onStatus?.('Loading FileKnot official mirror...');
  const userCookie = await getVaultCredential('fileknotCookie');
  const res = await fetch(url, {
    signal: ctx.signal,
    headers: { 'User-Agent': userAgent(), ...(userCookie ? { Cookie: userCookie } : {}) },
  });
  if (res.status === 404) throw new Error('File not found on FileKnot (404)');
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('text/html')) {
    return {
      kind: 'http',
      url: res.url,
      headers: userCookie ? { Cookie: userCookie } : undefined,
    };
  }

  const html = await res.text();
  if (hasAntiBotChallenge(res, html)) {
    return { kind: 'interactive', url, reason: 'FileKnot requested human verification' };
  }

  const nextM = html.match(/var\s+nextLink\s*=\s*"([^"]+)"/);
  if (!nextM) {
    return { kind: 'interactive', url, reason: 'FileKnot download token not found in page' };
  }

  let nextLink: string;
  try {
    nextLink = JSON.parse(`"${nextM[1]}"`);
  } catch {
    nextLink = nextM[1].replace(/\\\//g, '/');
  }

  const secM = html.match(/var\s+seconds\s*=\s*(\d+)/);
  const waitSec = secM ? parseInt(secM[1], 10) : 15;
  const totalWait = Math.min(35, Math.max(1, waitSec)) + 1;
  for (let s = totalWait; s > 0; s--) {
    ctx.onStatus?.(`Waiting for FileKnot free download timer (${s}s)...`);
    await sleep(1000, ctx.signal);
  }

  const cookies = [userCookie, extractCookies(res)].filter(Boolean).join('; ');
  // Probe nextLink to confirm it yields a binary stream (not a second HTML/CAPTCHA step)
  const probe = await fetch(nextLink, {
    method: 'GET',
    redirect: 'manual',
    signal: ctx.signal,
    headers: {
      'User-Agent': userAgent(),
      Referer: res.url,
      ...(cookies ? { Cookie: cookies } : {}),
    },
  });

  const loc = probe.headers.get('location');
  if (loc && (probe.status === 301 || probe.status === 302 || probe.status === 303 || probe.status === 307)) {
    const resolved = new URL(loc, nextLink).toString();
    return {
      kind: 'http',
      url: resolved,
      headers: {
        Referer: nextLink,
        ...(cookies ? { Cookie: cookies } : {}),
      },
    };
  }

  const probeCt = probe.headers.get('content-type') || '';
  if (probe.ok && !probeCt.includes('text/html')) {
    try {
      await probe.body?.cancel();
    } catch {
      // ignore
    }
    return {
      kind: 'http',
      url: nextLink,
      headers: {
        Referer: res.url,
        ...(cookies ? { Cookie: cookies } : {}),
      },
    };
  }

  // Fallback safely to Tier 2 ad-blocked modal if FileKnot requires another step
  try {
    await probe.body?.cancel();
  } catch {
    // ignore
  }
  return {
    kind: 'interactive',
    url,
    reason: 'FileKnot requires interactive confirmation in Safe Download View',
  };
}

// --- 5. Transfaze (XFileSharing Pro) ---
async function resolveTransfaze(url: string, ctx: ResolveContext): Promise<ResolvedStreamTarget> {
  ctx.onStatus?.('Loading Transfaze official mirror...');
  const userCookie = await getVaultCredential('transfazeCookie');
  const res = await fetch(url, {
    signal: ctx.signal,
    headers: { 'User-Agent': userAgent(), ...(userCookie ? { Cookie: userCookie } : {}) },
  });
  if (res.status === 404) throw new Error('File not found on Transfaze (404)');
  const html = await res.text();
  if (/File Not Found/i.test(html)) throw new Error('File not found on Transfaze');
  if (hasAntiBotChallenge(res, html)) {
    return { kind: 'interactive', url, reason: 'Transfaze requested human verification' };
  }

  const cookies = [userCookie, extractCookies(res)].filter(Boolean).join('; ');
  const idM = html.match(/name=["']id["'][^>]*value=["']([^"']+)["']/i);
  const fnameM = html.match(/name=["']fname["'][^>]*value=["']([^"']*)["']/i);
  if (!idM) {
    return { kind: 'interactive', url, reason: 'Transfaze step-1 form not found' };
  }

  const formBody = new URLSearchParams({
    op: 'download1',
    usr_login: '',
    id: idM[1],
    fname: fnameM ? fnameM[1] : '',
    referer: '',
    method_free: 'Free Download',
  });

  ctx.onStatus?.('Requesting Transfaze free download ticket...');
  const step2Res = await fetch(res.url, {
    method: 'POST',
    signal: ctx.signal,
    headers: {
      'User-Agent': userAgent(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: res.url,
      ...(cookies ? { Cookie: cookies } : {}),
    },
    body: formBody.toString(),
  });

  const step2Html = await step2Res.text();
  if (hasAntiBotChallenge(step2Res, step2Html) || /captcha/i.test(step2Html)) {
    return {
      kind: 'interactive',
      url,
      reason: 'Transfaze step 2 requires human verification in Safe Download View',
    };
  }

  const cookies2 = [cookies, extractCookies(step2Res)].filter(Boolean).join('; ');
  const randM = step2Html.match(/name=["']rand["'][^>]*value=["']([^"']+)["']/i);
  const countdownM = step2Html.match(/<span[^>]*class=["']seconds["'][^>]*>(\d+)<\/span>/i);

  if (!randM) {
    // Check if direct download link already present
    const directM = step2Html.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i);
    if (directM) {
      return {
        kind: 'http',
        url: directM[1],
        fileName: fnameM?.[1] || undefined,
        headers: { Referer: res.url, ...(cookies2 ? { Cookie: cookies2 } : {}) },
      };
    }
    return { kind: 'interactive', url, reason: 'Transfaze requires interactive download click' };
  }

  const waitSec = countdownM ? Math.min(45, parseInt(countdownM[1], 10)) : 10;
  for (let s = waitSec + 1; s > 0; s--) {
    ctx.onStatus?.(`Waiting for Transfaze free download timer (${s}s)...`);
    await sleep(1000, ctx.signal);
  }

  const step3Body = new URLSearchParams({
    op: 'download2',
    id: idM[1],
    rand: randM[1],
    referer: res.url,
    method_free: 'Free Download',
    method_premium: '',
  });

  const step3Res = await fetch(res.url, {
    method: 'POST',
    redirect: 'manual',
    signal: ctx.signal,
    headers: {
      'User-Agent': userAgent(),
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: res.url,
      ...(cookies2 ? { Cookie: cookies2 } : {}),
    },
    body: step3Body.toString(),
  });

  const loc = step3Res.headers.get('location');
  if (loc) {
    return {
      kind: 'http',
      url: new URL(loc, res.url).toString(),
      fileName: fnameM?.[1] || undefined,
      headers: { Referer: res.url, ...(cookies2 ? { Cookie: cookies2 } : {}) },
    };
  }

  const step3Html = await step3Res.text();
  const finalLinkM =
    step3Html.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i) ||
    step3Html.match(/<a[^>]*id=["']downloadbtn["'][^>]*href=["']([^"']+)["']/i);

  if (finalLinkM) {
    return {
      kind: 'http',
      url: finalLinkM[1],
      fileName: fnameM?.[1] || undefined,
      headers: { Referer: res.url, ...(cookies2 ? { Cookie: cookies2 } : {}) },
    };
  }

  return {
    kind: 'interactive',
    url,
    reason: 'Transfaze requires interactive confirmation in Safe Download View',
  };
}

/**
 * Resolves a destination host URL into either:
 * - `http`: direct downloadable stream + headers + optional checksum
 * - `mega`: native MEGA encrypted stream via `megajs`
 * - `interactive`: opens in ad-blocked Safe Download View modal (for Turnstile/CAPTCHA hosts)
 */
export async function resolveHostDownload(
  hostSlug: string,
  url: string,
  ctx: ResolveContext = {}
): Promise<ResolvedStreamTarget> {
  const slug = (hostSlug || '').toLowerCase();
  const meta = getHostMeta(slug);

  if (meta.tier === 'dead') {
    throw new Error(`${meta.label} is a defunct legacy host (${meta.notes})`);
  }

  if (meta.tier === 'interactive') {
    return {
      kind: 'interactive',
      url,
      reason: meta.notes,
    };
  }

  if (slug === 'pixeldrain' || /pixeldrain\.com/i.test(url)) {
    return resolvePixeldrain(url, ctx);
  }
  if (slug === 'gofile' || /gofile\.io/i.test(url)) {
    return resolveGofile(url, ctx);
  }
  if (slug === 'mega' || /mega\.nz/i.test(url)) {
    return { kind: 'mega', url };
  }
  if (slug === 'anonzip' || /anonzip\.com/i.test(url)) {
    return resolveAnonzip(url, ctx);
  }
  if (slug === 'catbox' || /catbox\.moe/i.test(url)) {
    return { kind: 'http', url };
  }
  if (slug === 'fileknot' || /fileknot\.io/i.test(url)) {
    return resolveFileKnot(url, ctx);
  }
  if (slug === 'transfaze' || /transfaze\.com/i.test(url)) {
    return resolveTransfaze(url, ctx);
  }

  return { kind: 'interactive', url, reason: 'Opens in ad-blocked Safe Download View' };
}

/**
 * Ranks mirrors for a game by OS platform, non-split full build preference,
 * and user-configured mirror priority order.
 */
export function rankMirrorsForSmartInstall(
  mirrors: MirrorLink[],
  platform: MirrorPlatform = 'windows',
  priorityOrder: string[] = DEFAULT_MIRROR_PRIORITY,
  variantFilter?: string
): MirrorLink[] {
  const byPlatform = mirrors.filter((m) => m.platform === platform && m.tier !== 'dead');
  const pool = byPlatform.length > 0 ? byPlatform : mirrors.filter((m) => m.tier !== 'dead');

  const filtered = variantFilter
    ? pool.filter((m) => m.variant.toLowerCase() === variantFilter.toLowerCase())
    : pool;

  const targetPool = filtered.length > 0 ? filtered : pool;

  // Prefer non-split full archives over split parts or update-only patches when no specific variant was picked
  const score = (m: MirrorLink): number => {
    const pIdx = priorityOrder.indexOf(m.host);
    const hostScore = pIdx === -1 ? 500 : pIdx * 10;
    const tierPenalty = m.tier === 'native' ? 0 : 1000;
    const splitPenalty = !variantFilter && m.splitPart ? 2000 : 0;
    const patchPenalty =
      !variantFilter && /update only|patch|dlc|compressed/i.test(m.variant) ? 1500 : 0;

    // Live session mirror health adjustment
    const health = getMirrorHealthFor(m);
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

  return [...targetPool].sort((a, b) => score(a) - score(b));
}
