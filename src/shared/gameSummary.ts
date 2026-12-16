import type { GameSummary } from './types';

/** Humanizes a URL slug into a display title (`the-last-sovereign` → `The Last Sovereign`). */
export function titleFromSlug(slug: string): string {
  return (slug || '')
    .replace(/\.html?$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function comparable(value: string): string {
  return value
    .toLowerCase()
    .replace(/\.html?$/i, '')
    .replace(/[-_\s]+/g, '');
}

/**
 * True when a card's "title" is really just its URL slug, which happens on
 * image-only profile/favorite links and sparse storefront markup.
 */
export function isSlugTitle(title: string, slug: string): boolean {
  const t = (title || '').trim();
  if (!t) return true;
  if (!slug) return false;
  return comparable(t) === comparable(slug);
}

/**
 * Single source of truth for card-ready game data. Every card surface (catalog,
 * dashboard, profile collections, search, related games) renders the same
 * normalized shape: a real display title, trimmed cover URL, deduped preview
 * images, and an image count that always matches the previews.
 */
export function normalizeGameSummary(game: GameSummary): GameSummary {
  const slug = (game.slug || '').trim();
  const rawTitle = (game.title || '').trim().replace(/\s+/g, ' ');
  let title = rawTitle;
  if (isSlugTitle(rawTitle, slug)) {
    // Only humanize slugs with separators, so single-word titles such as
    // "HuniePop" never lose their internal capitalization.
    title = /[-_]/.test(slug) || !rawTitle ? titleFromSlug(slug) || rawTitle : rawTitle;
  }

  // Safety net: the engine belongs in the badge overlay, never in the title.
  // Strip a leading "<Engine> " prefix when the parsed engine matches it.
  const engine = (game.engine || '').trim();
  if (engine && title.length > engine.length) {
    const prefix = title.slice(0, engine.length);
    const rest = title.slice(engine.length);
    if (prefix.toLowerCase() === engine.toLowerCase() && /^\s+/.test(rest)) {
      title = rest.trim();
    }
  }

  const coverUrl = (game.coverUrl || '').trim();
  const previewImages = [...new Set((game.previewImages || []).map((src) => src.trim()).filter(Boolean))];
  if (coverUrl && previewImages.length === 0) previewImages.push(coverUrl);

  return {
    ...game,
    slug,
    title,
    coverUrl,
    previewImages,
    imageCount: previewImages.length,
  };
}

export function normalizeGameSummaries(games: GameSummary[]): GameSummary[] {
  return games.map(normalizeGameSummary);
}
