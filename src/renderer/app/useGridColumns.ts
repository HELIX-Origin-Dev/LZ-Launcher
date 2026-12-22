import { useEffect, useState } from 'react';

/**
 * Dynamic grid sizing at every viewport shape (ported from the NH
 * Reader backup's useGridColumns): columns-per-row derives from the
 * actual available width so grids fit any window size instead of
 * fixed counts tuned for one resolution. The formula mirrors the
 * CSS `repeat(auto-fill, minmax(min(10rem, 100%), 1fr))` used by the
 * item grids (160px minimum card + 0.65rem gap, matching the grid
 * gap in DashboardPage/CatalogPage styles). Rows per page stays 4;
 * pageSize = cols × 4 (the NH BrowsePage pattern).
 *
 * The measured width is the dashboard content box: the shell scroll
 * area (`main`, no padding of its own) capped at the page max-width,
 * minus the page padding (1.5rem desktop, 1rem at ≤640px) — exactly
 * what CSS auto-fill lays out against, scrollbar excluded via
 * clientWidth (boundary widths otherwise flip a column between the
 * JS slice count and the CSS rendering).
 */

export const GRID_ROWS = 4;

const MIN_CARD_PX = 160;
const GAP_PX = 10.4;
const PAGE_MAX_WIDTH = 1440;
const MOBILE_QUERY = '(max-width: 640px)';

export function gridColumnsFor(contentWidth: number): number {
  return Math.min(16, Math.max(1, Math.floor((contentWidth + GAP_PX) / (MIN_CARD_PX + GAP_PX))));
}

function contentBoxWidth(): number {
  const main = document.querySelector('main');
  const mainWidth = main ? main.clientWidth : document.documentElement.clientWidth || window.innerWidth;
  const pagePadding = (window.innerWidth <= 640 ? 16 : 24) * 2;
  return Math.max(0, Math.min(mainWidth, PAGE_MAX_WIDTH) - pagePadding);
}

interface GridSize {
  cols: number;
  /** Items per page: cols × GRID_ROWS. */
  pageSize: number;
  isMobile: boolean;
}

function readGridSize(): GridSize {
  const cols = gridColumnsFor(contentBoxWidth());
  return { cols, pageSize: cols * GRID_ROWS, isMobile: window.matchMedia(MOBILE_QUERY).matches };
}

export function useGridColumns(): GridSize {
  const [size, setSize] = useState<GridSize>(() =>
    typeof window === 'undefined' ? { cols: 5, pageSize: 5 * GRID_ROWS, isMobile: false } : readGridSize()
  );

  useEffect(() => {
    const onResize = () => setSize(readGridSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return size;
}
