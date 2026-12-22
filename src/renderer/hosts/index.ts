/**
 * Download-host plugin registry. The download manager maps each
 * mirror to exactly one plugin (by host slug, then by URL pattern);
 * provider changes are fixed inside that provider's module.
 */
import type { HostContext, HostPlugin, ResolvedStream } from './types';
import { pixeldrainPlugin } from './pixeldrain';
import { gofilePlugin } from './gofile';
import { anonzipPlugin } from './anonzip';
import { catboxPlugin } from './catbox';
import { megaPlugin } from './mega';
import { fileknotPlugin } from './fileknot';
import { transfazePlugin } from './transfaze';

export const HOST_PLUGINS: HostPlugin[] = [
  pixeldrainPlugin,
  gofilePlugin,
  anonzipPlugin,
  catboxPlugin,
  megaPlugin,
  fileknotPlugin,
  transfazePlugin,
];

export function findHostPlugin(url: string, hostSlug: string): HostPlugin | null {
  const slug = (hostSlug || '').toLowerCase();
  return (
    HOST_PLUGINS.find((p) => p.slug === slug) ||
    HOST_PLUGINS.find((p) => p.matches(url, slug)) ||
    null
  );
}

export async function resolveViaHostPlugin(
  url: string,
  hostSlug: string,
  hostLabel: string,
  ctx: HostContext
): Promise<ResolvedStream> {
  const plugin = findHostPlugin(url, hostSlug);
  if (!plugin) {
    throw new Error(`${hostLabel || hostSlug} is not a supported in-app download provider.`);
  }
  return plugin.resolve(url, ctx);
}

export type { HostContext, HostHttpInit, HostHttpReply, HostPlugin, ResolvedStream } from './types';
export { extractResponseCookies, isNotFoundError, looksLikeBotGate } from './types';
