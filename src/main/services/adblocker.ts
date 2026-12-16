import { BrowserWindow, Session } from 'electron';
import fs from 'fs';
import path from 'path';
import type { ElectronBlocker } from '@ghostery/adblocker-electron';
import type { AdBlockStats } from '../../shared/types';
import { getSettings } from './store';
import { getAppDirectories } from './appDirectories';

// Custom domain blocklist built directly from our LewdZone & file-host research
const CUSTOM_BLOCKED_DOMAINS = [
  'jads.co',
  'juicyads.com',
  'crumpetprankerstench.com',
  'bartererfaxtingling.com',
  'clickadu.com',
  'monetag.com',
  'popcash.net',
  'admaven.com',
  'smartfloralab.com',
  'exacdn.com',
  'popads.net',
  'propellerads.com',
  'exoclick.com',
  'trafficjunky.net',
  'trafficstars.com',
  'hilltopads.net',
  'adsterra.com',
  'acscdn.com',
  'onclkds.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'googletagmanager.com',
  'google-analytics.com',
  'cloudflareinsights.com',
  'mc.yandex.ru',
  'histats.com',
  'amung.us',
  'realsrv.com',
  'syndication.realsrv.com',
  'magsrv.com',
  'pemsrv.com',
  'tsyndicate.com',
  'twinrdsrv.com',
  'a-ads.com',
  'adskeeper.co.uk',
  'mgid.com',
  'taboola.com',
  'outbrain.com',
  'highcpmrevenuegate.com',
  'topcreativeformat.com',
  'effectivegatecpm.com',
  'pushame.com',
  'notifpush.com',
  'wpadmngr.com',
];

const BLOCKED_URL_PATTERNS = [
  /\/sw\.js\?puid=/i,
  /\/on\.js(?:\?|$)/i,
  /\/popunder/i,
  /\/adserver/i,
  /\/adzone/i,
];

// Always allow essential Turnstile / Cloudflare verification origins
const CHALLENGE_ALLOWLIST = [
  'challenges.cloudflare.com',
  'static.cloudflare.com',
  'hcaptcha.com',
  'js.hcaptcha.com',
  'newassets.hcaptcha.com',
  'googleusercontent.com',
];

const stats: AdBlockStats = {
  enabled: true,
  engineReady: false,
  blockedRequests: 0,
  blockedPopups: 0,
  blockedNavigations: 0,
  recentBlocked: [],
};

const statsListeners = new Set<(s: AdBlockStats) => void>();
let ghosteryBlocker: ElectronBlocker | null = null;
let fromElectronDetails: typeof import('@ghostery/adblocker-electron').fromElectronDetails | null = null;
const attachedSessions = new WeakSet<Session>();

function emitStats(): void {
  const snapshot: AdBlockStats = {
    ...stats,
    recentBlocked: [...stats.recentBlocked],
  };
  for (const cb of statsListeners) cb(snapshot);
}

function recordBlocked(
  kind: 'request' | 'popup' | 'navigation',
  url: string,
  reason: string
): void {
  if (kind === 'request') stats.blockedRequests++;
  else if (kind === 'popup') stats.blockedPopups++;
  else stats.blockedNavigations++;

  let domain: string;
  try {
    domain = new URL(url).hostname;
  } catch {
    domain = url.slice(0, 60);
  }
  stats.recentBlocked.unshift({ domain, reason, timestamp: Date.now() });
  if (stats.recentBlocked.length > 40) stats.recentBlocked.length = 40;
  emitStats();
}

export function onAdBlockStats(cb: (s: AdBlockStats) => void): () => void {
  statsListeners.add(cb);
  return () => statsListeners.delete(cb);
}

export function getAdBlockStats(): AdBlockStats {
  return { ...stats, recentBlocked: [...stats.recentBlocked] };
}

export function resetAdBlockStats(): AdBlockStats {
  stats.blockedRequests = 0;
  stats.blockedPopups = 0;
  stats.blockedNavigations = 0;
  stats.recentBlocked = [];
  emitStats();
  return getAdBlockStats();
}

export function setAdBlockEnabled(enabled: boolean): void {
  stats.enabled = enabled;
  emitStats();
}

function hostMatches(hostname: string, pattern: string): boolean {
  const h = hostname.toLowerCase();
  const p = pattern.toLowerCase();
  if (p.includes('*')) {
    const regex = new RegExp('^' + p.replace(/\./g, '\\.').replace(/\*/g, '[^.]+') + '$', 'i');
    return regex.test(h);
  }
  return h === p || h.endsWith(`.${p}`);
}

function isCustomBlocked(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    for (const allowed of CHALLENGE_ALLOWLIST) {
      if (hostMatches(host, allowed)) return null;
    }
    for (const bad of CUSTOM_BLOCKED_DOMAINS) {
      if (hostMatches(host, bad)) return `Ad/Tracker domain (${bad})`;
    }
    for (const rx of BLOCKED_URL_PATTERNS) {
      if (rx.test(url)) return 'Pop-under / push-ad script pattern';
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Initializes the EasyList + EasyPrivacy engine (`@ghostery/adblocker-electron`)
 * with on-disk binary caching in `userData` for instant startup.
 */
export async function initAdBlocker(): Promise<void> {
  stats.enabled = getSettings().adBlockEnabled;
  const cacheDir = getAppDirectories().cacheDir;
  await fs.promises.mkdir(cacheDir, { recursive: true });
  const cachePath = path.join(cacheDir, 'adblocker-engine.bin');

  try {
    const mod = await import('@ghostery/adblocker-electron');
    const ElectronBlocker = mod.ElectronBlocker;
    fromElectronDetails = mod.fromElectronDetails;

    ghosteryBlocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: cachePath,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
    stats.engineReady = true;
    emitStats();
  } catch (err) {
    // Even if EasyList download fails offline, our custom LewdZone + file-host rules & popup killer still run!
    console.warn('[AdShield] Prebuilt EasyList load skipped/deferred:', err);
    stats.engineReady = true;
    emitStats();
  }
}

/**
 * Attaches our multi-layer AdShield to an Electron Session:
 * 1. Custom LewdZone + Clickadu + JuicyAds + file-host network blocklist
 * 2. Ghostery EasyList + EasyPrivacy network blocker
 */
export function attachAdBlockerToSession(ses: Session): void {
  if (attachedSessions.has(ses)) return;
  attachedSessions.add(ses);

  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!stats.enabled) {
      callback({ cancel: false });
      return;
    }

    // Never block direct main-app dev server
    if (details.url.startsWith('http://localhost:5173')) {
      callback({ cancel: false });
      return;
    }

    const customReason = isCustomBlocked(details.url);
    if (customReason) {
      recordBlocked('request', details.url, customReason);
      callback({ cancel: true });
      return;
    }

    if (ghosteryBlocker && fromElectronDetails && typeof ghosteryBlocker.match === 'function') {
      try {
        const host = new URL(details.url).hostname;
        if (!CHALLENGE_ALLOWLIST.some((a) => hostMatches(host, a))) {
          const { match } = ghosteryBlocker.match(fromElectronDetails(details));
          if (match) {
            recordBlocked('request', details.url, 'EasyList / EasyPrivacy');
            callback({ cancel: true });
            return;
          }
        }
      } catch {
        // ignore URL parse errors
      }
    }

    callback({ cancel: false });
  });
}

/**
 * Attaches Popup Killer + Navigation Domain Guard to a child/modal BrowserWindow
 * (used for Tier 2 Safe Download View & Web/HTML games).
 */
export function hardenWindowAgainstAds(
  win: BrowserWindow,
  options?: { allowedDomains?: string[]; allowAnyCdnDownload?: boolean }
): void {
  const wc = win.webContents;

  // Hard popup & pop-under killer: deny every window.open / target=_blank hijack
  wc.setWindowOpenHandler(({ url }) => {
    recordBlocked('popup', url || 'about:blank', 'Pop-under / new-window blocked');
    return { action: 'deny' };
  });

  // Top-level navigation guard
  if (options?.allowedDomains && options.allowedDomains.length > 0) {
    const allowed = [...options.allowedDomains, ...CHALLENGE_ALLOWLIST];
    wc.on('will-navigate', (event, navUrl) => {
      if (!stats.enabled) return;
      try {
        const u = new URL(navUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
        const host = u.hostname.toLowerCase();

        // Always allow direct archive/binary download URLs on CDN subdomains
        if (
          options.allowAnyCdnDownload &&
          /\.(?:zip|rar|7z|tar|gz|apk|exe|dmg|bin|part\d+|001)(?:\?|$)/i.test(u.pathname)
        ) {
          return;
        }

        const customBad = isCustomBlocked(navUrl);
        if (customBad) {
          event.preventDefault();
          recordBlocked('navigation', navUrl, `Ad redirect blocked (${customBad})`);
          return;
        }

        const isAllowed = allowed.some((dom) => hostMatches(host, dom));
        if (!isAllowed) {
          // Allow same second-level domain redirects (e.g. dl2.host.com or cdn.host.com)
          const baseParts = host.split('.').slice(-2).join('.');
          const matchesSld = allowed.some((dom) => dom.split('.').slice(-2).join('.') === baseParts);
          if (!matchesSld) {
            event.preventDefault();
            recordBlocked('navigation', navUrl, 'Off-host ad redirect blocked');
          }
        }
      } catch {
        // ignore
      }
    });
  }
}
