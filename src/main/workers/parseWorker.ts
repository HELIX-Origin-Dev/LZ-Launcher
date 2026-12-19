/**
 * Background worker thread for HTML parsing in LZ Launcher.
 *
 * Offloads large storefront HTML parses (catalog grids, game detail pages,
 * home rails, A-Z index, developer/blog directories) off the Electron main
 * thread so window rendering, IPC, and downloads stay responsive.
 */
import { parentPort } from 'node:worker_threads';
import {
  parseAzGamesHtml,
  parseBlogHtml,
  parseCatalogHtml,
  parseDevelopersHtml,
  parseGameDetailHtml,
  parseHomeRailsHtml,
} from '../../shared/lewdzoneParser';

export type ParseWorkerRequest =
  | { id: number; op: 'catalog'; html: string; page: number }
  | { id: number; op: 'detail'; html: string; slug: string; url: string }
  | { id: number; op: 'homeRails'; html: string }
  | { id: number; op: 'az'; html: string }
  | { id: number; op: 'developers'; html: string }
  | { id: number; op: 'blog'; html: string };

export type ParseWorkerResponse =
  | { id: number; ok: true; data: unknown }
  | { id: number; ok: false; error: string };

if (parentPort) {
  parentPort.on('message', (msg: ParseWorkerRequest) => {
    try {
      let data: unknown;
      switch (msg.op) {
        case 'catalog':
          data = parseCatalogHtml(msg.html, msg.page);
          break;
        case 'detail':
          data = parseGameDetailHtml(msg.html, msg.slug, msg.url);
          break;
        case 'homeRails':
          data = parseHomeRailsHtml(msg.html);
          break;
        case 'az':
          data = parseAzGamesHtml(msg.html);
          break;
        case 'developers':
          data = parseDevelopersHtml(msg.html);
          break;
        case 'blog':
          data = parseBlogHtml(msg.html);
          break;
      }
      parentPort!.postMessage({ id: msg.id, ok: true, data } satisfies ParseWorkerResponse);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      parentPort!.postMessage({ id: msg.id, ok: false, error } satisfies ParseWorkerResponse);
    }
  });
}
