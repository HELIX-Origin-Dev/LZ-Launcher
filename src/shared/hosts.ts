import type { ResolverTier } from './types';

export interface HostMeta {
  slug: string;
  label: string;
  tier: ResolverTier;
  notes: string;
  allowedDomains?: string[];
}

export const HOST_REGISTRY: Record<string, HostMeta> = {
  pixeldrain: {
    slug: 'pixeldrain',
    label: 'Pixeldrain',
    tier: 'native',
    notes: 'Direct REST API, resume support, SHA-256 verified (~6 GB/day free cap)',
    allowedDomains: ['pixeldrain.com'],
  },
  gofile: {
    slug: 'gofile',
    label: 'Gofile',
    tier: 'native',
    notes: 'Fast public API, uncapped speed, MD5 verified',
    allowedDomains: ['gofile.io'],
  },
  anonzip: {
    slug: 'anonzip',
    label: 'Anonzip',
    tier: 'native',
    notes: 'Clean 10s wait, direct download, SHA-256 verified',
    allowedDomains: ['anonzip.com'],
  },
  catbox: {
    slug: 'catbox',
    label: 'Catbox',
    tier: 'native',
    notes: 'Instant direct download (<=200 MB files)',
    allowedDomains: ['catbox.moe', 'files.catbox.moe'],
  },
  mega: {
    slug: 'mega',
    label: 'MEGA',
    tier: 'native',
    notes: 'Native encrypted stream (~5 GB / 6h free quota)',
    allowedDomains: ['mega.nz', 'mega.co.nz'],
  },
  fileknot: {
    slug: 'fileknot',
    label: 'FileKnot',
    tier: 'native',
    notes: 'Official LewdZone mirror (3s transfer + 15s wait, free speed cap)',
    allowedDomains: ['fileknot.io'],
  },
  transfaze: {
    slug: 'transfaze',
    label: 'Transfaze',
    tier: 'native',
    notes: 'Official LewdZone mirror (3s transfer, free speed cap)',
    allowedDomains: ['transfaze.com'],
  },
  buzzheavier: {
    slug: 'buzzheavier',
    label: 'Buzzheavier',
    tier: 'interactive',
    notes: 'Very fast uncapped speeds; opens in ad-blocked Safe Download View',
    allowedDomains: ['buzzheavier.com', 'bzzhr.co'],
  },
  bzzhr: {
    slug: 'buzzheavier',
    label: 'Buzzheavier',
    tier: 'interactive',
    notes: 'Very fast uncapped speeds; opens in ad-blocked Safe Download View',
    allowedDomains: ['buzzheavier.com', 'bzzhr.co'],
  },
  mediafire: {
    slug: 'mediafire',
    label: 'MediaFire',
    tier: 'interactive',
    notes: 'Opens in ad-blocked Safe Download View',
    allowedDomains: ['mediafire.com', 'download*.mediafire.com'],
  },
  vikingfile: {
    slug: 'vikingfile',
    label: 'Vikingfile',
    tier: 'interactive',
    notes: 'Human check via ad-blocked Safe Download View',
    allowedDomains: ['vikingfile.com', 'vik1ngf1le.online'],
  },
  akirabox: {
    slug: 'akirabox',
    label: 'AkiraBox',
    tier: 'interactive',
    notes: 'Human check via ad-blocked Safe Download View',
    allowedDomains: ['akirabox.com', 'akirabox.to'],
  },
  datanodes: {
    slug: 'datanodes',
    label: 'DataNodes',
    tier: 'interactive',
    notes: 'Human check via ad-blocked Safe Download View',
    allowedDomains: ['datanodes.to'],
  },
  workupload: {
    slug: 'workupload',
    label: 'Workupload',
    tier: 'interactive',
    notes: 'Human check via ad-blocked Safe Download View',
    allowedDomains: ['workupload.com'],
  },
  uploadhaven: {
    slug: 'uploadhaven',
    label: 'UploadHaven',
    tier: 'interactive',
    notes: 'Human check + countdown via ad-blocked Safe Download View',
    allowedDomains: ['uploadhaven.com'],
  },
  uploadnow: {
    slug: 'uploadnow',
    label: 'UploadNow',
    tier: 'interactive',
    notes: 'Opens in ad-blocked Safe Download View',
    allowedDomains: ['uploadnow.io'],
  },
  mixdrop: {
    slug: 'mixdrop',
    label: 'Mixdrop',
    tier: 'interactive',
    notes: 'Rotating mirror domains; ad-blocked Safe Download View',
    allowedDomains: ['mixdrop.ag', 'mixdrop.co', 'mixdrop.to', 'mxdrop.to', 'md3b0j6hj.com'],
  },
  mxdrop: {
    slug: 'mxdrop',
    label: 'Mixdrop',
    tier: 'interactive',
    notes: 'Mixdrop mirror domain; ad-blocked Safe Download View',
    allowedDomains: ['mxdrop.to', 'mixdrop.ag', 'mixdrop.to'],
  },
  md3b0j6hj: {
    slug: 'md3b0j6hj',
    label: 'Mixdrop Mirror',
    tier: 'interactive',
    notes: 'Mixdrop mirror domain; ad-blocked Safe Download View',
    allowedDomains: ['md3b0j6hj.com', 'mixdrop.ag', 'mxdrop.to'],
  },
  drive: {
    slug: 'drive',
    label: 'Google Drive',
    tier: 'interactive',
    notes: 'Google Drive mirror',
    allowedDomains: ['drive.google.com', 'drive.usercontent.google.com', 'docs.google.com'],
  },
  google: {
    slug: 'google',
    label: 'Google Drive',
    tier: 'interactive',
    notes: 'Google Drive mirror',
    allowedDomains: ['drive.google.com', 'drive.usercontent.google.com', 'docs.google.com'],
  },
  krakenfiles: {
    slug: 'krakenfiles',
    label: 'KrakenFiles',
    tier: 'interactive',
    notes: 'Opens in ad-blocked Safe Download View',
    allowedDomains: ['krakenfiles.com'],
  },
  filesfm: {
    slug: 'filesfm',
    label: 'Files.fm',
    tier: 'interactive',
    notes: 'Opens in ad-blocked Safe Download View',
    allowedDomains: ['files.fm'],
  },
  terminal: {
    slug: 'terminal',
    label: 'Terminal.lc',
    tier: 'dead',
    notes: 'Origin unreachable (legacy host)',
  },
  transfer: {
    slug: 'transfer',
    label: 'Transfer.sh',
    tier: 'dead',
    notes: 'Service shut down (legacy host)',
  },
  transfersh: {
    slug: 'transfersh',
    label: 'Transfer.sh',
    tier: 'dead',
    notes: 'Service shut down (legacy host)',
  },
  racaty: {
    slug: 'racaty',
    label: 'Racaty',
    tier: 'dead',
    notes: 'Unreachable (legacy host)',
  },
  anonfiles: {
    slug: 'anonfiles',
    label: 'AnonFiles',
    tier: 'dead',
    notes: 'Service shut down (legacy host)',
  },
  uptobox: {
    slug: 'uptobox',
    label: 'Uptobox',
    tier: 'dead',
    notes: 'Service shut down (legacy host)',
  },
};

export const DEFAULT_MIRROR_PRIORITY: string[] = [
  'pixeldrain',
  'gofile',
  'anonzip',
  'catbox',
  'mega',
  'fileknot',
  'transfaze',
  'buzzheavier',
  'mediafire',
  'vikingfile',
  'akirabox',
  'workupload',
  'datanodes',
  'uploadhaven',
  'uploadnow',
  'krakenfiles',
  'mixdrop',
  'mxdrop',
];

export function getHostMeta(slug: string): HostMeta {
  const key = (slug || '').toLowerCase().trim();
  if (HOST_REGISTRY[key]) return HOST_REGISTRY[key];
  return {
    slug: key || 'unknown',
    label: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'External Host',
    tier: 'interactive',
    notes: 'Opens in ad-blocked Safe Download View',
  };
}
