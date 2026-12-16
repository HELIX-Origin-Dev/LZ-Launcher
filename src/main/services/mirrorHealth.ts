import type { MirrorHealthRecord, MirrorHealthStatus, MirrorLink } from '../../shared/types';

const healthByKey = new Map<string, MirrorHealthRecord>();
const hostQuotaUntil = new Map<string, number>();

export function mirrorHealthKey(mirror: Pick<MirrorLink, 'host' | 'token' | 'directUrl' | 'id'>): string {
  if (mirror.token) return `tok:${mirror.token.slice(0, 48)}`;
  if (mirror.directUrl) return `url:${mirror.directUrl}`;
  return `id:${mirror.id}`;
}

export function recordMirrorHealth(
  mirror: Pick<MirrorLink, 'host' | 'token' | 'directUrl' | 'id'>,
  status: MirrorHealthStatus,
  detail?: string
): void {
  const key = mirrorHealthKey(mirror);
  healthByKey.set(key, {
    key,
    host: mirror.host,
    status,
    detail,
    updatedAt: Date.now(),
  });

  // Track temporary host-level IP quotas (e.g., MEGA EOVERQUOTA / Pixeldrain daily throttle)
  if (status === 'quota') {
    hostQuotaUntil.set(mirror.host.toLowerCase(), Date.now() + 30 * 60 * 1000);
  } else if (status === 'ok') {
    hostQuotaUntil.delete(mirror.host.toLowerCase());
  }
}

export function getMirrorHealthFor(
  mirror: Pick<MirrorLink, 'host' | 'token' | 'directUrl' | 'id'>
): MirrorHealthRecord | null {
  const direct = healthByKey.get(mirrorHealthKey(mirror));
  if (direct) return direct;

  const quotaExp = hostQuotaUntil.get(mirror.host.toLowerCase());
  if (quotaExp && Date.now() < quotaExp) {
    return {
      key: `host:${mirror.host}`,
      host: mirror.host,
      status: 'quota',
      detail: 'Temporary host quota/throttle detected in this session',
      updatedAt: Date.now(),
    };
  }
  return null;
}

export function getAllMirrorHealth(): Record<string, MirrorHealthRecord> {
  const out: Record<string, MirrorHealthRecord> = {};
  for (const [k, v] of healthByKey.entries()) {
    out[k] = v;
  }
  return out;
}

export function classifyMirrorError(message: string): MirrorHealthStatus {
  const m = (message || '').toLowerCase();
  if (/404|not found|removed|expired|deleted|defunct|shut down/.test(m)) return 'dead';
  if (/quota|eoverquota|bandwidth|throttl|limit reached|too many requests|429/.test(m)) return 'quota';
  return 'failed';
}
