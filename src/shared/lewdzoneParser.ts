import * as cheerio from 'cheerio';
import type { AnyNode, Element, Text } from 'domhandler';
import type {
  AzGameEntry,
  BlogPostDetail,
  BlogPostItem,
  CatalogQuery,
  CatalogResult,
  DeveloperItem,
  ExtraLink,
  GameDetail,
  GameRequestItem,
  GameRequestStatus,
  GameSummary,
  GameVersionEntry,
  LeaderboardData,
  MirrorLink,
  MirrorPlatform,
  ProfileListItem,
  TagItem,
} from './types';
import { getHostMeta, isSupportedHost } from './hosts';
import { normalizeGameSummaries, normalizeGameSummary } from './gameSummary';
import { normalizeDiscordInviteUrl } from './links';
import { decodeTransferToken, extractTokenFromHref } from './transfer';

export const LEWDZONE_BASE_URL = 'https://lewdzone.com';

export function resolveLewdZoneUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${LEWDZONE_BASE_URL}${trimmed}`;
  return trimmed;
}

function slugFromUrl(url: string): string {
  const m = url.match(/\/game\/([^/?#]+)\/?/i);
  return m ? m[1] : '';
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Text with spaces between sibling elements. Cheerio .text() concatenates
 * compact SSR markup with no separator ("Play laterSystem0 gamesEdit"),
 * which breaks word-boundary regexes on counts/meta in sibling elements.
 */
function spacedTextOf($el: cheerio.Cheerio<AnyNode>): string {
  const nodeText = (node: AnyNode): string => {
    if (node.type === 'text') return node.data || '';
    return ('children' in node ? node.children : []).map(nodeText).join(' ');
  };
  return cleanText($el.toArray().map(nodeText).join(' '));
}

function capitalizeState(raw: string): string {
  const s = cleanText(raw);
  if (!s) return '';
  const lower = s.toLowerCase();
  if (lower === 'completed' || lower === 'finished') return 'Finished';
  if (lower === 'on hold' || lower === 'onhold') return 'Onhold';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parseHumanSizeToBytes(sizeText: string): number | undefined {
  const m = sizeText.match(/([\d.,]+)\s*(KB|MB|GB|TB)/i);
  if (!m) return undefined;
  const val = parseFloat(m[1].replace(/,/g, ''));
  if (!Number.isFinite(val)) return undefined;
  const unit = m[2].toUpperCase();
  const mult =
    unit === 'TB'
      ? 1024 ** 4
      : unit === 'GB'
        ? 1024 ** 3
        : unit === 'MB'
          ? 1024 ** 2
          : 1024;
  return Math.round(val * mult);
}

function extractCleanTagLabel($a: cheerio.Cheerio<Element>): string {
  const $clone = $a.clone();
  $clone.find('.tabular-nums').remove();
  $clone.find('span').each((_, sp) => {
    if (/^[\d,]+$/.test(cleanText($clone.find(sp).text()))) {
      $clone.find(sp).remove();
    }
  });
  return cleanText($clone.text());
}

/**
 * Extracts and concatenates Next.js App Router `self.__next_f.push([1,"..."])` payloads.
 */
export function extractNextFlightPayload(html: string): string {
  const chunks: string[] = [];
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      chunks.push(JSON.parse(`"${m[1]}"`) as string);
    } catch {
      chunks.push(m[1]);
    }
  }
  return chunks.join('');
}

function extractBalancedJson(text: string, marker: string): unknown | null {
  const idx = text.indexOf(marker);
  if (idx < 0) return null;

  // Find opening '{' or '[' at or after marker
  let start = idx;
  if (text[start] !== '{' && text[start] !== '[') {
    const brace = text.indexOf('{', idx);
    const bracket = text.indexOf('[', idx);
    if (brace === -1 && bracket === -1) return null;
    start = brace !== -1 && (bracket === -1 || brace < bracket) ? brace : bracket;
  }

  const openChar = text[start];
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;

  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (c === '\\' && inStr) {
      esc = true;
      continue;
    }
    if (c === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (c === openChar) depth++;
    else if (c === closeChar) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Display label for the `data-engine` values used by the site's .lz-eng span. */
function engineLabelFromDataAttr(value: string): string {
  switch (value.trim().toLowerCase()) {
    case 'renpy':
    case 'ren-py':
      return "Ren'Py";
    case 'rpgm':
    case 'rpg-maker':
    case 'rpgmakermv':
    case 'rpgmakermz':
      return 'RPGM';
    case 'unity':
      return 'Unity';
    case 'godot':
      return 'Godot';
    case 'html':
      return 'HTML';
    case 'wolf':
    case 'wolfrpg':
    case 'wolf-rpg':
      return 'Wolf RPG';
    default:
      return '';
  }
}

function parseGcCard($: cheerio.CheerioAPI, el: Element): GameSummary | null {
  const $card = $(el);
  const href =
    $card.find('a.gc-title[href]').first().attr('href') ||
    $card.find('a.gc-cover[href]').first().attr('href') ||
    $card.find('a[href*="/game/"]').first().attr('href') ||
    '';
  const slug = slugFromUrl(href);
  if (!slug) return null;

  const $img = $card.find('img.gc-img, img[data-cover], img').first();
  const coverUrl = resolveLewdZoneUrl($img.attr('src') || $img.attr('data-src') || '');

  // The title link embeds the engine as <span class="lz-eng">Ren'Py</span> Title.
  // Extract it as the engine badge and exclude it from the display title.
  const $engineSpan = $card.find('a.gc-title .lz-eng').first();
  const engineFromTitle =
    cleanText($engineSpan.text()) || engineLabelFromDataAttr($engineSpan.attr('data-engine') || '');
  const $titleClone = $card.find('a.gc-title').first().clone();
  $titleClone.find('.lz-eng').remove();

  const title =
    cleanText($titleClone.text()) ||
    cleanText($card.find('a.gc-cover').first().attr('aria-label') || '') ||
    cleanText($img.attr('alt') || '') ||
    cleanText($card.find('a.gc-cover').first().attr('title') || '') ||
    slug;

  const developer = cleanText($card.find('.gc-sub a').first().text());
  const stateRaw =
    $card.find('.gc-sub .gst').first().attr('title') ||
    $card.find('.gc-sub .gst title').first().text() ||
    $card.find('.gc-pop .gc-facts .gst').first().attr('title') ||
    '';
  const state = capitalizeState(stateRaw);

  const version = cleanText($card.find('.gc-sub .gc-ver span').first().text()).replace(/^v\.?\s*/i, '');

  let rating: number | undefined;
  let views: string | undefined;
  $card.find('.gc-meta .gc-ib').each((_, ib) => {
    const $ib = $(ib);
    const txt = cleanText($ib.text());
    if (!txt) return;
    const useHref = $ib.find('use').attr('href') || '';
    if (useHref.includes('star') || /^\d+(?:\.\d+)?$/.test(txt)) {
      const val = parseFloat(txt);
      if (Number.isFinite(val) && rating === undefined) rating = val;
    } else if (useHref.includes('eye') || /[\d.]+[KM]?$/i.test(txt)) {
      views = txt;
    }
  });

  // Popover facts can carry the vote count next to the average ("4.4 (972)").
  let ratingVotes: number | undefined;
  if (rating !== undefined) {
    const popText = cleanText($card.find('.gc-pop').text());
    const voteMatch = popText.match(
      new RegExp(`${String(rating).replace('.', '\\.')} \\(([\\d,]+)\\)`)
    );
    if (voteMatch) ratingVotes = Number.parseInt(voteMatch[1].replace(/,/g, ''), 10) || undefined;
  }

  const excerpt = cleanText($card.find('.gc-pop .gc-premise').text());

  let engine = engineFromTitle;
  let updatedAt = '';
  let releasedAt = '';
  const dotText = cleanText($card.find('.gc-pop .gc-dot').text());
  if (dotText) {
    const parts = dotText.split('·').map((p) => cleanText(p)).filter(Boolean);
    for (const part of parts) {
      if (/^released\s+/i.test(part)) {
        releasedAt = part.replace(/^released\s+/i, '');
      } else if (/^updated\s+/i.test(part)) {
        updatedAt = part.replace(/^updated\s+/i, '');
      } else if (!engine) {
        // Legacy dot format: "<Engine> · Updated <when>".
        engine = part;
      }
      if (/^updated\s+/i.test(part) && parts.length > 1 && !updatedAt) {
        updatedAt = part.replace(/^updated\s+/i, '');
      }
    }
    // Legacy two-part dot: second segment is the update stamp even without prefix.
    if (parts.length >= 2 && !updatedAt && !/^released\s+/i.test(parts[1])) {
      updatedAt = parts[1].replace(/^updated\s+/i, '');
    }
  }

  const tags: TagItem[] = [];
  const seenTags = new Set<string>();
  $card.find('.gc-pop ul[aria-label="Tags"] a[href*="/game-genre/"]').each((_, a) => {
    const tHref = $(a).attr('href') || '';
    const m = tHref.match(/\/game-genre\/([^/?#]+)\/?/i);
    const label = extractCleanTagLabel($(a));
    if (m && label && !seenTags.has(m[1])) {
      seenTags.add(m[1]);
      tags.push({ slug: m[1], label });
    }
  });

  return normalizeGameSummary({
    slug,
    url: resolveLewdZoneUrl(href),
    title,
    version,
    developer,
    excerpt,
    coverUrl,
    previewImages: coverUrl ? [coverUrl] : [],
    imageCount: coverUrl ? 1 : 0,
    state,
    engine,
    platforms: [],
    tags,
    rating,
    ratingVotes,
    updatedAt: updatedAt || undefined,
    releasedAt: releasedAt || undefined,
    views: views || undefined,
  });
}

function parseLegacyCompactCard($: cheerio.CheerioAPI, el: Element): GameSummary | null {
  const $card = $(el);
  const href = $card.find('a[href*="/game/"]').first().attr('href') || '';
  const slug = slugFromUrl(href);
  if (!slug) return null;

  const $img = $card.find('.img-wrap img, img').first();
  const coverUrl = resolveLewdZoneUrl($img.attr('src') || $img.attr('data-src') || '');
  const state = capitalizeState($card.find('.gameState').attr('title') || '');
  const $h4 = $card.find('h4').first();
  const engine = cleanText($h4.find('.engine').text()) || cleanText($card.find('.engine').first().text());
  const version = cleanText($h4.find('.version-tag').text()).replace(/^v\.?\s*/i, '');
  const title =
    cleanText($h4.attr('title') || '') ||
    cleanText($h4.clone().children().remove().end().text()) ||
    cleanText($card.text());
  const excerpt = cleanText($card.find('.content').text());
  const developer = cleanText($card.find('.developer').text());

  return normalizeGameSummary({
    slug,
    url: resolveLewdZoneUrl(href),
    title,
    version,
    developer,
    excerpt,
    coverUrl,
    previewImages: coverUrl ? [coverUrl] : [],
    imageCount: coverUrl ? 1 : 0,
    state,
    engine,
    platforms: [],
    tags: [],
  });
}

export function buildCatalogUrl(query: CatalogQuery): { page: number; url: string } {
  const page = Math.max(1, query.page || 1);
  const params = new URLSearchParams();
  const q = query.q?.trim();
  if (q) params.set('q', q);
  if (query.platform && query.platform !== 'All') params.set('platform', query.platform);
  if (query.engine && query.engine !== 'All') params.set('engine', query.engine);
  if (query.state && query.state !== 'All') params.set('state', query.state);
  if (query.sort) params.set('sort', query.sort);
  for (const t of query.tags || []) params.append('tags[]', t);
  for (const t of query.excludeTags || []) params.append('tags-exclude[]', t);

  const qs = params.toString();
  // Keyword search lives on /search/ (the /games/ listing ignores
  // ?q= — verified live 2026-12-21: /search/?q=…&page=N returns the
  // filtered result set, /games/?q=… returns the unfiltered listing).
  if (q) {
    if (page > 1) params.set('page', String(page));
    return { page, url: `${LEWDZONE_BASE_URL}/search/?${params.toString()}` };
  }
  const pathPart = page > 1 ? `/games/page/${page}/` : '/games/';
  return { page, url: `${LEWDZONE_BASE_URL}${pathPart}${qs ? `?${qs}` : ''}` };
}

const DISCORD_SKIP_CONTAINER_SELECTOR =
  'article.gc, .item.games, .prose-game, .post-content, .entry-content, .comments, .related';

const DISCORD_SCOPE_SELECTORS = [
  'header a[href], nav a[href], .navbar a[href], .dropdown-menu a[href], .sub-menu a[href], .menu a[href], .site-header a[href]',
  'footer a[href], .site-footer a[href]',
  'a[href]',
];

/**
 * Extracts and validates the official LewdZone Discord invite link from site chrome.
 */
export function parseSiteDiscordUrl(html: string): string | undefined {
  const $ = cheerio.load(html);
  for (const selector of DISCORD_SCOPE_SELECTORS) {
    let firstValid: string | undefined;
    let preferredValid: string | undefined;

    $(selector).each((_, el) => {
      if (preferredValid) return;
      const $el = $(el);
      if ($el.closest(DISCORD_SKIP_CONTAINER_SELECTOR).length > 0) return;

      const normalized = normalizeDiscordInviteUrl($el.attr('href'));
      if (!normalized) return;

      if (!firstValid) firstValid = normalized;
      const hintText = `${$el.text()} ${$el.attr('title') || ''} ${$el.attr('aria-label') || ''}`.toLowerCase();
      if (hintText.includes('discord') || $el.find('.fa-discord').length > 0) {
        preferredValid = normalized;
      }
    });

    if (preferredValid) return preferredValid;
    if (firstValid) return firstValid;
  }

  // Fallback: check RSC payload for discord invite URL
  const rsc = extractNextFlightPayload(html);
  const m = rsc.match(/https?:\/\/(?:discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,64}/i);
  return m ? normalizeDiscordInviteUrl(m[0]) : undefined;
}

interface RawRscSlide {
  id?: number;
  slug?: string;
  title?: string;
  cover?: string;
  coverThumb?: string;
  premise?: string;
  developer?: string;
  version?: string;
  state?: string;
  updatedAgo?: string;
}

export function parseHomeFeaturedHtml(homeHtml: string, fallbackPopular: GameSummary[]): GameSummary[] {
  const featured: GameSummary[] = [];
  const seen = new Set<string>();

  const rsc = extractNextFlightPayload(homeHtml);
  const slides = extractBalancedJson(rsc, '"slides":[') as RawRscSlide[] | null;
  if (Array.isArray(slides)) {
    for (const s of slides) {
      if (!s?.slug || seen.has(s.slug)) continue;
      seen.add(s.slug);
      const coverUrl = resolveLewdZoneUrl(s.cover || s.coverThumb || '');
      featured.push({
        postId: typeof s.id === 'number' ? s.id : undefined,
        slug: s.slug,
        url: `${LEWDZONE_BASE_URL}/game/${s.slug}/`,
        title: cleanText(s.title || s.slug),
        version: cleanText(s.version || '').replace(/^v\.?\s*/i, ''),
        developer: cleanText(s.developer || ''),
        excerpt: cleanText(s.premise || ''),
        coverUrl,
        previewImages: coverUrl ? [coverUrl] : [],
        imageCount: coverUrl ? 1 : 0,
        state: capitalizeState(s.state || ''),
        engine: '',
        platforms: [],
        tags: [],
        updatedAt: s.updatedAgo ? cleanText(s.updatedAgo) : undefined,
      });
      if (featured.length >= 8) break;
    }
  }

  if (featured.length < 4) {
    const $ = cheerio.load(homeHtml);
    $('article.gc').slice(0, 12).each((_, el) => {
      const card = parseGcCard($, el);
      if (card && !seen.has(card.slug) && featured.length < 6) {
        seen.add(card.slug);
        featured.push(card);
      }
    });
  }

  if (featured.length < 4) {
    for (const g of fallbackPopular) {
      if (!seen.has(g.slug) && featured.length < 6) {
        seen.add(g.slug);
        featured.push(g);
      }
    }
  }

  return normalizeGameSummaries(featured);
}

export function parseHomeRailsHtml(homeHtml: string): {
  popular: GameSummary[];
  recentlyUpdated: GameSummary[];
  newGames: GameSummary[];
  completed: GameSummary[];
  topRated: GameSummary[];
} {
  const $ = cheerio.load(homeHtml);
  const rails = {
    popular: [] as GameSummary[],
    recentlyUpdated: [] as GameSummary[],
    newGames: [] as GameSummary[],
    completed: [] as GameSummary[],
    topRated: [] as GameSummary[],
  };

  $('section').each((_, sec) => {
    const $sec = $(sec);
    const $cards = $sec.find('article.gc');
    if ($cards.length === 0) return;
    const heading = cleanText($sec.find('h2').first().text()).toLowerCase();

    const parsed: GameSummary[] = [];
    const seen = new Set<string>();
    $cards.each((__, cardEl) => {
      const g = parseGcCard($, cardEl);
      if (g && !seen.has(g.slug)) {
        seen.add(g.slug);
        parsed.push(g);
      }
    });

    if (heading.includes('popular lately') && rails.popular.length === 0) {
      rails.popular = parsed;
    } else if (heading.includes('recently updated') && rails.recentlyUpdated.length === 0) {
      rails.recentlyUpdated = parsed;
    } else if (heading.includes('new on the site') && rails.newGames.length === 0) {
      rails.newGames = parsed;
    } else if (heading.includes('completed') && rails.completed.length === 0) {
      rails.completed = parsed;
    } else if (heading.includes('top rated') && rails.topRated.length === 0) {
      rails.topRated = parsed;
    }
  });

  return rails;
}

export function parseCatalogHtml(html: string, page: number): CatalogResult {
  const $ = cheerio.load(html);
  const games: GameSummary[] = [];
  const seen = new Set<string>();

  $('article.gc').each((_, el) => {
    const g = parseGcCard($, el);
    if (g && !seen.has(g.slug)) {
      seen.add(g.slug);
      games.push(g);
    }
  });

  // Fallback for legacy markup if ever encountered
  if (games.length === 0) {
    $('.item.games').each((_, el) => {
      const g = parseLegacyCompactCard($, el);
      if (g && !seen.has(g.slug)) {
        seen.add(g.slug);
        games.push(g);
      }
    });
  }

  let totalPages = page;
  $('a[href*="/games/page/"]').each((_, a) => {
    const href = $(a).attr('href') || '';
    const m = href.match(/\/games\/page\/(\d+)\//);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > totalPages) totalPages = n;
    }
  });

  const title = cleanText($('h1').first().text()) || `Catalog — Page ${page}`;
  return { page, totalPages, title, games };
}

export function parseProfileCollectionHtml(html: string): GameSummary[] {
  const $ = cheerio.load(html);
  const games: GameSummary[] = [];
  const seen = new Set<string>();

  $('article.gc').each((_, el) => {
    const g = parseGcCard($, el);
    if (g && !seen.has(g.slug)) {
      seen.add(g.slug);
      games.push(g);
    }
  });

  if (games.length === 0) {
    $('main a[href*="/game/"]').each((_, a) => {
      const href = $(a).attr('href') || '';
      const slug = slugFromUrl(href);
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      const $card = $(a).closest('li, article, div');
      const $img = $card.find('img').first();
      const img = $img.attr('src') || '';
      // Image-only profile links have no anchor text. Prefer real labels before
      // falling back to a humanized slug so cards never show raw URL slugs.
      const label =
        cleanText($(a).text()) ||
        cleanText($(a).attr('title') || '') ||
        cleanText($(a).attr('aria-label') || '') ||
        cleanText($img.attr('alt') || '') ||
        cleanText($card.find('h1, h2, h3, h4, h5').first().text());
      const title = label && label !== slug ? label : slug;

      // List-page rows are not article.gc cards, but they carry the same
      // sub/meta/premise pieces inside the row container. Extract them
      // when the container belongs to this one game (otherwise a grid
      // ancestor would leak the first row's fields into every game).
      const slugSet = new Set<string>();
      $card.find('a[href*="/game/"]').each((_, x) => {
        const s = slugFromUrl($(x).attr('href') || '');
        if (s) slugSet.add(s);
      });
      const $row = slugSet.size <= 1 ? $card : $(a);
      const developer = cleanText($row.find('.gc-sub a').first().text());
      const state = capitalizeState(
        $row.find('.gc-sub .gst').first().attr('title') ||
          $row.find('.gc-sub .gst title').first().text() ||
          ''
      );
      const version = cleanText($row.find('.gc-sub .gc-ver span').first().text()).replace(
        /^v\.?\s*/i,
        ''
      );
      const excerpt =
        spacedTextOf($row.find('.gc-premise').first()) || spacedTextOf($row.find('p').first());
      let rating: number | undefined;
      let views: string | undefined;
      let updatedAt: string | undefined;
      $row.find('.gc-meta .gc-ib').each((_, ib) => {
        const $ib = $(ib);
        const txt = cleanText($ib.text());
        if (!txt) return;
        const useHref = $ib.find('use').attr('href') || '';
        if (useHref.includes('star') || /^\d+(?:\.\d+)?$/.test(txt)) {
          const val = parseFloat(txt);
          if (Number.isFinite(val) && rating === undefined) rating = val;
        } else if (useHref.includes('eye') || /[\d.]+[KM]?$/i.test(txt)) {
          views = txt;
        }
      });
      if (rating === undefined || !views || !updatedAt) {
        $row.find('use').each((_, u) => {
          const useHref = $(u).attr('href') || '';
          const txt = spacedTextOf($(u).parent());
          if (!txt) return;
          if (useHref.includes('star') && rating === undefined) {
            const val = parseFloat(txt);
            if (Number.isFinite(val)) rating = val;
          } else if (useHref.includes('eye') && !views) {
            views = txt.match(/[\d,.]+\s*[KMB]?/i)?.[0] || txt;
          } else if (useHref.includes('clock') && !updatedAt) {
            updatedAt = txt.match(/[\d]+\s*(?:s|m|h|d|w|mo|y)\s*ago/i)?.[0] || txt;
          }
        });
      }
      let ratingVotes: number | undefined;
      if (rating !== undefined) {
        const popText = spacedTextOf($row.find('.gc-pop').first());
        const voteMatch = popText.match(
          new RegExp(`${String(rating).replace('.', '\\.')} \\(([\\d,]+)\\)`)
        );
        if (voteMatch) ratingVotes = Number.parseInt(voteMatch[1].replace(/,/g, ''), 10) || undefined;
      }
      const tags: TagItem[] = [];
      const seenTags = new Set<string>();
      $row.find('ul[aria-label="Tags"] a[href*="/game-genre/"]').each((_, tagAnchor) => {
        const tHref = $(tagAnchor).attr('href') || '';
        const m = tHref.match(/\/game-genre\/([^/?#]+)\/?/i);
        const tagLabel = extractCleanTagLabel($(tagAnchor));
        if (m && tagLabel && !seenTags.has(m[1])) {
          seenTags.add(m[1]);
          tags.push({ slug: m[1], label: tagLabel });
        }
      });

      games.push({
        slug,
        url: resolveLewdZoneUrl(href),
        title,
        version,
        developer,
        excerpt,
        coverUrl: resolveLewdZoneUrl(img),
        previewImages: img ? [resolveLewdZoneUrl(img)] : [],
        imageCount: img ? 1 : 0,
        state,
        engine: '',
        platforms: [],
        tags,
        rating,
        ratingVotes,
        views,
        updatedAt,
      });
    });
  }

  return normalizeGameSummaries(games);
}

export function parseDevelopersHtml(html: string): DeveloperItem[] {
  const $ = cheerio.load(html);
  const items: DeveloperItem[] = [];
  const seen = new Set<string>();

  $('a[href^="/developer/"]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    const slug = href.match(/^\/developer\/([^/?#]+)/)?.[1] || '';
    if (!slug || seen.has(slug)) return;
    const name =
      cleanText($a.find('span.font-semibold').first().text()) ||
      cleanText($a.find('h2, h3').first().text());
    // Navigation/plain links have no card title and are intentionally skipped.
    if (!name) return;

    const statsText = cleanText($a.find('.tabular-nums').first().text());
    const gameCountRaw = statsText.match(/(\d[\d,]*)\s+games?/i)?.[1];
    const plays = cleanText($a.find('span.inline-flex').first().text()) || undefined;
    const covers = $a
      .find('img')
      .map((__, img) => resolveLewdZoneUrl($(img).attr('src') || ''))
      .get()
      .filter(Boolean)
      .slice(0, 3);

    seen.add(slug);
    items.push({
      slug,
      name,
      url: resolveLewdZoneUrl(href),
      gameCount: gameCountRaw ? Number(gameCountRaw.replace(/,/g, '')) : undefined,
      plays,
      covers,
    });
  });

  return items;
}

export function parseBlogHtml(html: string): BlogPostItem[] {
  const $ = cheerio.load(html);
  const posts: BlogPostItem[] = [];
  const seen = new Set<string>();

  $('a.bg-card.p-4[href], a.bg-card.p-3[href]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    const slug = href.replace(/^https?:\/\/[^/]+/i, '').split('/').filter(Boolean)[0] || '';
    const title = cleanText($a.find('h2').first().text());
    if (!slug || !title || seen.has(slug)) return;
    seen.add(slug);
    posts.push({
      slug,
      title,
      url: resolveLewdZoneUrl(href),
      date: cleanText($a.find('span.text-xs').first().text()) || undefined,
      excerpt: cleanText($a.find('p').first().text()) || undefined,
    });
  });

  return posts;
}

/**
 * Full blog article for the in-app reader: title/date from the
 * article header, body = the <article> content with ads/nav/share
 * chrome removed, relative URLs absolutized, then run through the
 * same sanitizer as game changelogs (scripts/handlers stripped).
 */
export function parseBlogPostHtml(html: string, slug: string, url: string): BlogPostDetail {
  const $ = cheerio.load(html);
  const $article = $('article').first();
  const title =
    cleanText($article.find('h1').first().text()) ||
    cleanText($('h1').first().text()) ||
    cleanText($('meta[property="og:title"]').attr('content') || '');

  // Date: <time> if present, else a leading bare-date paragraph.
  let date = cleanText($article.find('time').first().text()) || undefined;
  const $clone = $article.clone();
  if (!date) {
    const $firstP = $clone.find('p').first();
    const firstText = cleanText($firstP.text());
    if (/^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(firstText)) {
      date = firstText;
      $firstP.remove();
    }
  }
  $clone.find('h1').first().remove();
  $clone.find('script, style, ins, iframe, object, embed, form, nav, aside, button').remove();
  $clone.find('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    if (href) $(a).attr('href', resolveLewdZoneUrl(href));
  });
  $clone.find('img[src]').each((_, img) => {
    const src = $(img).attr('src');
    if (src) $(img).attr('src', resolveLewdZoneUrl(src));
  });

  return {
    slug,
    title,
    url,
    date,
    html: sanitizeChangelogHtml($clone) || '',
  };
}

export function parseAzGamesHtml(html: string): AzGameEntry[] {
  const $ = cheerio.load(html);
  const entries: AzGameEntry[] = [];
  const seen = new Set<string>();

  $('li.break-inside-avoid a[href^="/game/"]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    const slug = slugFromUrl(href);
    const title = cleanText($a.text());
    if (!slug || !title || seen.has(slug)) return;
    seen.add(slug);
    entries.push({ slug, title, url: resolveLewdZoneUrl(href) });
  });

  return entries;
}

export function parseLeaderboardHtml(html: string): LeaderboardData {
  const $ = cheerio.load(html);
  const topUsers: LeaderboardData['topUsers'] = [];
  const seen = new Set<string>();

  $('a[href^="/user/"]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    const username =
      cleanText($a.find('.flair-prize-name').first().text()) || cleanText($a.text());
    if (!username) return;
    const key = href.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const $flair = $a.find('.flair-prize-name').first();
    const tier = $flair.attr('data-tier') || '';
    const note = $flair.attr('title') || '';
    topUsers.push({
      username,
      url: resolveLewdZoneUrl(href),
      tier: tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : undefined,
      note: note || undefined,
    });
  });

  const rules: LeaderboardData['rules'] = [];
  $('table tr').each((_, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 2) return;
    const $action = tds.eq(0);
    const $points = tds.eq(1);
    const action = cleanText($action.clone().children().remove().end().text());
    const points = cleanText($points.clone().children().remove().end().text());
    if (!action || !points) return;
    rules.push({
      action,
      description: cleanText($action.find('span').first().text()) || undefined,
      points,
      dailyCap: cleanText($points.find('span').first().text()) || undefined,
    });
  });

  return { topUsers, rules };
}

export function parseGameRequestsHtml(
  html: string,
  status: GameRequestStatus = 'open'
): GameRequestItem[] {
  const $ = cheerio.load(html);
  const requests: GameRequestItem[] = [];
  const seen = new Set<number>();

  $('main li').each((_, el) => {
    const $item = $(el);
    const $link = $item.find('a[href^="/requests/"]').first();
    const href = $link.attr('href') || '';
    const id = Number(href.match(/^\/requests\/(\d+)\/?$/)?.[1]);
    const title = cleanText($link.text());
    if (!Number.isInteger(id) || id <= 0 || !title || seen.has(id)) return;

    const requestType = cleanText($link.parent().find('span').first().text());
    const spans = $item.find('span').map((__, span) => cleanText($(span).text())).get();
    const versionLabel = spans.find((text) => /^On the site:/i.test(text));
    const authorLabel = spans.find((text) => text.includes('·') && !/^On the site:/i.test(text));
    const voteLabel = $item.find('button[aria-label*="vote"]').first().attr('aria-label') || '';
    const voteMatch = voteLabel.match(/^([\d,]+)\s+votes?/i);
    const votes = voteMatch
      ? Number(voteMatch[1].replace(/,/g, ''))
      : Number($item.find('button span').first().text()) || 0;
    const coverUrl = resolveLewdZoneUrl($item.find('img').first().attr('src'));

    seen.add(id);
    requests.push({
      id,
      title,
      requestType: requestType || 'Game request',
      currentVersion: versionLabel?.replace(/^On the site:\s*/i, ''),
      requester: authorLabel?.split('·')[0].trim(),
      requestedAt: authorLabel?.split('·').slice(1).join('·').trim(),
      votes: Number.isFinite(votes) ? votes : 0,
      coverUrl: coverUrl || undefined,
      url: resolveLewdZoneUrl(href),
      status,
      voted: false,
      ownRequest: false,
    });
  });

  return requests;
}

export function parseProfileListsHtml(html: string): ProfileListItem[] {
  const $ = cheerio.load(html);
  const bySlug = new Map<string, ProfileListItem>();
  const titleQuality = new Map<string, number>();
  const urlIsEdit = new Map<string, boolean>();

  const siteHost = (() => {
    try {
      return new URL(LEWDZONE_BASE_URL).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  // Normalize an href to a site path, or null for off-site absolute links.
  // The previous selector only matched hrefs literally starting with
  // "/list(s)/", so absolute URLs served by some templates parsed to zero.
  const listPath = (rawHref: string): string | null => {
    const href = rawHref.trim();
    if (!href || href.startsWith('#')) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) {
      try {
        const url = new URL(href.startsWith('//') ? `https:${href}` : href);
        if (siteHost && url.hostname.toLowerCase() !== siteHost) return null;
        return url.pathname;
      } catch {
        return null;
      }
    }
    const clean = href.replace(/^\.\//, '');
    return clean.startsWith('/') ? clean : `/${clean}`;
  };

  type ListLinkInfo = { slug: string; isEdit: boolean; viewPath: string };
  // A list link can live at `/lists/<slug>`, `/list/<slug>`, or nested under
  // a profile path (`/profile/lists/<slug>`). The segment after the slug
  // distinguishes the editor (`.../<slug>/edit`) from the list view itself:
  // on `/profile/lists/` the edit anchor is often the only one carrying the
  // list slug, so it must yield the list (title minus "Edit", view URL),
  // never become a card titled "Edit …" linking to the editor.
  const listLinkInfo = (rawHref: string): ListLinkInfo | null => {
    const path = listPath(rawHref);
    if (!path) return null;
    const match = path.match(/\/(lists?)\/([^/?#]+)(?:\/([^/?#]+))?/i);
    if (!match) return null;
    const slug = match[2];
    // "/lists/page/2" is pagination, not a list.
    if (slug.toLowerCase() === 'page') return null;
    const next = (match[3] || '').toLowerCase();
    return {
      slug,
      isEdit: next === 'edit' || next === 'editor' || next === 'manage',
      viewPath: `/${match[1]}/${slug}`,
    };
  };

  const slugForHref = (rawHref: string): string => listLinkInfo(rawHref)?.slug || '';

  const parseCount = (text: string, unit: 'games?' | 'views?' | 'saves?'): number | undefined => {
    const toValue = (amountRaw: string, suffix?: string): number | undefined => {
      const amount = Number.parseFloat(amountRaw.replace(/,/g, ''));
      if (!Number.isFinite(amount)) return undefined;
      const multiplier = suffix?.toLowerCase() === 'm' ? 1_000_000 : suffix ? 1_000 : 1;
      return Math.round(amount * multiplier);
    };
    const trailing = text.match(new RegExp(`([\\d,.]+)\\s*(k|m)?\\s+${unit}\\b`, 'i'));
    if (trailing) {
      const value = toValue(trailing[1], trailing[2]);
      if (value !== undefined) return value;
    }
    const labelFirst = text.match(new RegExp(`${unit}\\s*[:\\-]\\s*([\\d,.]+)\\s*(k|m)?\\b`, 'i'));
    return labelFirst ? toValue(labelFirst[1], labelFirst[2]) : undefined;
  };

  const imgSrc = ($scope: cheerio.Cheerio<AnyNode>): string => {
    const $img = $scope.find('img').first();
    if (!$img.length) return '';
    const direct = $img.attr('src')?.trim() || $img.attr('data-src')?.trim() || '';
    if (direct) return direct;
    const srcset = $img.attr('srcset')?.trim() || '';
    return srcset.split(',')[0]?.trim().split(/\s+/)[0] || '';
  };

  // Direct text nodes only, so a title fallback does not swallow the
  // description/stats siblings that share the anchor.
  const directText = ($el: cheerio.Cheerio<AnyNode>): string =>
    cleanText(
      $el
        .contents()
        .toArray()
        .filter((node): node is Text => node.type === 'text')
        .map((node) => node.data || '')
        .join(' ')
    );

  const spacedText = ($el: cheerio.Cheerio<AnyNode>): string => spacedTextOf($el);

  type TitleCandidate = { title: string; quality: number };
  const titleFrom = ($el: cheerio.Cheerio<AnyNode>, isAnchor: boolean): TitleCandidate => {
    const heading = spacedText($el.find('h2, h3, h4').first());
    if (heading) return { title: heading, quality: 5 };
    const semibold = spacedText($el.find('span.font-semibold').first());
    if (semibold) return { title: semibold, quality: 4 };
    if (!isAnchor) {
      // Saved-row titles can be plain <strong> text in the card.
      const strong = spacedText($el.find('strong').first());
      if (strong) return { title: strong, quality: 3 };
    }
    if (isAnchor) {
      const aria = cleanText($el.attr('aria-label') || '') || cleanText($el.attr('title') || '');
      if (aria) return { title: aria, quality: 3 };
      const alt = cleanText($el.find('img').first().attr('alt') || '');
      if (alt) return { title: alt, quality: 3 };
      const direct = directText($el);
      if (direct) return { title: direct, quality: 2 };
      // Plain-span titles (e.g. button rows with no heading), excluding
      // stats/badge spans that happen to be first.
      const span = spacedText($el.find('span').first());
      if (
        span &&
        span.length <= 120 &&
        !/^[\d,.]+\s*(k|m)?\s+(games?|views?|saves?)/i.test(span) &&
        !/^(public|private|system|unlisted)$/i.test(span)
      ) {
        return { title: span, quality: 2 };
      }
    }
    return { title: '', quality: 0 };
  };

  // Nearest ancestor that links only to this one list (i.e. its card), so
  // split cover/title cards can share cover/description/stats without a
  // broad grid ancestor leaking another card's fields into this one.
  const cardContainerFor = (
    $link: cheerio.Cheerio<AnyNode>,
    slugKey: string
  ): cheerio.Cheerio<AnyNode> | null => {
    let $cursor = $link.parent();
    for (let depth = 0; $cursor.length && depth < 5; depth++) {
      const tag = ($cursor.get(0)?.tagName || '').toLowerCase();
      if (tag === 'body' || tag === 'html') break;
      const slugs = new Set<string>();
      $cursor.find('a[href], [data-href], [data-url], [data-link]').each((_, a) => {
        const $x = $(a);
        const slug = slugForHref(
          $x.attr('href') || $x.attr('data-href') || $x.attr('data-url') || $x.attr('data-link') || ''
        );
        if (slug) slugs.add(slug.toLowerCase());
      });
      if (slugs.size === 1 && slugs.has(slugKey)) return $cursor;
      $cursor = $cursor.parent();
    }
    return null;
  };

  // Track which profile section ("My Lists" / "Saved Lists" headings on
  // `/profile/lists/`) each element sits under, in document order. List
  // titles are headings too, so only exact section headings switch state.
  const sectionByElement = new Map<AnyNode, string>();
  {
    let currentSection: string | undefined;
    $('*').each((_, el) => {
      const tag = ('tagName' in el ? el.tagName : '').toLowerCase();
      if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
        const heading = spacedText($(el)).toLowerCase();
        if (heading === 'saved lists' || heading === 'saved') currentSection = 'saved';
        else if (
          heading === 'my lists' ||
          heading === 'created lists' ||
          heading === 'your lists'
        ) {
          currentSection = 'mine';
        }
      }
      if (currentSection) sectionByElement.set(el, currentSection);
    });
  }

  const ingestElement = ($link: cheerio.Cheerio<AnyNode>, href: string, skipChrome: boolean) => {
      if (skipChrome && $link.closest('nav, header, footer').length) return;
      const info = listLinkInfo(href);
      if (!info) return;
      const { slug, isEdit } = info;
      const key = slug.toLowerCase();
      const $card = cardContainerFor($link, key);
      const stripEditPrefix = (text: string): string =>
        isEdit ? text.replace(/^edit\s+/i, '') : text;

      let title = titleFrom($link, true);
      if (isEdit) {
        // An edit anchor's own label ("Edit Play later") is not the list
        // title, and must lose to a real view anchor for the same list.
        title = { title: stripEditPrefix(title.title), quality: Math.min(title.quality, 2) };
      }
      if (title.quality < 5 && $card) {
        const fromCard = titleFrom($card, false);
        if (fromCard.quality > title.quality) {
          title = { title: stripEditPrefix(fromCard.title), quality: fromCard.quality };
        }
      }
      if (!title.title && $link.find('p').length === 0) {
        const textTitle = stripEditPrefix(spacedText($link));
        if (
          textTitle &&
          textTitle.length <= 120 &&
          !/^[\d,.]+\s*(k|m)?\s+(games?|views?)\b/i.test(textTitle)
        ) {
          title = { title: textTitle, quality: 1 };
        }
      }
      if (!title.title) return;
      // List anchors carry UI verb prefixes ("View Play later",
      // "Edit Play later") in aria-labels/headings; the verb is not part
      // of the list's name. (Edit-href anchors already had it stripped.)
      title = { ...title, title: title.title.replace(/^(?:view|edit)\s+/i, '') };
      if (!title.title) return;
      // Bare low-confidence text links (buttons/nav) are not list cards.
      if (
        title.quality <= 2 &&
        !$card &&
        !$link.find('img').length &&
        !$link.find('p').length
      ) {
        return;
      }

      const linkText = spacedText($link);
      const cardText = $card ? spacedText($card) : '';
      const mergedText = cardText ? `${linkText} ${cardText}` : linkText;
      let description = spacedText($link.find('p').first()) || undefined;
      if (!description && $card) {
        description = spacedText($card.find('p').first()) || undefined;
      }
      let cover = imgSrc($link);
      if (!cover && $card) cover = imgSrc($card);

      // The first <p> on profile list rows is a meta line, not a
      // description: "5 games · Public" (mine) or
      // "by SomeAuthor · 50 games · 1 save" (saved). Surface author /
      // visibility / saves instead of duplicating counts as text.
      let visibility: string | undefined;
      let author: string | undefined;
      const section = sectionByElement.get($link.get(0) as AnyNode) as ProfileListItem['section'] | undefined;
      if (description) {
        const parts = description
          .split(/[·•|-]/)
          .map((seg) => seg.trim())
          .filter(Boolean);
        let candidateAuthor: string | undefined;
        let hasGames = false;
        let allMeta = parts.length > 0;
        for (const part of parts) {
          if (!candidateAuthor && !hasGames && /^by\s+.+$/i.test(part)) {
            candidateAuthor = part.replace(/^by\s+/i, '').trim();
          } else if (/^[\d,.]+\s*(?:k|m)?\s+games?$/i.test(part)) {
            hasGames = true;
          } else if (/^(?:[\d,.]+\s*(?:k|m)?\s+(?:views?|saves?)|public|private|system|unlisted)$/i.test(part)) {
            continue;
          } else {
            allMeta = false;
            break;
          }
        }
        if (allMeta && hasGames) {
          if (candidateAuthor) author = cleanText(candidateAuthor);
          const vis = description.match(/\b(public|private|system|unlisted)\b/i)?.[1];
          if (vis) visibility = vis.charAt(0).toUpperCase() + vis.slice(1).toLowerCase();
          description = undefined;
        }
      }
      // Visibility badge / author can sit outside the meta <p> (badge pill
      // next to the title, byline in a sibling span). Only fall back to the
      // merged card text when the meta line was consumed or this is a
      // saved row, so real descriptions are never mined for stray words.
      if (!visibility && (!description || section === 'saved')) {
        const vis = mergedText.match(/\b(public|private|system|unlisted)\b/i)?.[1];
        if (vis) visibility = vis.charAt(0).toUpperCase() + vis.slice(1).toLowerCase();
      }
      if (!author && section === 'saved') {
        const byline = mergedText.match(/\bby\s+([^\s·•|][^·•|]*?)(?=\s*[·•|]|$)/i)?.[1];
        if (byline) author = cleanText(byline);
      }
      const saveCount = parseCount(mergedText, 'saves?');

      // Index/summary card ("My Lists" · "3 lists", "Saved Lists" · "2 lists"),
      // not an actual list.
      const titleKey = title.title.trim().toLowerCase();
      if (
        (titleKey === 'my lists' ||
          titleKey === 'saved lists' ||
          titleKey === 'created lists' ||
          titleKey === 'lists' ||
          titleKey === 'all lists') &&
        description &&
        /^\d[\d,.]*\s+lists?$/i.test(description.trim())
      ) {
        return;
      }

      const candidate: ProfileListItem = {
        id: slug,
        title: title.title,
        description,
        // Edit anchors yield the list view URL, never the editor URL.
        url: resolveLewdZoneUrl(isEdit ? info.viewPath : listPath(href) || href),
        coverUrl: resolveLewdZoneUrl(cover) || undefined,
        gameCount: parseCount(mergedText, 'games?'),
        viewCount: parseCount(mergedText, 'views?'),
        isAutomatic: /\bauto\b|\bautomatic\b/i.test(mergedText),
        visibility,
        section,
        author,
        saveCount,
      };

      const existing = bySlug.get(key);
      if (!existing) {
        bySlug.set(key, candidate);
        titleQuality.set(key, title.quality);
        urlIsEdit.set(key, isEdit);
        return;
      }
      // Multiple anchors can point at one list (cover + title + edit); merge.
      if (title.quality > (titleQuality.get(key) || 0)) {
        existing.title = candidate.title;
        titleQuality.set(key, title.quality);
      }
      existing.description ||= candidate.description;
      existing.coverUrl ||= candidate.coverUrl;
      existing.visibility ||= candidate.visibility;
      existing.section ||= candidate.section;
      existing.author ||= candidate.author;
      if (existing.saveCount === undefined) existing.saveCount = candidate.saveCount;
      if (existing.gameCount === undefined) existing.gameCount = candidate.gameCount;
      if (existing.viewCount === undefined) existing.viewCount = candidate.viewCount;
      existing.isAutomatic = existing.isAutomatic || candidate.isAutomatic;
      // A real view link always beats an edit-derived URL for the same list.
      if (urlIsEdit.get(key) && !isEdit) {
        existing.url = candidate.url;
        urlIsEdit.set(key, false);
      } else if (!existing.url) {
        existing.url = candidate.url;
      }
  };

  const ingest = ($anchors: cheerio.Cheerio<Element>, skipChrome: boolean) => {
    $anchors.each((_, el) => {
      const $link = $(el);
      ingestElement($link, $link.attr('href') || '', skipChrome);
    });
  };

  // Prefer <main> content (the original scope), then merge in
  // aside/section and finally document-wide anchors (still skipping
  // chrome navigation): on `/profile/lists/` created lists and saved
  // community lists can render in different landmarks/containers, and
  // both must appear. Merging is by slug, so overlap de-dupes and a
  // view anchor always beats an edit-derived one for the same list.
  const $mainLinks = $('main a[href]');
  if ($mainLinks.length) ingest($mainLinks, false);
  ingest($('aside a[href], section a[href]'), true);
  ingest($('a[href]'), true);

  // Saved rows may not be anchors at all (button/div rows that navigate
  // on click): pick up any non-anchor element carrying an explicit list
  // path in a data attribute, or a bare slug under the Saved heading.
  // Only lists the anchor passes missed are added.
  $('*').each((_, el) => {
    const $el = $(el);
    const firstNode = $el.get(0);
    const tag = (firstNode && 'tagName' in firstNode ? firstNode.tagName : '').toLowerCase();
    if (tag === 'a') return;
    if ($el.closest('nav, header, footer').length) return;
    let ref = '';
    for (const attr of ['data-href', 'data-url', 'data-link', 'data-list-url', 'data-list-href']) {
      const value = $el.attr(attr);
      if (value && listLinkInfo(value)) {
        ref = value;
        break;
      }
    }
    if (!ref) {
      const ds = $el.attr('data-slug') || $el.attr('data-list-slug');
      if (ds && sectionByElement.get(el) === 'saved') ref = `/lists/${ds}`;
    }
    if (!ref) return;
    const info = listLinkInfo(ref);
    if (!info || bySlug.has(info.slug.toLowerCase())) return;
    ingestElement($el, ref, true);
  });

  // RSC flight pass: saved rows rendered by client components may have
  // no anchor/data-ref in the DOM, but their props are serialized in
  // self.__next_f chunks with explicit list paths ("url":"/list/<slug>/").
  // Extract those objects conservatively; DOM-captured lists always win.
  try {
    const savedIdx = html.indexOf('Saved Lists');
    const unescapeField = (raw: string): string => {
      try {
        return cleanText(JSON.parse(`"${raw}"`) as string);
      } catch {
        return cleanText(raw.replace(/\\(.)/g, '$1'));
      }
    };
    const fieldString = (windowText: string, names: string[]): string => {
      for (const name of names) {
        const m = windowText.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
        if (m && m[1]) return unescapeField(m[1]);
      }
      return '';
    };
    const fieldNumber = (windowText: string, names: string[]): number | undefined => {
      for (const name of names) {
        const m = windowText.match(new RegExp(`"${name}"\\s*:\\s*(\\d+)`));
        if (m) return Number.parseInt(m[1], 10);
      }
      return undefined;
    };
    const pathRe = /\\?"(?:url|href|path)\\?"\s*:\s*\\?"(\/(?:lists?)\/([^/\\"]+))/g;
    let pathMatch: RegExpExecArray | null;
    while ((pathMatch = pathRe.exec(html)) !== null) {
      const slug = pathMatch[2];
      if (!slug || slug.toLowerCase() === 'page') continue;
      const key = slug.toLowerCase();
      if (bySlug.has(key)) continue;
      const objStart = html.lastIndexOf('{', pathMatch.index);
      const windowText = html
        .slice(objStart > 0 ? objStart : pathMatch.index, pathMatch.index + 700)
        .replace(/\\(.)/g, '$1');
      const title = fieldString(windowText, ['title', 'name', 'listTitle']);
      if (!title) continue;
      const typeField = fieldString(windowText, ['type', 'kind']).toLowerCase();
      const section: ProfileListItem['section'] =
        typeField === 'saved'
          ? 'saved'
          : typeField === 'mine' || typeField === 'created'
            ? 'mine'
            : savedIdx >= 0 && pathMatch.index > savedIdx
              ? 'saved'
              : undefined;
      const authorRaw = fieldString(windowText, [
        'author',
        'authorName',
        'owner',
        'ownerName',
        'username',
        'createdBy',
      ]);
      const visibilityRaw = fieldString(windowText, ['visibility', 'access']);
      const visibility = /^(public|private|system|unlisted)$/i.test(visibilityRaw)
        ? visibilityRaw.charAt(0).toUpperCase() + visibilityRaw.slice(1).toLowerCase()
        : undefined;
      const cover = fieldString(windowText, [
        'coverUrl',
        'cover',
        'coverImage',
        'thumbnail',
        'imageUrl',
        'image',
      ]);
      bySlug.set(key, {
        id: slug,
        title,
        url: resolveLewdZoneUrl(pathMatch[1]),
        coverUrl: cover ? resolveLewdZoneUrl(cover) || undefined : undefined,
        gameCount: fieldNumber(windowText, ['gameCount', 'gamesCount', 'itemCount', 'count']),
        viewCount: fieldNumber(windowText, ['viewCount', 'views']),
        isAutomatic: false,
        visibility,
        section,
        author: authorRaw ? cleanText(authorRaw.replace(/^by\s+/i, '')) : undefined,
        saveCount: fieldNumber(windowText, ['saveCount', 'savedCount', 'saves']),
      });
      titleQuality.set(key, 5);
      urlIsEdit.set(key, false);
    }
  } catch {
    // Flight payload extraction is best-effort; DOM results stand.
  }

  return [...bySlug.values()];
}

function normalizePlatform(raw: string): MirrorPlatform {
  const p = raw.toLowerCase();
  if (p.includes('win') || p === 'pc') return 'windows';
  if (p.includes('mac') || p.includes('osx') || p.includes('apple')) return 'mac';
  if (p.includes('lin')) return 'linux';
  if (p.includes('and') || p.includes('apk')) return 'android';
  if (p.includes('cg')) return 'cg';
  if (p.includes('web') || p.includes('online')) return 'web';
  return 'other';
}

function parseVariantAndSplit(
  rawText: string,
  hostLabel: string
): {
  variant: string;
  splitGroup?: string;
  splitPart?: number;
} {
  let rest = rawText.trim();
  const escaped = hostLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  rest = rest.replace(new RegExp(`^${escaped}\\s*`, 'i'), '').trim();
  if (rest.startsWith('(') && rest.endsWith(')')) {
    rest = rest.slice(1, -1).trim();
  }
  const variant = rest || 'Main Download';

  const splitMatch = variant.match(/^(.*?)\s*(?:split\s*)?part\s*(\d+)\b/i);
  if (splitMatch) {
    const groupBase = cleanText(splitMatch[1].replace(/[-–—:]$/, '')) || 'Split Archive';
    return {
      variant,
      splitGroup: groupBase,
      splitPart: parseInt(splitMatch[2], 10),
    };
  }
  return { variant };
}

interface RscDownloadLink {
  host?: string;
  token?: string;
  url?: string;
  lead?: boolean;
  note?: string | null;
}

interface RscDownloadFile {
  name?: string | null;
  kind?: string | null;
  label?: string | null;
  part?: number | null;
  parts?: number | null;
  split?: boolean;
  links?: RscDownloadLink[];
}

interface RscDownloadPlatform {
  key?: string;
  label?: string;
  files?: RscDownloadFile[];
}

interface RscPlatformsPayload {
  platforms?: RscDownloadPlatform[];
}

export function parsePlatformsPayload(payload: unknown): MirrorLink[] {
  const data = payload as RscPlatformsPayload | null;
  if (!data || !Array.isArray(data.platforms)) return [];

  const mirrors: MirrorLink[] = [];
  let idx = 0;

  for (const plat of data.platforms) {
    const platKey = normalizePlatform(plat.key || plat.label || 'windows');
    for (const file of plat.files || []) {
      const rawName = cleanText(file.name || file.label || '');
      const kindTag =
        file.kind && file.kind !== 'full' && !rawName.toLowerCase().includes(file.kind.toLowerCase())
          ? ` (${file.kind})`
          : '';
      const variantBase = rawName ? `${rawName}${kindTag}` : file.kind === 'compressed' ? 'Compressed' : file.kind === 'update' ? 'Update Only' : 'Main Download';

      const isSplit = Boolean(file.split && file.part);
      let splitGroup: string | undefined;
      let splitPart: number | undefined;
      if (isSplit) {
        splitPart = Number(file.part);
        const groupFromLabel = cleanText(file.label || '');
        const groupFromName = cleanText(rawName.replace(/\s*(?:split\s*)?part\s*\d+\b.*$/i, '').replace(/[-–—:·]$/, ''));
        splitGroup = groupFromLabel || groupFromName || 'Split Archive';
      } else {
        const parsedSplit = parseVariantAndSplit(variantBase, '');
        splitGroup = parsedSplit.splitGroup;
        splitPart = parsedSplit.splitPart;
      }

      for (const link of file.links || []) {
        const token = (link.token || '').trim();
        const directUrl = (link.url || '').trim();
        if (!token && !directUrl) continue;

        const decoded = token ? decodeTransferToken(token) : null;
        let hostSlug = (decoded?.h || link.host || '').toLowerCase().trim();
        if (hostSlug === 'bzzhr') hostSlug = 'buzzheavier';
        if (!hostSlug && directUrl) {
          try {
            hostSlug = new URL(directUrl).hostname.replace(/^www\./, '').split('.')[0].toLowerCase();
          } catch {
            hostSlug = 'unknown';
          }
        }
        if (!hostSlug) hostSlug = 'unknown';
        if (!isSupportedHost(hostSlug)) continue;

        const meta = getHostMeta(hostSlug);
        const platform = decoded?.p ? normalizePlatform(decoded.p) : platKey;
        const source: MirrorLink['source'] = link.lead ? 'official' : 'community';
        const label =
          variantBase && variantBase !== 'Main Download'
            ? `${meta.label} (${variantBase})`
            : meta.label;

        mirrors.push({
          id: `${source}-${hostSlug}-${platform}-${idx++}`,
          source,
          host: meta.slug,
          hostLabel: meta.label,
          tier: meta.tier,
          platform,
          label,
          variant: variantBase,
          splitGroup,
          splitPart,
          token: token || undefined,
          directUrl: token ? undefined : resolveLewdZoneUrl(directUrl),
          release: decoded?.r,
          gamePostId: decoded?.g,
        });
      }
    }
  }

  return mirrors;
}

export function mergeMirrorLists(primary: MirrorLink[], extra: MirrorLink[]): MirrorLink[] {
  const out: MirrorLink[] = [];
  const seen = new Set<string>();
  for (const m of [...primary, ...extra]) {
    const key = m.token
      ? `tok:${m.token}`
      : `url:${m.platform}:${m.host}:${m.variant}:${m.directUrl || m.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...m, id: `${m.source}-${m.host}-${m.platform}-${out.length}` });
  }
  return out;
}

function parseMirrorsFromRsc(rsc: string): MirrorLink[] {
  const payload = extractBalancedJson(rsc, '{"platforms":[') as RscPlatformsPayload | null;
  return parsePlatformsPayload(payload);
}

function parseMirrorsFromDownloadsDom($: cheerio.CheerioAPI): MirrorLink[] {
  const mirrors: MirrorLink[] = [];
  const activeTabLabel =
    cleanText($('#downloads [role="tab"][aria-selected="true"]').first().text()) || 'windows';
  const defaultPlat = normalizePlatform(activeTabLabel);
  let idx = 0;

  $('#downloads a[href*="/go/#t="]').each((_, a) => {
    const $a = $(a);
    const href = ($a.attr('href') || '').trim();
    const token = extractTokenFromHref(href);
    if (!token) return;
    const decoded = decodeTransferToken(token);
    const rawHost = cleanText($a.text()) || 'unknown';
    const hostSlug = (decoded?.h || rawHost).toLowerCase().trim();
    if (!isSupportedHost(hostSlug)) return;
    const meta = getHostMeta(hostSlug);
    const platform = decoded?.p ? normalizePlatform(decoded.p) : defaultPlat;
    const rowTitle = cleanText($a.closest('li').find('span').first().text());
    const variant = rowTitle || 'Main Download';
    const { splitGroup, splitPart } = parseVariantAndSplit(variant, meta.label);
    const source: MirrorLink['source'] = $a.hasClass('lz-dl--lead') ? 'official' : 'community';

    mirrors.push({
      id: `${source}-${meta.slug}-${platform}-${idx++}`,
      source,
      host: meta.slug,
      hostLabel: meta.label,
      tier: meta.tier,
      platform,
      label: variant !== 'Main Download' ? `${meta.label} (${variant})` : meta.label,
      variant,
      splitGroup,
      splitPart,
      token,
      release: decoded?.r,
      gamePostId: decoded?.g,
    });
  });

  return mirrors;
}

const GENERIC_EXTRA_LABELS = new Set([
  'fileknot',
  'transfaze',
  'mediafire',
  'gofile',
  'pixeldrain',
  'mega',
  'anonzip',
  'buzzheavier',
  'datanodes',
  'vikingfile',
  'workupload',
  'uploadhaven',
  'akirabox',
  'catbox',
  'mixdrop',
  'mxdrop',
  'google drive',
  'gdrive',
  'drive',
  'here',
  'mirror',
  'download',
  'link',
  'click here',
  'learn how',
  'read more',
  'more info',
]);

function extractReadableArticleTitleFromUrl(href: string): string | null {
  try {
    const u = new URL(href);
    const segments = u.pathname.split('/').filter(Boolean);
    const slug = segments[segments.length - 1];
    if (!slug || /^\d+$/.test(slug) || slug.length < 5) return null;
    const words = decodeURIComponent(slug)
      .replace(/\.html?$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (!words) return null;
    return words.charAt(0).toUpperCase() + words.slice(1);
  } catch {
    return null;
  }
}

function classifyExtraCategory(
  displayLabel: string,
  rawText: string,
  href: string,
  hostname: string,
  parentHeading: string
): ExtraLink['category'] {
  const hostLower = hostname.toLowerCase();
  const urlPath = (() => {
    try {
      return decodeURIComponent(new URL(href).pathname);
    } catch {
      return href;
    }
  })();

  if (
    hostLower === 'lzmods.com' ||
    hostLower === 'savelocation.net' ||
    hostLower === 'rentry.org' ||
    /\/how-to-/i.test(urlPath)
  ) {
    return 'guide';
  }

  const itemSignal = `${displayLabel} ${rawText} ${urlPath}`;

  if (
    /\.(?:rpy|rpa|rpyc)(?:\?|$|\b)/i.test(itemSignal) ||
    /\b(?:mod|mods|modded|patch|patcher|cheat|cheats|trainer|unlocker|uncensor|decensor|sound[s_-]*patch|voice[s_-]*patch|portrait)\b/i.test(
      itemSignal
    )
  ) {
    return 'mod';
  }

  if (/\b(?:saves?|savegame|savefile|persistent)\b/i.test(itemSignal)) {
    return 'save';
  }

  if (
    /\b(?:walkthrough|guide|roadmap|flowchart|ending[s]?)\b/i.test(itemSignal) ||
    /\.(?:pdf|txt|rtf|md|docx?)(?:\?|$|\b)/i.test(itemSignal)
  ) {
    return 'walkthrough';
  }

  if (/save/i.test(parentHeading)) return 'save';
  if (/mod|patch|cheat/i.test(parentHeading)) return 'mod';
  if (/walkthrough|guide/i.test(parentHeading)) return 'walkthrough';
  return 'other';
}

function extractReadableFilenameFromUrl(href: string): string | null {
  try {
    const u = new URL(href);
    const segments = u.pathname.split('/').filter(Boolean);
    if (segments.length === 0) return null;

    let candidate = segments[segments.length - 1];
    if (candidate.toLowerCase() === 'file' && segments.length >= 2) {
      candidate = segments[segments.length - 2];
    }

    if (!/\.[a-z0-9]{2,5}$/i.test(candidate) && candidate.length <= 16 && !/[-_ ]/.test(candidate)) {
      return null;
    }

    let decoded = candidate;
    for (let i = 0; i < 2; i++) {
      try {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      } catch {
        break;
      }
    }

    const cleaned = decoded
      .replace(/\.html$/i, '')
      .replace(/_+/g, ' ')
      .replace(/\s+-\s+/g, ' — ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.length >= 3 ? cleaned : null;
  } catch {
    return null;
  }
}

function deriveExtraDisplayLabel(
  $a: cheerio.Cheerio<Element>,
  rawText: string,
  href: string,
  parentHeading: string,
  hostname: string
): string {
  const norm = rawText.toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim();
  const hostBase = hostname.split('.')[0].toLowerCase();
  const isGeneric =
    !norm ||
    GENERIC_EXTRA_LABELS.has(norm) ||
    norm === hostBase ||
    norm.startsWith(`${hostBase} `) ||
    /^mirror\s*\d*$/i.test(norm) ||
    /^link\s*\d*$/i.test(norm);

  if (!isGeneric && rawText.length >= 4) {
    return rawText;
  }

  const fromUrl = extractReadableFilenameFromUrl(href);
  if (fromUrl) return fromUrl;

  if (/lzmods\.com|savelocation\.net|rentry\.org/i.test(hostname)) {
    const articleTitle = extractReadableArticleTitleFromUrl(href);
    if (articleTitle) return articleTitle;
  }

  const container = $a.closest('li, p, div');
  if (container.length) {
    const clone = container.clone();
    clone.find('a').remove();
    const ctxText = cleanText(clone.text())
      .replace(/[:\-–—|•]+$/g, '')
      .replace(/\b(download|from|mirror|link|click)\b\s*$/gi, '')
      .trim();
    if (ctxText.length >= 4 && ctxText.length <= 72 && !GENERIC_EXTRA_LABELS.has(ctxText.toLowerCase())) {
      return ctxText;
    }
  }

  if (parentHeading && !GENERIC_EXTRA_LABELS.has(parentHeading.toLowerCase())) {
    return parentHeading;
  }
  return rawText || hostname;
}

function sanitizeChangelogHtml($el: cheerio.Cheerio<AnyNode>): string | undefined {
  if (!$el.length) return undefined;
  return sanitizeHtmlFragment($el.html() || '') || undefined;
}

/** Sanitize an untrusted HTML fragment (changelogs/version notes) by removing
 *  active tags, event handlers, inline styles, and unsafe URL schemes. */
export function sanitizeHtmlFragment(rawHtml: string): string {
  if (!rawHtml) return '';
  const $ = cheerio.load(rawHtml);
  $('script, style, ins, iframe, object, embed, form, input, meta, link').remove();
  $('*').each((_, node) => {
    const attribs = ('attribs' in node ? node.attribs : {}) || {};
    for (const attrName of Object.keys(attribs)) {
      const lower = attrName.toLowerCase();
      const val = String(attribs[attrName] || '').trim();
      if (lower.startsWith('on') || lower === 'style' || lower === 'srcdoc') {
        $(node).removeAttr(attrName);
      } else if ((lower === 'href' || lower === 'src') && /^(?:javascript|vbscript|data):/i.test(val)) {
        $(node).removeAttr(attrName);
      }
    }
  });
  return $.html().trim();
}

export function parseGameDetailHtml(html: string, slug: string, url: string): GameDetail {
  const $ = cheerio.load(html);
  const rsc = extractNextFlightPayload(html);

  let postId = 0;
  const rscIdM = rsc.match(/"gameId":(\d+)/);
  if (rscIdM) postId = parseInt(rscIdM[1], 10);
  if (!postId) {
    const bodyClass = $('body').attr('class') || '';
    const bodyIdM = bodyClass.match(/postid-(\d+)/);
    if (bodyIdM) postId = parseInt(bodyIdM[1], 10);
  }

  // Parse <dl> definition pairs from "Game details"
  const dlMap = new Map<string, string>();
  $('dl').each((_, dl) => {
    $(dl)
      .find('dt')
      .each((__, dt) => {
        const key = cleanText($(dt).text()).toLowerCase();
        const dd = $(dt).next('dd');
        if (key && dd.length) {
          dlMap.set(key, cleanText(dd.text()));
        }
      });
  });

  const $h1 = $('[data-area="head"] h1, h1').first();
  const rawHeading = cleanText($h1.text());
  const ogTitle = $('meta[property="og:title"]').attr('content') || '';
  const titleFromH1 = cleanText($h1.clone().find('span').remove().end().text())
    .replace(/\s*\[(?:Ongoing|Finished|Abandoned|Onhold|Demo)\]\s*/i, ' ')
    .replace(/\s*-\s*Version:.*$/i, '')
    .trim();
  const title =
    titleFromH1 ||
    ogTitle.replace(/^\[[^\]]+\]\s*/, '').replace(/\s*-\s*Version:.*$/i, '').trim() ||
    slug;

  const coverUrl = resolveLewdZoneUrl(
    $('meta[property="og:image:url"]').attr('content') ||
      $('meta[property="og:image"]').attr('content') ||
      $('img[alt*="game cover" i], [data-area="media"] img').first().attr('src') ||
      ''
  );

  const screenshots: string[] = [];
  $('#screenshots img').each((_, img) => {
    const src = resolveLewdZoneUrl($(img).attr('src') || $(img).attr('data-src') || '');
    if (src && !screenshots.includes(src)) screenshots.push(src);
  });
  if (screenshots.length === 0) {
    $('.gallery .gallery-item a[href]').each((_, a) => {
      const href = resolveLewdZoneUrl($(a).attr('href') || '');
      if (href && /\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(href) && !screenshots.includes(href)) {
        screenshots.push(href);
      }
    });
  }

  // Rating
  let ratingAvg = 0;
  let ratingVotes = 0;
  const $reviewLink = $('[data-area="head"] a[href="#reviews"]').first();
  if ($reviewLink.length) {
    const titleAttr = $reviewLink.attr('title') || '';
    const m = titleAttr.match(/Rated\s+([\d.]+)\s+out\s+of\s+5\s+by\s+([\d,]+)/i);
    if (m) {
      ratingAvg = parseFloat(m[1]) || 0;
      ratingVotes = parseInt(m[2].replace(/,/g, ''), 10) || 0;
    } else {
      const txt = cleanText($reviewLink.text());
      const tm = txt.match(/([\d.]+)\s*\(([\d,]+)\)/);
      if (tm) {
        ratingAvg = parseFloat(tm[1]) || 0;
        ratingVotes = parseInt(tm[2].replace(/,/g, ''), 10) || 0;
      }
    }
  }
  if (!ratingVotes && dlMap.has('rating')) {
    const rm = (dlMap.get('rating') || '').match(/([\d.]+)\s*\/\s*5\s*\(([\d,]+)\)/);
    if (rm) {
      ratingAvg = parseFloat(rm[1]) || 0;
      ratingVotes = parseInt(rm[2].replace(/,/g, ''), 10) || 0;
    }
  }

  const $headDev = $('[data-area="head"] a[href*="/developer/"]').first();
  const developer =
    cleanText($headDev.text()) || dlMap.get('developer') || 'Unknown';
  const developerUrl =
    $('[data-area="head"] a[aria-label*="support the developer" i]').first().attr('href') ||
    $('[data-area="head"] a[target="_blank"][rel*="noopener"]').first().attr('href') ||
    undefined;

  const releaseDate = dlMap.get('released') || '';
  const gameSize = dlMap.get('size') || '';
  const censorship = dlMap.get('censorship') || '';
  const engine = dlMap.get('engine') || '';
  const views = dlMap.get('views') || '';

  let version = (dlMap.get('version') || '').replace(/^v\.?\s*/i, '');
  let state = capitalizeState(dlMap.get('state') || '');

  if (!version || !state) {
    $('[data-area="head"] .lz-pill').each((_, pill) => {
      const txt = cleanText($(pill).text());
      if (/^Version:/i.test(txt) && !version) {
        version = txt.replace(/^Version:\s*/i, '').replace(/^v\.?\s*/i, '');
      } else if (/^(Ongoing|Finished|Completed|Abandoned|Onhold|On hold|Demo)$/i.test(txt) && !state) {
        state = capitalizeState(txt);
      }
    });
  }

  // Tags
  const tags: TagItem[] = [];
  const seenTags = new Set<string>();
  $('main a[href*="/game-genre/"]').each((_, a) => {
    const $a = $(a);
    const tHref = $a.attr('href') || '';
    const m = tHref.match(/\/game-genre\/([^/?#]+)\/?/i);
    const label = extractCleanTagLabel($a);
    if (m && label && !seenTags.has(m[1])) {
      seenTags.add(m[1]);
      tags.push({ slug: m[1], label });
    }
  });

  // Synopsis, install notes, system requirements
  let synopsis = '';
  const aboutParas: string[] = [];
  $('#about .prose-game p').each((_, p) => {
    const t = cleanText($(p).text());
    if (t && !/consider supporting|report dead links/i.test(t)) aboutParas.push(t);
  });
  if (aboutParas.length > 0) synopsis = aboutParas.join('\n\n');
  if (!synopsis) {
    synopsis = cleanText($('#about .prose-game').text()) || $('meta[name="description"]').attr('content') || '';
  }

  let installNotes: string | undefined;
  const $install = $('#install');
  if ($install.length) {
    const $installBody = $install.find('.prose-game').first();
    const text = cleanText(($installBody.length ? $installBody : $install.clone().find('h2,h3,h4').remove().end()).text());
    if (text) installNotes = text;
  }

  let systemRequirements: string | undefined;
  $('h2, h3').each((_, h) => {
    if (/System requirements/i.test($(h).text())) {
      const $box = $(h).parent();
      const text = cleanText($box.clone().find('h2,h3,h4').remove().end().text());
      if (text) systemRequirements = text;
    }
  });

  // Changelog
  let changelogHtml: string | undefined;
  const $updatesCard = $('#updates .rounded-xl, #updates').first();
  if ($updatesCard.length) {
    const $clone = $updatesCard.clone();
    $clone.find('h2').first().remove();
    $clone.find('a[href="#changelog"]').remove();
    changelogHtml = sanitizeChangelogHtml($clone);
  }

  // Mirrors from RSC (all platforms) + DOM fallback
  let mirrors = parseMirrorsFromRsc(rsc);
  if (mirrors.length === 0) {
    mirrors = parseMirrorsFromDownloadsDom($);
  }

  // Locked community mirrors indicator when unauthenticated
  let lockedMirrorsCount: number | undefined;
  let lockedMirrorsSummary: string | undefined;
  const $moreBtn = $('#downloads .lz-more').first();
  if ($moreBtn.length) {
    const moreText = cleanText($moreBtn.text());
    const cm = moreText.match(/(\d+)\s+more\s+links?\s+on\s+other\s+hosts/i);
    if (cm) lockedMirrorsCount = parseInt(cm[1], 10);
    const spans = $moreBtn.find('span.block.truncate').first();
    if (spans.length) lockedMirrorsSummary = cleanText(spans.text());
  }

  // Versions list
  const versionsRaw = extractBalancedJson(rsc, '"versions":[') as GameVersionEntry[] | null;
  const versions: GameVersionEntry[] = [];
  if (Array.isArray(versionsRaw)) {
    for (const v of versionsRaw) {
      if (v?.label && v?.href) {
        versions.push({
          id: v.id,
          label: cleanText(v.label),
          date: cleanText(v.date || ''),
          href: resolveLewdZoneUrl(v.href),
          latest: Boolean(v.latest),
        });
      }
    }
  } else {
    $('#downloads .lz-vers a.lz-ver').each((_, a) => {
      const $a = $(a);
      const href = resolveLewdZoneUrl($a.attr('href') || '');
      const label = cleanText($a.find('.lz-ver__name').clone().find('.lz-badge').remove().end().text());
      const date = cleanText($a.find('.lz-ver__date').text());
      if (label && href) {
        versions.push({ label, date, href, latest: $a.find('.lz-badge').length > 0 });
      }
    });
  }

  // Walkthroughs, guides, mods, saves, web play URLs
  const webPlayUrls: { label: string; url: string }[] = [];
  const extras: ExtraLink[] = [];
  const seenExtras = new Set<string>();

  $('#walkthrough a[href], #about a[href], #install a[href], #downloads a[href]').each((_, a) => {
    const $a = $(a);
    if ($a.hasClass('lz-dl') || $a.hasClass('lz-ver')) return;
    const rawHref = ($a.attr('href') || '').trim();
    if (!rawHref || !rawHref.startsWith('http')) return;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawHref);
    } catch {
      return;
    }
    const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
    const isHost = (domain: string): boolean => hostname === domain || hostname.endsWith(`.${domain}`);
    if (
      isHost('lewdzone.com') ||
      isHost('gamex.to') ||
      isHost('discord.gg') ||
      (isHost('discord.com') && parsedUrl.pathname.startsWith('/invite')) ||
      isHost('patreon.com') ||
      /how-to-whitelist|adblock/i.test(parsedUrl.pathname)
    ) {
      return;
    }
    if (seenExtras.has(rawHref)) return;

    const text = cleanText($a.text());

    if (/^online$/i.test(text) || /itch\.io|newgrounds\.com/i.test(hostname)) {
      seenExtras.add(rawHref);
      webPlayUrls.push({ label: text || hostname, url: rawHref });
      return;
    }

    const parentSection = $a.closest('details, section');
    const parentHeading = cleanText(parentSection.find('summary, h2, h3, h4').first().text());
    if (
      parentSection.attr('id') === 'walkthrough' ||
      /walkthrough|guide|save|mod|patch|cheat/i.test(`${parentHeading} ${text} ${rawHref}`)
    ) {
      seenExtras.add(rawHref);
      const displayLabel = deriveExtraDisplayLabel($a, text, rawHref, parentHeading, hostname);
      const category = classifyExtraCategory(displayLabel, text, rawHref, hostname, parentHeading);
      extras.push({
        label: displayLabel,
        host: hostname,
        url: rawHref,
        category,
      });
    }
  });

  // Related games ("More from ..." and "Similar games")
  const relatedGames: GameSummary[] = [];
  const seenRelated = new Set<string>([slug]);
  $('h2').each((_, h) => {
    const heading = cleanText($(h).text());
    if (!/Similar games|More from/i.test(heading)) return;
    $(h)
      .parent()
      .find('ul li a[href*="/game/"]')
      .each((__, a) => {
        const $a = $(a);
        const href = $a.attr('href') || '';
        const relSlug = slugFromUrl(href);
        if (!relSlug || seenRelated.has(relSlug)) return;
        seenRelated.add(relSlug);
        const cover = resolveLewdZoneUrl($a.find('img').first().attr('src') || '');
        const relTitle =
          cleanText($a.find('p').first().text()) ||
          cleanText($a.find('span.font-medium').first().text()) ||
          relSlug;
        const relState = capitalizeState($a.find('.gst').first().attr('title') || '');
        const relVer = cleanText($a.find('.gst span').last().text()).replace(/^v\.?\s*/i, '');
        relatedGames.push({
          slug: relSlug,
          url: resolveLewdZoneUrl(href),
          title: relTitle,
          version: relVer,
          developer: '',
          excerpt: '',
          coverUrl: cover,
          previewImages: cover ? [cover] : [],
          imageCount: cover ? 1 : 0,
          state: relState,
          engine: '',
          platforms: [],
          tags: [],
        });
      });
  });

  const requestUpdateUrl = resolveLewdZoneUrl(
    $('a[href*="/requests/new/"]').first().attr('href') || undefined
  ) || undefined;
  const reportBrokenUrl =
    resolveLewdZoneUrl($('a[href*="/forum/new/"]').first().attr('href') || undefined) ||
    requestUpdateUrl;

  return {
    postId,
    slug,
    url,
    title,
    rawHeading,
    coverUrl,
    screenshots,
    developer,
    developerUrl,
    releaseDate,
    gameSize,
    expectedSizeBytes: parseHumanSizeToBytes(gameSize),
    censorship,
    engine,
    version,
    state,
    views,
    rating: {
      average: ratingAvg,
      votes: ratingVotes,
    },
    tags,
    synopsis,
    installNotes,
    systemRequirements,
    changelogHtml,
    mirrors,
    lockedMirrorsCount,
    lockedMirrorsSummary,
    versions: versions.length > 0 ? versions : undefined,
    extras,
    webPlayUrls,
    relatedGames: normalizeGameSummaries(relatedGames),
    reportBrokenUrl,
    requestUpdateUrl,
  };
}

export function parseCatalogTagsHtml(html: string): TagItem[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const tags: TagItem[] = [];

  $('a[href*="/game-genre/"]').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href') || '';
    const m = href.match(/\/game-genre\/([^/?#]+)\/?/i);
    if (!m) return;
    const slug = m[1].trim();
    if (!slug || seen.has(slug)) return;
    const label = extractCleanTagLabel($a) || slug;
    seen.add(slug);
    tags.push({ slug, label });
  });

  if (tags.length === 0) {
    $('input[name="tags[]"]').each((_, input) => {
      const slug = ($(input).attr('value') || '').trim();
      if (!slug || seen.has(slug)) return;
      const label = cleanText($(input).parent().text()) || slug;
      seen.add(slug);
      tags.push({ slug, label });
    });
  }

  tags.sort((a, b) => a.label.localeCompare(b.label));
  return tags;
}
