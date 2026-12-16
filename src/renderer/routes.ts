import type { CatalogQuery } from '../shared/types';

/** In-app routing (no router dependency — the shell owns the route). */
export type Route =
  | { page: 'dashboard' }
  | { page: 'catalog'; query?: CatalogQuery }
  | { page: 'game'; slug: string; version?: string }
  | { page: 'library' }
  | { page: 'downloads' }
  | { page: 'settings' }
  | { page: 'profile' }
  | { page: 'community' }
  | { page: 'requests' };

export type Navigate = (route: Route) => void;
export type OpenGame = (slug: string, version?: string) => void;
