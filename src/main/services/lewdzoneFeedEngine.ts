/**
 * Phase 2 of the Dual-Phase API Engine: `LewdzoneFeedEngine`.
 *
 * Site-specific local filter and deterministic slug/ID-slot engine coupled to
 * `lewdzoneClient.getCatalog` (which speaks to `lewdzone.com` through Phase 1
 * `BrowserAPIEngine` + off-thread worker HTML parser + encrypted two-tier
 * in-memory/disk `TtlCache`).
 *
 * Guarantees:
 *  - Strict disjoint UI slices `[(page - 1) * pageSize, page * pageSize)`
 *    (32 slots = 4 rows × 8 cols on desktop, 10 on mobile).
 *  - Zero duplicate games across pages (`Page 1 -> 2 -> 3`).
 *  - Zero upstream calls on Back, Prev, or revisiting earlier pages.
 *  - Per-scope async lock prevents duplicate concurrent upstream fetches.
 */
import type {
  CatalogQuery,
  GameSummary,
  LzFeedPageRequest,
  LzFeedPageResponse,
} from '../../shared/types';
import { getCatalog, invalidateCatalogCache } from './lewdzoneClient';

interface ScopePool {
  orderedSlugs: string[];
  seenSlugs: Set<string>;
  itemsBySlug: Map<string, GameSummary>;
  nextUpstreamPage: number;
  totalUpstreamPages: number;
  upstreamPerPage: number;
  exhausted: boolean;
  title: string;
  lock: Promise<void>;
}

const MAX_SCOPES = 32;
const MAX_UPSTREAM_PAGES_PER_TURN = 4;

const pools = new Map<string, ScopePool>();

function buildScopeKey(query: CatalogQuery): string {
  const { page: _ignorePage, ...rest } = query;
  void _ignorePage;
  return JSON.stringify({
    ...rest,
    tags: [...(rest.tags ?? [])].sort(),
    excludeTags: [...(rest.excludeTags ?? [])].sort(),
  });
}

function getOrCreatePool(scopeKey: string): ScopePool {
  const existing = pools.get(scopeKey);
  if (existing) {
    pools.delete(scopeKey);
    pools.set(scopeKey, existing);
    return existing;
  }
  if (pools.size >= MAX_SCOPES) {
    const oldest = pools.keys().next().value;
    if (oldest !== undefined) pools.delete(oldest);
  }
  const created: ScopePool = {
    orderedSlugs: [],
    seenSlugs: new Set<string>(),
    itemsBySlug: new Map<string, GameSummary>(),
    nextUpstreamPage: 1,
    totalUpstreamPages: 1,
    upstreamPerPage: 24,
    exhausted: false,
    title: 'Browse Catalog',
    lock: Promise.resolve(),
  };
  pools.set(scopeKey, created);
  return created;
}

async function runLocked<T>(pool: ScopePool, fn: () => Promise<T>): Promise<T> {
  const prev = pool.lock;
  let release!: () => void;
  pool.lock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function clearFeedPools(): void {
  pools.clear();
}

export async function getFeedPage(req: LzFeedPageRequest): Promise<LzFeedPageResponse> {
  const page = Math.max(1, Math.floor(req.page || 1));
  const pageSize = Math.max(1, Math.min(64, Math.floor(req.pageSize || 32)));
  const query = req.query ?? {};
  const scopeKey = buildScopeKey(query);

  if (req.forceRefresh) {
    pools.delete(scopeKey);
    invalidateCatalogCache();
  }

  const pool = getOrCreatePool(scopeKey);

  return runLocked(pool, async () => {
    const start = (page - 1) * pageSize;
    const end = page * pageSize;
    let fetchedUpstreamPages = 0;

    while (
      pool.orderedSlugs.length < end &&
      !pool.exhausted &&
      fetchedUpstreamPages < MAX_UPSTREAM_PAGES_PER_TURN
    ) {
      const upstreamPage = pool.nextUpstreamPage;
      const res = await getCatalog({ ...query, page: upstreamPage }, Boolean(req.forceRefresh && fetchedUpstreamPages === 0));

      fetchedUpstreamPages += 1;
      pool.nextUpstreamPage = upstreamPage + 1;
      pool.totalUpstreamPages = Math.max(pool.totalUpstreamPages, res.totalPages || upstreamPage);
      if (res.games.length > 0) {
        pool.upstreamPerPage = res.games.length;
      }
      if (res.title) pool.title = res.title;

      if (res.games.length === 0) {
        pool.exhausted = true;
        break;
      }

      for (const game of res.games) {
        if (!game.slug || pool.seenSlugs.has(game.slug)) continue;
        pool.seenSlugs.add(game.slug);
        pool.orderedSlugs.push(game.slug);
        pool.itemsBySlug.set(game.slug, game);
      }

      if (pool.nextUpstreamPage > pool.totalUpstreamPages) {
        pool.exhausted = true;
      }
    }

    const sliceSlugs = pool.orderedSlugs.slice(start, end);
    const games: GameSummary[] = [];
    for (const slug of sliceSlugs) {
      const item = pool.itemsBySlug.get(slug);
      if (item) games.push(item);
    }

    const hasNext = pool.orderedSlugs.length > end || !pool.exhausted;
    const totalPages = pool.exhausted
      ? Math.max(1, Math.ceil(pool.orderedSlugs.length / pageSize))
      : Math.max(
          page + (hasNext ? 1 : 0),
          Math.ceil((pool.totalUpstreamPages * pool.upstreamPerPage) / pageSize)
        );

    return {
      games,
      page,
      pageSize,
      totalPages,
      hasNext,
      title: pool.title,
      fetchedUpstreamPages,
    };
  });
}
