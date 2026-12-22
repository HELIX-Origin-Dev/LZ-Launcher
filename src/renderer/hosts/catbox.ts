/**
 * Catbox plugin — direct file links need no resolution.
 */
import type { HostPlugin } from './types';

export const catboxPlugin: HostPlugin = {
  slug: 'catbox',
  label: 'Catbox',
  matches: (_url, host) => host === 'catbox',
  async resolve(url) {
    return { url };
  },
};
