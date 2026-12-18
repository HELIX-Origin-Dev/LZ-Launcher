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
];

export function isSupportedHost(slug: string): boolean {
  const key = (slug || '').toLowerCase().trim();
  return HOST_REGISTRY[key]?.tier === 'native';
}

export function getHostMeta(slug: string): HostMeta {
  const key = (slug || '').toLowerCase().trim();
  if (HOST_REGISTRY[key]) return HOST_REGISTRY[key];
  return {
    slug: key || 'unknown',
    label: key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Unsupported Host',
    tier: 'dead',
    notes: 'Removed / unsupported browser-only host',
  };
}
