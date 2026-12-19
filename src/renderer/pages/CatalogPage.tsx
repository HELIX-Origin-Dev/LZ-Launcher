import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, List, RefreshCw, SearchX } from 'lucide-react';
import type { AppSettings, CatalogQuery, LzFeedPageResponse, TagItem } from '../../shared/types';
import { useIsMobile } from '../app/useIsMobile';
import { FilterBar } from '../components/FilterBar';
import { GameCard } from '../components/GameCard';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import type { OpenGame } from '../routes';
import styles from './CatalogPage.module.scss';

interface CatalogPageProps {
  query: CatalogQuery;
  onQueryChange: (query: CatalogQuery) => void;
  settings: AppSettings | null;
  onSettingsPatch: (patch: Partial<AppSettings>) => Promise<void>;
  installedSlugs: Set<string>;
  openGame: OpenGame;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Live LewdZone catalog: keyword/platform/engine/status/sort/tag
 * filters (FilterBar), persisted grid/list view mode, and
 * pagination backed by the main-process Dual-Phase API Engine
 * (4×8 = 32 slots on desktop; single column × 8 items on mobile).
 */
const DESKTOP_PAGE_SIZE = 32;
const MOBILE_PAGE_SIZE = 8;

export function CatalogPage({
  query,
  onQueryChange,
  settings,
  onSettingsPatch,
  installedSlugs,
  openGame,
}: CatalogPageProps) {
  const isMobile = useIsMobile();
  const pageSize = isMobile ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE;
  const [result, setResult] = useState<LzFeedPageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState<TagItem[]>([]);
  const isList = settings?.viewMode === 'list';

  useEffect(() => {
    let alive = true;
    void window.desktop?.store
      .getTags()
      .then((value) => {
        if (alive) setTags(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const reqIdRef = useRef(0);
  const page = Math.max(1, query.page || 1);

  const fetchPage = useCallback(
    async (forceRefresh = false) => {
      const reqId = ++reqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await window.desktop?.store.getFeedPage({
          query,
          page,
          pageSize,
          forceRefresh,
        });
        if (reqId !== reqIdRef.current) return;
        setResult(res ?? null);
      } catch (err: unknown) {
        if (reqId !== reqIdRef.current) return;
        setError(errorMessage(err));
      } finally {
        if (reqId === reqIdRef.current) setLoading(false);
      }
    },
    [query, page, pageSize]
  );

  useEffect(() => {
    void fetchPage(false);
  }, [fetchPage]);

  const totalPages = result?.totalPages || 1;

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1>Browse Catalog</h1>
          <p>
            {result
              ? `Page ${result.page} of ${result.totalPages.toLocaleString()} · Showing ${result.games.length} titles`
              : 'Searching live LewdZone catalog...'}
          </p>
        </div>
        <div className={styles.headerControls}>
          <Button
            variant={isList ? 'secondary' : 'primary'}
            size="sm"
            onClick={() => void onSettingsPatch({ viewMode: 'grid' })}
            title="Grid View"
            aria-label="Grid view"
          >
            <LayoutGrid size={13} />
          </Button>
          <Button
            variant={isList ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => void onSettingsPatch({ viewMode: 'list' })}
            title="Compact List View"
            aria-label="List view"
          >
            <List size={13} />
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void fetchPage(true)} disabled={loading}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
      </div>

      <FilterBar query={query} tags={tags} onChange={onQueryChange} />

      {loading ? (
        <div className={styles.grid}>
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className={styles.skeleton} />
          ))}
        </div>
      ) : error ? (
        <EmptyState
          icon={<RefreshCw size={22} />}
          title="Catalog request failed"
          description={error}
          action={
            <Button variant="primary" onClick={() => void fetchPage(true)}>
              Try Again
            </Button>
          }
        />
      ) : !result || result.games.length === 0 ? (
        <EmptyState
          icon={<SearchX size={22} />}
          title="No games matched your filters"
          description="Try broadening your search terms, changing platform/engine filters, or clearing excluded tags."
        />
      ) : (
        <>
          <div className={isList ? styles.listLayout : styles.grid}>
            {result.games.map((g) => (
              <GameCard key={g.slug} game={g} listMode={isList} installed={installedSlugs.has(g.slug)} onOpen={openGame} />
            ))}
          </div>

          <div className={styles.pagination}>
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => onQueryChange({ ...query, page: page - 1 })}
            >
              <ChevronLeft size={14} /> Previous
            </Button>
            <span className={styles.pageInfo}>
              Page {page} / {totalPages.toLocaleString()}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onQueryChange({ ...query, page: page + 1 })}
            >
              Next <ChevronRight size={14} />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
