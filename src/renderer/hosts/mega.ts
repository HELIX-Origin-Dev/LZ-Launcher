/**
 * MEGA plugin — end-to-end encrypted links cannot be resolved to a
 * plain HTTP stream. The bridge streams them in-process via megajs
 * (backup downloadMegaStream semantics); this plugin only validates
 * the link shape and hands the URL through.
 */
import type { HostPlugin } from './types';

export const megaPlugin: HostPlugin = {
  slug: 'mega',
  label: 'MEGA',
  matches: (url, host) => host === 'mega' || /mega\.nz|mega\.co\.nz/i.test(url),
  async resolve(url) {
    if (!/mega\.(nz|co\.nz)\/#/.test(url)) {
      throw new Error('Unrecognized MEGA URL format.');
    }
    return { url, megaUrl: url };
  },
};
