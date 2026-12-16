export const LEWDZONE_WEBSITE_URL = 'https://lewdzone.com/';
export const LEWDZONE_SESSION_URL = 'https://lewdzone.com/api/auth/session';
export const LEWDZONE_DISCORD_URL = 'https://discord.com/invite/yWuYPHM';
export const LAUNCHER_REPO_URL = 'https://github.com/HELIX-Origin-Dev/lz-launcher';
export const LAUNCHER_ISSUES_URL =
  'https://github.com/HELIX-Origin-Dev/lz-launcher/issues/new/choose';

export const LEWDZONE_DISCORD_DISCLAIMER =
  'LZ Launcher is an independent third-party project and is not associated with or endorsed by LewdZone. No support for this launcher is provided in the official LewdZone Discord without their direct consent—please use GitHub Issues for launcher support.';

const DISCORD_HOSTNAMES = new Set([
  'discord.com',
  'www.discord.com',
  'discordapp.com',
  'discord.gg',
]);

/**
 * Validates a candidate Discord invite href and normalizes it to `https://discord.com/invite/<code>`,
 * stripping query/fragment noise and rejecting non-Discord hosts or non-invite paths.
 */
export function normalizeDiscordInviteUrl(rawHref?: string): string | undefined {
  const trimmed = rawHref?.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed, LEWDZONE_WEBSITE_URL);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;

    const host = parsed.hostname.toLowerCase();
    if (!DISCORD_HOSTNAMES.has(host)) return undefined;

    if (host === 'discord.gg') {
      const m = parsed.pathname.match(/^\/([A-Za-z0-9-]{2,64})\/?$/);
      return m ? `https://discord.com/invite/${m[1]}` : undefined;
    }

    const m = parsed.pathname.match(/^\/invite\/([A-Za-z0-9-]{2,64})\/?$/);
    return m ? `https://discord.com/invite/${m[1]}` : undefined;
  } catch {
    return undefined;
  }
}
