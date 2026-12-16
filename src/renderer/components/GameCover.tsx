import { useState, type ReactNode } from 'react';
import { Gamepad2 } from 'lucide-react';
import styles from './GameCover.module.scss';

interface GameCoverProps {
  src?: string;
  alt: string;
  /** SFW cover blur (Settings → Privacy) — the global stylesheet does the work via data-thumb. */
  blurred?: boolean;
  listMode?: boolean;
  left?: ReactNode;
  right?: ReactNode;
  bottom?: ReactNode;
}

/**
 * Cover art with graceful fallback. Images carry `data-thumb` so the
 * SFW blur rule in global.scss applies when an ancestor sets
 * `[data-sfw='true']` (App shell) — hover/focus reveals.
 */
export function GameCover({ src, alt, listMode = false, left, right, bottom }: GameCoverProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(src) && !failed;

  return (
    <div className={`${styles.cover} ${listMode ? styles.listMode : ''}`}>
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          data-thumb=""
          className={styles.image}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className={styles.fallback} aria-hidden="true">
          <Gamepad2 size={28} />
        </div>
      )}
      {(left || right) && (
        <div className={styles.topRow}>
          <div className={styles.topLeft}>{left}</div>
          <div className={styles.topRight}>{right}</div>
        </div>
      )}
      {bottom && <div className={styles.bottomRow}>{bottom}</div>}
    </div>
  );
}
