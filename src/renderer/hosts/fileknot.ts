/**
 * FileKnot plugin (YetiShare two-step):
 *  1. GET the file page — `var nextLink` (JSON-escaped URL) + `var seconds`.
 *  2. Wait the full countdown (server-enforced), then GET nextLink with
 *     the page cookies and no redirect following: a 3xx Location (or a
 *     non-HTML 200) is the direct stream.
 * The nextLink MUST be JSON-decoded (`\u003A` etc.) — slash-only
 * unescaping mangles the URL and step 2 always fails to HTML.
 */
import { extractResponseCookies, looksLikeBotGate, type HostPlugin } from './types';

export const fileknotPlugin: HostPlugin = {
  slug: 'fileknot',
  label: 'FileKnot',
  matches: (url, host) => host === 'fileknot' || /fileknot\.io/i.test(url),
  async resolve(url, ctx) {
    ctx.onStatus('resolving_host', 'Loading FileKnot official mirror...');
    const userCookie = (await ctx.getSecret('lz.vault.fileknot.v1').catch(() => null)) || '';
    const res = await ctx.httpRequest(url, {
      withLzSession: false,
      headers: userCookie ? { Cookie: userCookie } : undefined,
    });
    if (res.status === 404) throw new Error('File not found on FileKnot (404).');
    const ct = (res.headers['content-type'] || res.headers['Content-Type'] || '').toLowerCase();
    if (ct && !ct.includes('text/html')) {
      return { url: res.url || url, cookieHeader: userCookie || undefined };
    }
    if (looksLikeBotGate(res.status, res.text)) {
      throw new Error('FileKnot requested human verification; try another mirror.');
    }
    const nextM = res.text.match(/var\s+nextLink\s*=\s*"([^"]+)"/);
    if (!nextM) {
      throw new Error('FileKnot download token not found in page.');
    }
    let nextLink: string;
    try {
      nextLink = JSON.parse(`"${nextM[1]}"`) as string;
    } catch {
      nextLink = nextM[1].replace(/\\\//g, '/');
    }
    const secM = res.text.match(/var\s+seconds\s*=\s*(\d+)/);
    const waitSec = secM ? Math.min(35, Math.max(1, parseInt(secM[1], 10))) : 15;
    for (let s = waitSec + 1; s > 0; s--) {
      ctx.onStatus('resolving_host', `Waiting for FileKnot free download timer (${s}s)...`);
      await ctx.sleep(1000);
    }
    const cookies = [userCookie, extractResponseCookies(res.headers)].filter(Boolean).join('; ');
    const resolvedNext = new URL(nextLink, res.url || url).toString();
    const probe = await ctx.httpRequest(resolvedNext, {
      withLzSession: false,
      followRedirects: false,
      headers: {
        Referer: res.url || url,
        ...(cookies ? { Cookie: cookies } : {}),
      },
    });
    const loc = probe.headers['location'] || probe.headers['Location'];
    if (loc && [301, 302, 303, 307, 308].includes(probe.status)) {
      return {
        url: new URL(loc, resolvedNext).toString(),
        cookieHeader: cookies || undefined,
        headers: {
          Referer: resolvedNext,
          'User-Agent': ctx.userAgent,
          ...(cookies ? { Cookie: cookies } : {}),
        },
      };
    }
    const probeCt = (probe.headers['content-type'] || probe.headers['Content-Type'] || '').toLowerCase();
    if (probe.status >= 200 && probe.status < 300 && probeCt && !probeCt.includes('text/html')) {
      return {
        url: resolvedNext,
        cookieHeader: cookies || undefined,
        headers: {
          Referer: res.url || url,
          'User-Agent': ctx.userAgent,
          ...(cookies ? { Cookie: cookies } : {}),
        },
      };
    }
    throw new Error('FileKnot did not yield a direct stream after the timer step.');
  },
};
