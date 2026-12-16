import { useEffect, useMemo, useState } from 'react';
import { Download, Layers, ShieldCheck, Zap } from 'lucide-react';
import type {
  GameDetail,
  MirrorHealthRecord,
  MirrorLink,
  MirrorPlatform,
} from '../../shared/types';
import { getHostMeta } from '../../shared/hosts';
import { getPlatformLabel } from '../../shared/format';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import styles from './MirrorPickerModal.module.scss';

interface MirrorPickerModalProps {
  open: boolean;
  game: GameDetail;
  preferredPlatform: MirrorPlatform;
  onClose: () => void;
  onSelectMirror: (mirror: MirrorLink) => void;
  onSelectSplitGroup: (mirrors: MirrorLink[]) => void;
}

/**
 * Stepped install picker: platform tabs, split-archive groups first
 * (auto-download all parts + extract), then community and official
 * mirrors with tier and live health badges.
 */
export function MirrorPickerModal({
  open,
  game,
  preferredPlatform,
  onClose,
  onSelectMirror,
  onSelectSplitGroup,
}: MirrorPickerModalProps) {
  const availablePlatforms = useMemo(() => {
    const set = new Set<MirrorPlatform>();
    for (const m of game.mirrors) set.add(m.platform);
    return [...set];
  }, [game.mirrors]);

  const [platform, setPlatform] = useState<MirrorPlatform>(
    availablePlatforms.includes(preferredPlatform) ? preferredPlatform : availablePlatforms[0] || preferredPlatform
  );
  const [healthMap, setHealthMap] = useState<Record<string, MirrorHealthRecord>>({});

  useEffect(() => {
    if (!open) return;
    if (!availablePlatforms.includes(platform) && availablePlatforms.length > 0) {
      setPlatform(
        availablePlatforms.includes(preferredPlatform) ? preferredPlatform : availablePlatforms[0]
      );
    }
    void window.desktop?.downloads
      .getMirrorHealth()
      .then(setHealthMap)
      .catch(() => setHealthMap({}));
  }, [open, game.slug, availablePlatforms, preferredPlatform, platform]);

  const getHealth = (mirror: MirrorLink): MirrorHealthRecord | undefined => {
    if (mirror.token && healthMap[`tok:${mirror.token.slice(0, 48)}`]) {
      return healthMap[`tok:${mirror.token.slice(0, 48)}`];
    }
    if (mirror.directUrl && healthMap[`url:${mirror.directUrl}`]) {
      return healthMap[`url:${mirror.directUrl}`];
    }
    return healthMap[`id:${mirror.id}`];
  };

  const filtered = useMemo(
    () => game.mirrors.filter((m) => m.platform === platform),
    [game.mirrors, platform]
  );

  const splitGroups = useMemo(() => {
    const groups = new Map<string, MirrorLink[]>();
    for (const m of filtered) {
      if (!m.splitGroup || !m.splitPart) continue;
      const key = `${m.host}::${m.splitGroup}`;
      const list = groups.get(key) || [];
      list.push(m);
      groups.set(key, list);
    }
    return [...groups.values()].filter((g) => g.length > 1);
  }, [filtered]);

  const official = filtered.filter((m) => m.source === 'official' && !m.splitPart);
  const community = filtered.filter((m) => m.source !== 'official' && !m.splitPart);

  const renderRow = (mirror: MirrorLink) => {
    const meta = getHostMeta(mirror.host);
    const isDead = mirror.tier === 'dead';
    const health = getHealth(mirror);
    return (
      <div key={mirror.id} className={styles.mirrorRow}>
        <div className={styles.mirrorInfo}>
          <div className={styles.mirrorTitle}>
            <span>{mirror.hostLabel}</span>
            {mirror.tier === 'native' && (
              <Badge tone="success" >
                <Zap size={10} /> Auto
              </Badge>
            )}
            {mirror.tier === 'interactive' && (
              <Badge tone="info">
                <ShieldCheck size={10} /> Safe View
              </Badge>
            )}
            {isDead && <Badge tone="danger">Legacy / Dead</Badge>}
            {health?.status === 'ok' && <Badge tone="success">Verified Live</Badge>}
            {health?.status === 'quota' && <Badge tone="warning">Quota Cap</Badge>}
            {health?.status === 'dead' && <Badge tone="danger">404 / Expired</Badge>}
            {health?.status === 'failed' && <Badge tone="warning">Recent Error</Badge>}
            <Badge tone="neutral">{mirror.variant}</Badge>
          </div>
          <div className={styles.mirrorMeta}>{meta.notes}</div>
        </div>
        <Button
          variant={mirror.tier === 'native' ? 'primary' : 'secondary'}
          size="sm"
          disabled={isDead}
          onClick={() => {
            onSelectMirror(mirror);
            onClose();
          }}
        >
          <Download size={13} /> Download
        </Button>
      </div>
    );
  };

  return (
    <Modal open={open} title={`Select Download Mirror — ${game.title}`} onClose={onClose}>
      <p className={styles.subtitle}>
        Transfer links are resolved automatically via API with zero pop-under ads.
      </p>
      <div className={styles.tabs}>
        {availablePlatforms.map((p) => (
          <button
            key={p}
            type="button"
            className={`${styles.tab} ${platform === p ? styles.tabActive : ''}`}
            onClick={() => setPlatform(p)}
          >
            {getPlatformLabel(p)}
          </button>
        ))}
      </div>

      {splitGroups.length > 0 && (
        <div className={styles.section}>
          <h4 className={styles.sectionTitle}>Multi-Part Split Archives (Auto-Download & Extract)</h4>
          {splitGroups.map((group) => {
            const first = group[0];
            return (
              <div key={`${first.host}-${first.splitGroup}`} className={styles.splitCard}>
                <div className={styles.mirrorInfo}>
                  <div className={styles.mirrorTitle}>
                    <Layers size={14} />
                    <span>
                      {first.hostLabel} — {first.splitGroup} ({group.length} parts)
                    </span>
                  </div>
                  <div className={styles.mirrorMeta}>
                    Downloads all {group.length} parts sequentially and extracts automatically.
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onSelectSplitGroup(group);
                    onClose();
                  }}
                >
                  <Download size={13} /> Install All Parts
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {community.length > 0 && (
        <div className={styles.section}>
          <h4 className={styles.sectionTitle}>Community Mirrors (Fastest Uncapped Hosts)</h4>
          <div className={styles.list}>{community.map(renderRow)}</div>
        </div>
      )}

      {official.length > 0 && (
        <div className={styles.section}>
          <h4 className={styles.sectionTitle}>Official LewdZone Mirrors (3s Transfer Wait)</h4>
          <div className={styles.list}>{official.map(renderRow)}</div>
        </div>
      )}
    </Modal>
  );
}
