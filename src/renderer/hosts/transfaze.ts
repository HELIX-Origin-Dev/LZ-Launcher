/**
 * Transfaze plugin (XFileSharing Pro two-step):
 *  1. GET file page — hidden `id`/`fname` form fields.
 *  2. POST download1 — returns the download2 form with a `tfz_cd`
 *     timestamped token, an initially-empty `rand`, and a countdown
 *     (<span id="seconds">). NOTE: the word "captcha" appears in
 *     promo copy on these pages — do NOT treat it as a bot gate.
 *  3. Wait the full countdown (server-enforced via tfz_cd), then POST
 *     download2 with rand as-rendered: a 3xx Location is the stream.
 */
import { extractResponseCookies, looksLikeBotGate, type HostPlugin } from './types';

export const transfazePlugin: HostPlugin = {
  slug: 'transfaze',
  label: 'Transfaze',
  matches: (url, host) => host === 'transfaze' || /transfaze\.com/i.test(url),
  async resolve(url, ctx) {
    ctx.onStatus('resolving_host', 'Loading Transfaze official mirror...');
    const userCookie = (await ctx.getSecret('lz.vault.transfaze.v1').catch(() => null)) || '';
    const res = await ctx.httpRequest(url, {
      withLzSession: false,
      headers: userCookie ? { Cookie: userCookie } : undefined,
    });
    if (res.status === 404 || /File Not Found/i.test(res.text)) {
      throw new Error('File not found on Transfaze.');
    }
    if (looksLikeBotGate(res.status, res.text)) {
      throw new Error('Transfaze requested human verification; try another mirror.');
    }
    const cookies = [userCookie, extractResponseCookies(res.headers)].filter(Boolean).join('; ');
    const idM = res.text.match(/name=["']id["'][^>]*value=["']([^"']+)["']/i);
    const fnameM = res.text.match(/name=["']fname["'][^>]*value=["']([^"']*)["']/i);
    if (!idM) {
      throw new Error('Transfaze step-1 download form was not found.');
    }

    ctx.onStatus('resolving_host', 'Requesting Transfaze download ticket...');
    const step2Res = await ctx.httpRequest(res.url || url, {
      method: 'POST',
      withLzSession: false,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: res.url || url,
        ...(cookies ? { Cookie: cookies } : {}),
      },
      data: new URLSearchParams({
        op: 'download1',
        usr_login: '',
        id: idM[1],
        fname: fnameM ? fnameM[1] : '',
        referer: '',
        method_free: 'Free Download',
      }).toString(),
    });
    if (looksLikeBotGate(step2Res.status, step2Res.text)) {
      throw new Error('Transfaze requested human verification; try another mirror.');
    }
    const cookies2 = [cookies, extractResponseCookies(step2Res.headers)].filter(Boolean).join('; ');
    const directM = step2Res.text.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i);
    if (directM) {
      return {
        url: directM[1],
        fileName: fnameM?.[1] || undefined,
        cookieHeader: cookies2 || undefined,
        headers: { Referer: res.url || url, 'User-Agent': ctx.userAgent, ...(cookies2 ? { Cookie: cookies2 } : {}) },
      };
    }
    const tfzM = step2Res.text.match(/name=["']tfz_cd["'][^>]*value=["']([^"']+)["']/i);
    const randM = step2Res.text.match(/name=["']rand["'][^>]*value=["']([^"']*)["']/i);
    if (!tfzM) {
      throw new Error('Transfaze download ticket (tfz_cd) was not returned.');
    }
    const secM =
      step2Res.text.match(/<span[^>]*id=["']seconds["'][^>]*>\s*(\d+)\s*<\/span>/i) ||
      step2Res.text.match(/<span[^>]*class=["']seconds["'][^>]*>\s*(\d+)\s*<\/span>/i);
    const waitSec = secM ? Math.min(120, Math.max(1, parseInt(secM[1], 10))) : 10;
    for (let s = waitSec + 1; s > 0; s--) {
      ctx.onStatus('resolving_host', `Waiting for Transfaze timer (${s}s)...`);
      await ctx.sleep(1000);
    }
    const step3Res = await ctx.httpRequest(res.url || url, {
      method: 'POST',
      withLzSession: false,
      followRedirects: false,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: res.url || url,
        ...(cookies2 ? { Cookie: cookies2 } : {}),
      },
      data: new URLSearchParams({
        op: 'download2',
        id: idM[1],
        rand: randM ? randM[1] : '',
        tfz_cd: tfzM[1],
        referer: res.url || url,
        method_free: 'Free Download',
        method_premium: '',
      }).toString(),
    });
    const loc = step3Res.headers['location'] || step3Res.headers['Location'];
    if (loc) {
      return {
        url: new URL(loc, res.url || url).toString(),
        fileName: fnameM?.[1] || undefined,
        cookieHeader: cookies2 || undefined,
        headers: { Referer: res.url || url, 'User-Agent': ctx.userAgent, ...(cookies2 ? { Cookie: cookies2 } : {}) },
      };
    }
    const finalM =
      step3Res.text.match(/href=["'](https?:\/\/[^"']+\/d\/[^"']+)["']/i) ||
      step3Res.text.match(/<a[^>]*id=["']downloadbtn["'][^>]*href=["']([^"']+)["']/i);
    if (finalM) {
      return {
        url: new URL(finalM[1], res.url || url).toString(),
        fileName: fnameM?.[1] || undefined,
        cookieHeader: cookies2 || undefined,
        headers: { Referer: res.url || url, 'User-Agent': ctx.userAgent, ...(cookies2 ? { Cookie: cookies2 } : {}) },
      };
    }
    throw new Error('Could not resolve direct stream from Transfaze.');
  },
};
