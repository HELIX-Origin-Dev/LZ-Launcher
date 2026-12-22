/**
 * Pixeldrain plugin — public REST API (file info / folder list ->
 * direct download URL). Optional API key from the secure vault slot.
 */
import type { HostPlugin } from './types';

export const pixeldrainPlugin: HostPlugin = {
  slug: 'pixeldrain',
  label: 'Pixeldrain',
  matches: (_url, host) => host === 'pixeldrain',
  async resolve(url, ctx) {
    const match = url.match(/pixeldrain\.com\/(?:u|l)\/([A-Za-z0-9_-]+)/i);
    if (!match) throw new Error('Unrecognized Pixeldrain URL format.');
    const id = match[1];
    const savedKey = await ctx.getSecret('lz.vault.pixeldrain.v1').catch(() => null);
    const authHeaders: Record<string, string> = savedKey
      ? { Authorization: `Basic ${btoa(`:${savedKey}`)}` }
      : {};
    if (url.includes('/l/')) {
      const listRes = await ctx.httpRequest(`https://pixeldrain.com/api/list/${id}`, {
        withLzSession: false,
        headers: authHeaders,
      });
      if (listRes.status >= 200 && listRes.status < 400) {
        const parsed = JSON.parse(listRes.text) as {
          files?: Array<{ id: string; name: string; size?: number; hash_sha256?: string }>;
        };
        const first = parsed.files?.[0];
        if (first) {
          return {
            url: `https://pixeldrain.com/api/file/${first.id}?download`,
            fileName: first.name,
            headers: authHeaders,
            totalBytes: first.size,
            expectedHash: first.hash_sha256 ? { algorithm: 'sha256', hex: first.hash_sha256 } : undefined,
          };
        }
      }
      throw new Error(`Pixeldrain list unavailable (HTTP ${listRes.status}).`);
    }
    const infoRes = await ctx.httpRequest(`https://pixeldrain.com/api/file/${id}/info`, {
      withLzSession: false,
      headers: authHeaders,
    });
    if (infoRes.status === 404) throw new Error('File removed on Pixeldrain (404)');
    if (infoRes.status >= 200 && infoRes.status < 400) {
      const info = JSON.parse(infoRes.text) as {
        name?: string;
        size?: number;
        hash_sha256?: string;
        can_download?: boolean;
        availability_message?: string;
        download_speed_limit?: number;
      };
      if (info.can_download === false) {
        throw new Error(info.availability_message || 'Pixeldrain file unavailable');
      }
      if (!savedKey && info.download_speed_limit && info.download_speed_limit > 0) {
        ctx.onStatus('resolving_host', `Pixeldrain daily free quota reached (throttled to ${Math.round(info.download_speed_limit / 1024)} KB/s)...`);
      }
      return {
        url: `https://pixeldrain.com/api/file/${id}?download`,
        fileName: info.name,
        headers: authHeaders,
        totalBytes: info.size,
        expectedHash: info.hash_sha256 ? { algorithm: 'sha256', hex: info.hash_sha256 } : undefined,
      };
    }
    throw new Error(`Pixeldrain API error (HTTP ${infoRes.status}).`);
  },
};
