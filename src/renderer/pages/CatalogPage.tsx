import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, List, RefreshCw, SearchX } from 'lucide-react';
import type { AppSettings, CatalogQuery, LzFeedPageResponse, TagItem } from '../../shared/types';
import { useGridColumns } from '../app/useGridColumns';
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
  bookmarkedSlugs: Set<string>;
  openGame: OpenGame;
  /** Publishes pagination controls into the shell dock (bottom bar frame). */
  onPagination?: (node: ReactNode | null) => void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Live LewdZone catalog: keyword/platform/engine/status/sort/tag
 * filters (FilterBar), persisted grid/list view mode, and
 * pagination backed by the main-process Dual-Phase API Engine.
 * Smart grid (NH Reader pattern): pageSize = rendered cols × 4 rows
 * from useGridColumns, so pages always fill complete rows.
 */

export function CatalogPage({
  query,
  onQueryChange,
  settings,
  onSettingsPatch,
  installedSlugs,
  bookmarkedSlugs,
  openGame,
  onPagination,
}: CatalogPageProps) {
  const { pageSize } = useGridColumns();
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

  // Resizing can change pageSize and shrink totalPages below the
  // current page — clamp back into range (refetch follows via deps).
  useEffect(() => {
    if (result && page > totalPages) {
      onQueryChange({ ...query, page: totalPages });
    }
  }, [result, page, totalPages, query, onQueryChange]);

  // Pagination lives in the shell dock (bottom-bar frame), directly
  // attached — never an in-flow/sticky bar that drifts while scrolling.
  useEffect(() => {
    if (!onPagination) return;
    if (!result || result.games.length === 0) {
      onPagination(null);
      return;
    }
    onPagination(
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
      </div>,
    );
    return () => onPagination(null);
  }, [result, page, totalPages, query, onQueryChange, onPagination]);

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
          {Array.from({ length: pageSize }).map((_, i) => (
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
              <GameCard key={g.slug} game={g} listMode={isList} installed={installedSlugs.has(g.slug)} bookmarked={bookmarkedSlugs.has(g.slug)} onOpen={openGame} />
            ))}
          </div>

        </>
      )}
    </div>
  );
}
