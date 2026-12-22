/**
 * Anonzip plugin — download page carries an <a id="go"> direct link
 * gated by a short data-wait countdown; honor the wait, then stream
 * with the page's Referer + cookies.
 */
import { extractResponseCookies, looksLikeBotGate, type HostPlugin } from './types';

export const anonzipPlugin: HostPlugin = {
  slug: 'anonzip',
  label: 'Anonzip',
  matches: (url, host) => host === 'anonzip' || /anonzip\.com/i.test(url),
  async resolve(url, ctx) {
    ctx.onStatus('resolving_host', 'Loading Anonzip mirror page...');
    const res = await ctx.httpRequest(url, { withLzSession: false });
    if (res.status === 404) throw new Error('File removed or expired on Anonzip (404).');
    const ct = (res.headers['content-type'] || res.headers['Content-Type'] || '').toLowerCase();
    if (ct && !ct.includes('text/html')) {
      return { url: res.url || url };
    }
    if (looksLikeBotGate(res.status, res.text)) {
      throw new Error('Anonzip requested browser verification; try another mirror.');
    }
    const hrefM =
      res.text.match(/<a[^>]*id=["']go["'][^>]*href=["']([^"']+)["']/i) ||
      res.text.match(/<a[^>]*href=["']([^"']+)["'][^>]*id=["']go["']/i);
    if (!hrefM) {
      throw new Error('Could not locate Anonzip direct download link.');
    }
    const waitM =
      res.text.match(/id=["']go["'][^>]*data-wait=["'](\d+)["']/i) ||
      res.text.match(/data-wait=["'](\d+)["']/i);
    const waitSec = waitM ? Math.min(30, parseInt(waitM[1], 10)) : 10;
    for (let s = waitSec + 1; s > 0; s--) {
      ctx.onStatus('resolving_host', `Waiting for Anonzip download slot (${s}s)...`);
      await ctx.sleep(1000);
    }
    const nameM = res.text.match(/<h1[^>]*class=["']fname["'][^>]*>([^<]+)<\/h1>/i);
    const shaM = res.text.match(/<code[^>]*id=["']sha["'][^>]*>([a-f0-9]{64})<\/code>/i);
    const bytesM = res.text.match(/\(([\d,]+)\s*bytes\)/i);
    const cookies = extractResponseCookies(res.headers);
    return {
      url: new URL(hrefM[1], res.url || url).toString(),
      fileName: nameM ? nameM[1].trim() : undefined,
      totalBytes: bytesM ? parseInt(bytesM[1].replace(/,/g, ''), 10) : undefined,
      expectedHash: shaM ? { algorithm: 'sha256', hex: shaM[1].toLowerCase() } : undefined,
      cookieHeader: cookies || undefined,
      headers: {
        Referer: res.url || url,
        'User-Agent': ctx.userAgent,
        ...(cookies ? { Cookie: cookies } : {}),
      },
    };
  },
};
