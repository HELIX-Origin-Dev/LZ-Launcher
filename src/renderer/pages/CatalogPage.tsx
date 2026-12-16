import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, List, RefreshCw, SearchX } from 'lucide-react';
import type { AppSettings, CatalogQuery, CatalogResult, TagItem } from '../../shared/types';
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
 * pagination. The query lives in App state so Dashboard rails can
 * deep-link into a pre-filtered catalog.
 */
export function CatalogPage({
  query,
  onQueryChange,
  settings,
  onSettingsPatch,
  installedSlugs,
  openGame,
}: CatalogPageProps) {
  const [result, setResult] = useState<CatalogResult | null>(null);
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

  const fetchPage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await window.desktop?.store.getCatalog(query);
      setResult(res ?? null);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void fetchPage();
  }, [fetchPage]);

  const page = query.page || 1;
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
          <Button variant="secondary" size="sm" onClick={() => void fetchPage()} disabled={loading}>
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
            <Button variant="primary" onClick={() => void fetchPage()}>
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
              disabled={page <= 1}
              onClick={() => onQueryChange({ ...query, page: page - 1 })}
            >
              <ChevronLeft size={15} /> Previous
            </Button>
            <span className={styles.pageInfo}>
              Page {page} / {totalPages.toLocaleString()}
            </span>
            <Button
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => onQueryChange({ ...query, page: page + 1 })}
            >
              Next <ChevronRight size={15} />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
