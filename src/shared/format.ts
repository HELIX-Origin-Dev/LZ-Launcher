export function formatBytes(bytes: number | undefined | null): string {
  if (!bytes || bytes <= 0 || !Number.isFinite(bytes)) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number | undefined | null): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '—';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

export function formatPlaytime(totalSeconds: number | undefined | null): string {
  if (!totalSeconds || totalSeconds < 60) return '< 1 min';
  const mins = Math.floor(totalSeconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = totalSeconds / 3600;
  return `${hrs >= 10 ? hrs.toFixed(0) : hrs.toFixed(1)} hrs`;
}

export function formatShortDate(timestamp: number | undefined | null): string {
  if (!timestamp) return 'Never';
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'neutral';

export function getGameStateTone(state: string | undefined): BadgeTone {
  const s = (state || '').toLowerCase();
  if (s.includes('finish')) return 'success';
  if (s.includes('ongoing')) return 'accent';
  if (s.includes('demo')) return 'info';
  if (s.includes('onhold') || s.includes('hold')) return 'warning';
  if (s.includes('abandon')) return 'danger';
  return 'neutral';
}

export function getPlatformLabel(platform: string): string {
  switch (platform.toLowerCase()) {
    case 'windows':
    case 'pc':
      return 'Windows';
    case 'mac':
      return 'macOS';
    case 'linux':
      return 'Linux';
    case 'android':
      return 'Android';
    case 'cg':
      return 'CG Pack';
    case 'web':
      return 'Web / Browser';
    default:
      return platform;
  }
}

export function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `game-${Date.now()}`;
}
