/**
 * Gofile plugin — guest account + website-token contents API.
 *
 * The website token (wt) currently comes from /js/wt.obf.js, an
 * obfuscated script defining generateWT() fingerprinted to the
 * caller's navigator. We fetch that script and execute it in a
 * scoped Function (this webview's real navigator is the fingerprint
 * source), then call the contents API with the SAME navigator UA
 * header — mismatched UA/wt pairs are rejected (401).
 * Legacy /dist/js/config.js extraction is kept as fallback.
 */
import type { HostPlugin } from './types';

let cachedWt: { value: string; expiresAt: number } | null = null;

async function getGofileWebsiteToken(ctx: { httpRequest: HostPlugin['resolve'] extends never ? never : import('./types').HostContext['httpRequest']; userAgent: string }): Promise<string> {
  if (cachedWt && Date.now() < cachedWt.expiresAt) return cachedWt.value;
  try {
    const jsRes = await ctx.httpRequest('https://gofile.io/js/wt.obf.js', {
      withLzSession: false,
      headers: { 'User-Agent': ctx.userAgent },
    });
    if (jsRes.status >= 200 && jsRes.status < 400 && jsRes.text) {
      const factory = new Function(`${jsRes.text}\nreturn generateWT;`) as () => () => string;
      const wt = factory()();
      if (wt) {
        cachedWt = { value: wt, expiresAt: Date.now() + 30 * 60 * 1000 };
        return wt;
      }
    }
  } catch {
    // Fall through to legacy extraction / last-known token.
  }
  try {
    const jsRes = await ctx.httpRequest('https://gofile.io/dist/js/config.js', { withLzSession: false });
    if (jsRes.status >= 200 && jsRes.status < 400) {
      const m = jsRes.text.match(/wt\s*[:=]\s*["']([^"']+)["']/);
      if (m) {
        cachedWt = { value: m[1], expiresAt: Date.now() + 30 * 60 * 1000 };
        return m[1];
      }
    }
  } catch {
    // Fall through to the hard failure below — a stale hardcoded token
    // only manufactures misleading 401s from the contents API.
  }
  throw new Error('Gofile website token unavailable (wt script unreachable or changed); try another mirror.');
}

export const gofilePlugin: HostPlugin = {
  slug: 'gofile',
  label: 'Gofile',
  matches: (url, host) => host === 'gofile' || /gofile\.io/i.test(url),
  async resolve(url, ctx) {
    const match = url.match(/gofile\.io\/d\/([A-Za-z0-9_-]+)/i);
    if (!match) throw new Error('Unrecognized Gofile URL format.');
    ctx.onStatus('resolving_host', 'Resolving Gofile direct stream...');
    let acct = (await ctx.getSecret('lz.vault.gofile.v1').catch(() => null)) || '';
    if (!acct) {
      const accRes = await ctx.httpRequest('https://api.gofile.io/accounts', {
        method: 'POST',
        withLzSession: false,
        headers: { 'User-Agent': ctx.userAgent },
      });
      if (accRes.status >= 200 && accRes.status < 400) {
        const parsed = JSON.parse(accRes.text) as { data?: Record<string, unknown> };
        const val = parsed.data?.['token'];
        if (typeof val === 'string') acct = val;
      }
    }
    if (!acct) throw new Error('Gofile did not issue a guest session token.');
    const fetchContents = async (wt: string) =>
      ctx.httpRequest(`https://api.gofile.io/contents/${match[1]}?wt=${encodeURIComponent(wt)}`, {
        withLzSession: false,
        headers: { Authorization: `Bearer ${acct}`, 'User-Agent': ctx.userAgent },
      });
    let contents = await fetchContents(await getGofileWebsiteToken(ctx));
    if (contents.status === 401) {
      // Website tokens are fingerprinted and short-lived: refresh once
      // (clearing the cache forces a fresh generateWT run) and retry.
      cachedWt = null;
      contents = await fetchContents(await getGofileWebsiteToken(ctx));
    }
    if (contents.status === 404) throw new Error('File removed or expired on Gofile (404)');
    if (contents.status < 200 || contents.status >= 400) {
      throw new Error(`Gofile contents API failed (HTTP ${contents.status}).`);
    }
    const parsed = JSON.parse(contents.text) as {
      status?: string;
      data?: { children?: Record<string, { type?: string; name?: string; size?: number; link?: string; md5?: string }> };
    };
    const files = Object.values(parsed.data?.children || {}).filter((f) => f.type === 'file' && f.link);
    files.sort((a, b) => (b.size || 0) - (a.size || 0));
    if (!files[0]?.link) {
      throw new Error('Gofile folder contains no direct file links.');
    }
    return {
      url: files[0].link,
      fileName: files[0].name,
      totalBytes: files[0].size,
      expectedHash: files[0].md5 ? { algorithm: 'md5', hex: files[0].md5 } : undefined,
      cookieHeader: `accountToken=${acct}`,
      headers: {
        Cookie: `accountToken=${acct}`,
        Referer: 'https://gofile.io/',
        'User-Agent': ctx.userAgent,
      },
    };
  },
};
