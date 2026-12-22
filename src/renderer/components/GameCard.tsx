import { useEffect, useMemo, useState } from 'react';
import { Bookmark, BookmarkCheck, CheckCircle2, Eye } from 'lucide-react';
import type { GameSummary } from '../../shared/types';
import { normalizeGameSummary } from '../../shared/gameSummary';
import { getGameStateTone } from '../../shared/format';
import { AddToLibraryModal } from './AddToLibraryModal';
import { GameCover } from './GameCover';
import { Badge } from './ui/Badge';
import styles from './GameCard.module.scss';

interface GameCardProps {
  game: GameSummary;
  compact?: boolean;
  listMode?: boolean;
  installed?: boolean;
  bookmarked?: boolean;
  onOpen: (slug: string) => void;
}

/**
 * Storefront card. Hover cycles preview screenshots (the Heroic/
 * Steam pattern); installed games get a persistent marker (Heroic's
 * installed-first convention). SFW blur is handled globally via
 * `data-thumb` + the shell's `data-sfw` attribute.
 */
export function GameCard({ game, compact = false, listMode = false, installed = false, bookmarked = false, onOpen }: GameCardProps) {
  const [hovered, setHovered] = useState(false);
  const [imgIdx, setImgIdx] = useState(0);
  const [libraryOpen, setLibraryOpen] = useState(false);

  const display = useMemo(() => normalizeGameSummary(game), [game]);
  const images = display.previewImages;

  useEffect(() => {
    if (!hovered || images.length <= 1) {
      setImgIdx(0);
      return undefined;
    }
    const timer = setInterval(() => {
      setImgIdx((prev) => (prev + 1) % images.length);
    }, 1150);
    return () => clearInterval(timer);
  }, [hovered, images.length]);

  const activeSrc = images[imgIdx] || display.coverUrl;

  return (
    <>
    <button
      type="button"
      className={`${styles.card} ${listMode ? styles.listRow : ''}`}
      onClick={() => onOpen(display.slug)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <GameCover
        src={activeSrc}
        alt={display.title}
        listMode={listMode}
        left={
          <>
            {display.engine && (
              <Badge overlay tone="neutral">
                {display.engine}
              </Badge>
            )}
            {installed && (
              <Badge overlay tone="success">
                <CheckCircle2 size={11} /> Installed
              </Badge>
            )}
          </>
        }
        right={
          display.state ? (
            <Badge overlay tone={getGameStateTone(display.state)}>
              {display.state}
            </Badge>
          ) : undefined
        }
        bottom={
          display.views || images.length > 1 ? (
            <>
              <span className={styles.views}>
                {display.views && (
                  <>
                    <Eye size={11} /> {display.views}
                  </>
                )}
              </span>
              {images.length > 1 && (
                <span>
                  {imgIdx + 1}/{images.length}
                </span>
              )}
            </>
          ) : undefined
        }
      />

      <div className={styles.body}>
        <div className={styles.titleRow}>
          <h3 className={styles.title} title={display.title}>
            {display.title}
          </h3>
          {display.version && <span className={styles.version}>v{display.version}</span>}
        </div>

        {display.developer && <div className={styles.developer}>by {display.developer}</div>}
        {!compact && !listMode && display.excerpt && <p className={styles.excerpt}>{display.excerpt}</p>}

        <div className={styles.footer}>
          <div className={styles.platforms}>
            {display.platforms.slice(0, 4).map((p) => (
              <span key={p} className={styles.platformPill}>
                {p}
              </span>
            ))}
          </div>
          <span className={styles.footerRight}>
            {!installed && (
              <button
                type="button"
                className={styles.bookmarkButton}
                title={bookmarked ? 'In Library — manage collections' : 'Add to Library'}
                aria-label={bookmarked ? `${display.title} is in your library — manage collections` : `Add ${display.title} to library`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setLibraryOpen(true);
                }}
              >
                {bookmarked ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
              </button>
            )}
            {display.updatedAt && <span className={styles.updatedAt}>{display.updatedAt}</span>}
          </span>
        </div>
      </div>
    </button>
    {libraryOpen && (
      <AddToLibraryModal
        open={libraryOpen}
        payload={{
          slug: display.slug,
          title: display.title,
          developer: display.developer || '',
          engine: display.engine || '',
          coverUrl: display.coverUrl || '',
          version: display.version || '',
          tags: display.tags.map((t) => t.label),
          platform: display.platforms?.[0],
        }}
        onClose={() => setLibraryOpen(false)}
      />
    )}
    </>
  );
}
