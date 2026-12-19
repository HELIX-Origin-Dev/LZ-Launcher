/**
 * Client wrapper around `workers/parseWorker.ts`.
 *
 * Lazily spawns one reusable `worker_threads` Worker for HTML parsing so
 * startup stays instant and large storefront responses never stall the
 * Electron main event loop. Falls back transparently to inline parsing if
 * the compiled worker script is unavailable (e.g. tsx/unit harness).
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  AzGameEntry,
  BlogPostItem,
  CatalogResult,
  DeveloperItem,
  GameDetail,
  GameSummary,
} from '../../shared/types';
import {
  parseAzGamesHtml,
  parseBlogHtml,
  parseCatalogHtml,
  parseDevelopersHtml,
  parseGameDetailHtml,
  parseHomeRailsHtml,
} from '../../shared/lewdzoneParser';
import type { ParseWorkerRequest, ParseWorkerResponse } from '../workers/parseWorker';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

function resolveWorkerScript(): string | null {
  const candidates = [
    path.join(__dirname, 'workers', 'parseWorker.js'),
    path.join(__dirname, '..', 'workers', 'parseWorker.js'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingCall>();

function failAll(reason: string): void {
  for (const [, call] of pending) {
    call.reject(new Error(reason));
  }
  pending.clear();
}

function getWorker(): Worker | null {
  if (worker) return worker;
  const scriptPath = resolveWorkerScript();
  if (!scriptPath) return null;
  try {
    const w = new Worker(scriptPath);
    w.unref();
    w.on('message', (msg: ParseWorkerResponse) => {
      const call = pending.get(msg.id);
      if (!call) return;
      pending.delete(msg.id);
      if (msg.ok) call.resolve(msg.data);
      else call.reject(new Error(msg.error));
    });
    w.on('error', (err) => {
      worker = null;
      failAll(err instanceof Error ? err.message : String(err));
    });
    w.on('exit', (code) => {
      if (worker === w) worker = null;
      if (code !== 0) failAll(`Parse worker exited with code ${code}`);
    });
    worker = w;
    return w;
  } catch {
    return null;
  }
}

type RequestPayload =
  | { op: 'catalog'; html: string; page: number }
  | { op: 'detail'; html: string; slug: string; url: string }
  | { op: 'homeRails'; html: string }
  | { op: 'az'; html: string }
  | { op: 'developers'; html: string }
  | { op: 'blog'; html: string };

function runInWorker<T>(payload: RequestPayload, fallback: () => T): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.resolve(fallback());
  return new Promise<T>((resolve, reject) => {
    const id = nextId++;
    pending.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
    });
    w.postMessage({ id, ...payload } satisfies ParseWorkerRequest);
  }).catch(() => fallback());
}

export function parseCatalogOffThread(html: string, page: number): Promise<CatalogResult> {
  return runInWorker({ op: 'catalog', html, page }, () => parseCatalogHtml(html, page));
}

export function parseGameDetailOffThread(
  html: string,
  slug: string,
  url: string
): Promise<GameDetail> {
  return runInWorker({ op: 'detail', html, slug, url }, () =>
    parseGameDetailHtml(html, slug, url)
  );
}

export function parseHomeRailsOffThread(html: string): Promise<{
  popular: GameSummary[];
  recentlyUpdated: GameSummary[];
  newGames: GameSummary[];
  topRated: GameSummary[];
  completed: GameSummary[];
}> {
  return runInWorker({ op: 'homeRails', html }, () => parseHomeRailsHtml(html));
}

export function parseAzGamesOffThread(html: string): Promise<AzGameEntry[]> {
  return runInWorker({ op: 'az', html }, () => parseAzGamesHtml(html));
}

export function parseDevelopersOffThread(html: string): Promise<DeveloperItem[]> {
  return runInWorker({ op: 'developers', html }, () => parseDevelopersHtml(html));
}

export function parseBlogOffThread(html: string): Promise<BlogPostItem[]> {
  return runInWorker({ op: 'blog', html }, () => parseBlogHtml(html));
}

export function disposeParseWorker(): void {
  if (worker) {
    void worker.terminate();
    worker = null;
  }
  failAll('Parse worker disposed');
}
