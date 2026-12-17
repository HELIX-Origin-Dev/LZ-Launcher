import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  Gamepad2,
  List,
  RefreshCw,
  Star,
} from 'lucide-react';
import type { GameSummary, ProfileListItem } from '../../shared/types';
import { isSlugTitle, normalizeGameSummary } from '../../shared/gameSummary';
import { GameCover } from './GameCover';
import { Button } from './ui/Button';
import { EmptyState } from './ui/EmptyState';
import styles from './ListGamesView.module.scss';

interface ListGamesViewProps {
  title: string;
  description?: string;
  /** Static meta segments (author, saves, visibility…) under the title. */
  metaItems?: string[];
  /** View count chip with eye icon, when the source provides one. */
  views?: number;
  externalUrl?: string;
  /** Games loader (list games / developer games — same row shape). */
  loadGames: () => Promise<GameSummary[]>;
  /** Identity key: changing it resets page/sort/selection. */
  loadKey: string;
  backLabel: string;
  onBack: () => void;
  openGame: (slug: string) => void;
  blur?: boolean;
}

type SortMode = 'rank' | 'views' | 'updated';

/** Fixed number of list items per page, sized to fit beside the preview sidebar. */
const PAGE_SIZE = 6;

const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: 'rank', label: 'Rank' },
  { id: 'views', label: 'Most viewed' },
  { id: 'updated', label: 'Recently updated' },
];

/** Parses compact view counts ("2M", "1.2k", "35.4K", plain numbers). */
function parseViewCount(value?: string): number {
  if (!value) return 0;
  const match = value.match(/([\d,.]+)\s*([kmb])?/i);
  if (!match) return 0;
  const amount = Number.parseFloat(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount)) return 0;
  const suffix = match[2]?.toLowerCase();
  const multiplier = suffix === 'b' ? 1_000_000_000 : suffix === 'm' ? 1_000_000 : suffix ? 1_000 : 1;
  return amount * multiplier;
}

function gameMetaLine(game: GameSummary): string {
  return [game.developer, game.state, game.version, game.engine]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(' · ');
}

/**
 * In-app list detail, mirroring the site's list page: title/meta/
 * description header, Rank / Most viewed / Recently updated sort tabs,
 * ranked game rows, and a selected-game preview pane. Rows select the
 * preview; the preview button opens the in-app Game Detail.
 */
export function ListGamesView({
  title,
  description,
  metaItems,
  views,
  externalUrl,
  loadGames,
  loadKey,
  backLabel,
  onBack,
  openGame,
  blur,
}: ListGamesViewProps) {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('rank');
  const [page, setPage] = useState(1);
  const [selectedSlug, setSelectedSlug] = useState('');

  const prevItemKeyRef = useRef(loadKey);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    if (prevItemKeyRef.current !== loadKey) {
      prevItemKeyRef.current = loadKey;
      setPage(1);
      setSortMode('rank');
      setSelectedSlug('');
    }
    (async () => {
      try {
        const res = await loadGames();
        if (cancelled || !res) return;
        setGames(res);

        // List rows parsed from the list page can be sparse (cover+title
        // only). Enrich progressively from canonical Game Detail in
        // batches of 4 so row meta and the preview pane fill in without
        // blocking the initial render.
        const needsEnrichment = (g: GameSummary) =>
          !g.excerpt || !g.developer || !g.state || typeof g.rating !== 'number' || !g.tags?.length;
        const enriched = [...res];
        const targets = res
          .map((g, i) => ({ g, i }))
          .filter(({ g }) => needsEnrichment(g));
        const BATCH = 4;
        for (let start = 0; start < targets.length; start += BATCH) {
          if (cancelled) return;
          const batch = targets.slice(start, start + BATCH);
          await Promise.all(
            batch.map(async ({ g, i }) => {
              try {
                const detail = await window.desktop?.store.getGameDetail(g.slug);
                if (!detail) return;
                const merged: GameSummary = { ...enriched[i] };
                if (!merged.developer && detail.developer) merged.developer = detail.developer;
                if (!merged.state && detail.state) merged.state = detail.state;
                if (!merged.engine && detail.engine) merged.engine = detail.engine;
                if (!merged.version && detail.version) merged.version = detail.version;
                if (!merged.excerpt && detail.synopsis) merged.excerpt = detail.synopsis;
                if (!merged.views && detail.views) merged.views = detail.views;
                if (!merged.releasedAt && detail.releaseDate) merged.releasedAt = detail.releaseDate;
                if (merged.rating === undefined && detail.rating?.votes > 0) {
                  merged.rating = detail.rating.average;
                }
                if (merged.ratingVotes === undefined && detail.rating?.votes > 0) {
                  merged.ratingVotes = detail.rating.votes;
                }
                if (!merged.tags?.length && detail.tags?.length) merged.tags = detail.tags;
                if (detail.screenshots?.length) {
                  merged.previewImages = [
                    ...new Set([merged.coverUrl, ...detail.screenshots].filter(Boolean)),
                  ];
                  merged.imageCount = merged.previewImages.length;
                }
                if (isSlugTitle(merged.title, merged.slug) && detail.title) {
                  merged.title = detail.title;
                }
                enriched[i] = normalizeGameSummary(merged);
              } catch {
                // Keep the sparse list row; enrichment is best-effort.
              }
            })
          );
          if (!cancelled) setGames([...enriched]);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load games.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // loadGames is a fresh closure per render at call sites; loadKey scopes reloads.
  }, [loadKey]);

  const sortedGames = useMemo(() => {
    const copy = [...games];
    if (sortMode === 'views') {
      copy.sort((a, b) => parseViewCount(b.views) - parseViewCount(a.views));
    } else if (sortMode === 'updated') {
      copy.sort(
        (a, b) =>
          (Date.parse(b.updatedAt || b.releasedAt || '') || 0) -
          (Date.parse(a.updatedAt || a.releasedAt || '') || 0)
      );
    }
    return copy;
  }, [games, sortMode]);

  useEffect(() => {
    if (sortedGames.length === 0) return;
    if (!sortedGames.some((g) => g.slug === selectedSlug)) {
      setSelectedSlug(sortedGames[0].slug);
    }
  }, [sortedGames, selectedSlug]);

  const selected = sortedGames.find((g) => g.slug === selectedSlug) || sortedGames[0];

  const totalPages = Math.max(1, Math.ceil(sortedGames.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = sortedGames.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const previewShots = selected
    ? (selected.previewImages || []).filter((src) => src && src !== selected.coverUrl)
    : [];
  const previewMain = selected ? selected.coverUrl || selected.previewImages?.[0] || '' : '';

  const gamesLabel = games.length > 0 ? `${games.length} game${games.length === 1 ? '' : 's'}` : '';

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={13} /> {backLabel}
        </Button>
        {externalUrl && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void window.desktop?.app.openExternal(externalUrl)}
          >
            <ExternalLink size={13} /> Open on LewdZone
          </Button>
        )}
      </div>

      <div className={styles.header}>
        <h2>{title}</h2>
        {(gamesLabel || views !== undefined || (metaItems && metaItems.length > 0)) && (
          <div className={styles.meta}>
            {gamesLabel && <span>{gamesLabel}</span>}
            {views !== undefined && (
              <span className={styles.metaItem}>
                <Eye size={12} /> {views.toLocaleString()}
              </span>
            )}
            {(metaItems || []).map((m) => (
              <span key={m}>{m}</span>
            ))}
          </div>
        )}
        {description && <p className={styles.description}>{description}</p>}
      </div>

      {loading ? (
        <EmptyState
          icon={<RefreshCw size={20} />}
          title="Loading games..."
          description="Fetching the games."
        />
      ) : loadError ? (
        <EmptyState
          icon={<List size={22} />}
          title="Couldn't load games"
          description={loadError}
        />
      ) : games.length === 0 ? (
        <EmptyState
          icon={<List size={22} />}
          title="No games found"
          description="Games will appear here."
        />
      ) : (
        <div className={styles.layout}>
          <div className={styles.rowsCol}>
            <div className={styles.sortRow}>
              <span className={styles.sortLabel}>Sort:</span>
              {SORT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`${styles.sortBtn} ${sortMode === option.id ? styles.sortBtnActive : ''}`}
                  onClick={() => {
                    setSortMode(option.id);
                    setPage(1);
                  }}
                  aria-pressed={sortMode === option.id}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className={styles.rows}>
              {pageItems.map((game) => {
                const meta = gameMetaLine(game);
                const active = selected?.slug === game.slug;
                return (
                  <button
                    key={game.slug}
                    type="button"
                    className={`${styles.gameRow} ${active ? styles.gameRowActive : ''}`}
                    onClick={() => setSelectedSlug(game.slug)}
                    aria-label={`Preview ${game.title}`}
                    aria-pressed={active}
                  >
                    {game.coverUrl ? (
                      <img
                        className={`${styles.rowThumb} ${blur ? styles.blurred : ''}`}
                        src={game.coverUrl}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <span className={styles.rowThumbFallback}>
                        <Gamepad2 size={20} />
                      </span>
                    )}
                    <span className={styles.rowBody}>
                      <strong>{game.title}</strong>
                      {meta && <span className={styles.rowMeta}>{meta}</span>}
                      {game.excerpt && <span className={styles.rowExcerpt}>{game.excerpt}</span>}
                      <span className={styles.rowStats}>
                        {typeof game.rating === 'number' && game.rating > 0 && (
                          <span className={styles.statItem}>
                            <Star size={12} fill="currentColor" /> {game.rating.toFixed(1)}
                          </span>
                        )}
                        {game.views && (
                          <span className={styles.statItem}>
                            <Eye size={12} /> {game.views}
                          </span>
                        )}
                        {game.updatedAt && <span>{game.updatedAt}</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className={styles.pager}>
              <button
                type="button"
                className={styles.pagerBtn}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                aria-label="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span>
                Page {safePage} of {totalPages}
              </span>
              <button
                type="button"
                className={styles.pagerBtn}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                aria-label="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>

          {selected && (
            <aside className={styles.previewCol}>
              <div className={styles.previewMain}>
                <GameCover src={previewMain} alt={selected.title} blurred={blur} />
              </div>
              {previewShots.length > 0 && (
                <div className={styles.previewThumbs} aria-hidden="true">
                  {previewShots.slice(0, 4).map((src, i) => (
                    <img
                      key={`${src}-${i}`}
                      className={`${styles.previewThumb} ${blur ? styles.blurred : ''}`}
                      src={src}
                      alt=""
                      loading="lazy"
                    />
                  ))}
                </div>
              )}
              <h3>{selected.title}</h3>
              {gameMetaLine(selected) && (
                <span className={styles.previewMeta}>{gameMetaLine(selected)}</span>
              )}
              <span className={styles.rowStats}>
                {typeof selected.rating === 'number' && selected.rating > 0 && (
                  <span className={styles.statItem}>
                    <Star size={12} fill="currentColor" /> {selected.rating.toFixed(1)}
                    {selected.ratingVotes ? ` (${selected.ratingVotes.toLocaleString()})` : ''}
                  </span>
                )}
                {selected.views && (
                  <span className={styles.statItem}>
                    <Eye size={12} /> {selected.views} views
                  </span>
                )}
                {selected.updatedAt && <span>Updated {selected.updatedAt}</span>}
              </span>
              {selected.excerpt && (
                <p key={selected.slug} className={styles.previewExcerpt}>
                  {selected.excerpt}
                </p>
              )}
              {selected.tags?.length > 0 && (
                <span className={styles.previewTags}>
                  {selected.tags.map((tag) => tag.label).join(' · ')}
                </span>
              )}
              <div className={styles.previewActions}>
                <Button variant="primary" size="sm" onClick={() => openGame(selected.slug)}>
                  <Download size={13} /> Download
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openGame(selected.slug)}>
                  Details <ArrowUpRight size={13} />
                </Button>
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}

/** Adapter: a LewdZone list item → ListGamesView props. */
export function profileListViewProps(item: ProfileListItem): Omit<ListGamesViewProps, 'onBack' | 'openGame' | 'blur'> {
  return {
    title: item.title,
    description: item.description,
    externalUrl: item.url,
    views: item.viewCount,
    metaItems: [
      item.author ? `by ${item.author}` : '',
      item.saveCount !== undefined ? `${item.saveCount} save${item.saveCount === 1 ? '' : 's'}` : '',
      item.visibility || '',
      item.isAutomatic ? 'Auto-updated' : '',
    ].filter(Boolean),
    loadGames: async () => (await window.desktop?.store.getListGames(item.url || item.id)) || [],
    loadKey: `${item.id || ''}|${item.url || ''}`,
    backLabel: 'Back to Lists',
  };
}
