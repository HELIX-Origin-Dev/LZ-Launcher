#!/usr/bin/env node
/**
 * Parser fixture check (manual lane, not part of CI profiles).
 *
 * Runs the ported LewdZone HTML parser against gzipped captures of
 * the live home / catalog / detail pages (scripts/check/fixtures/)
 * and asserts the extracted shapes the app depends on. The site is
 * scraped markup — if LewdZone changes its HTML, this fails loudly
 * here instead of silently in the app.
 *
 * Recapture: fetch the three URLs with a desktop-Chrome UA, gzip
 * -9, and replace the fixture files (keep names/slugs/page params:
 * home `/`, catalog `/games/?sort=Popularity`, detail
 * `/game/being-a-dik-a6z/`).
 *
 * Usage: node scripts/check/parser-fixtures.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { ROOT_DIR, log, fail } from '../_common.mjs';

const SCOPE = 'check:parser-fixtures';
const require = createRequire(import.meta.url);

function assert(cond, label) {
  if (!cond) throw new Error(`fixture assertion failed: ${label}`);
  log.ok(SCOPE, label);
}

function main() {
  log.section(SCOPE, 'Parser fixture check');
  const outDir = path.join(ROOT_DIR, 'build', 'parser-check');
  fs.mkdirSync(outDir, { recursive: true });
  const sharedFiles = ['types', 'hosts', 'transfer', 'links', 'gameSummary', 'format', 'tags', 'lewdzoneParser']
    .map((n) => path.join(ROOT_DIR, 'src', 'shared', `${n}.ts`));
  const tsc = spawnSync(
    process.execPath,
    [
      path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc'),
      ...sharedFiles,
      '--module', 'commonjs',
      '--target', 'es2022',
      '--moduleResolution', 'node',
      '--esModuleInterop',
      '--skipLibCheck',
      '--outDir', outDir,
    ],
    { encoding: 'utf8' }
  );
  if (tsc.status !== 0) {
    console.error(tsc.stdout);
    console.error(tsc.stderr);
    throw new Error('tsc compile of shared parser failed');
  }

  const parser = require(path.join(outDir, 'lewdzoneParser.js'));
  const read = (name) =>
    zlib.gunzipSync(fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'check', 'fixtures', name))).toString('utf8');

  const homeHtml = read('home.html.gz');
  const rails = parser.parseHomeRailsHtml(homeHtml);
  assert(rails.popular.length >= 6, `home popular rail parsed (${rails.popular.length} games)`);
  assert(rails.recentlyUpdated.length >= 6, `home recently-updated rail parsed (${rails.recentlyUpdated.length})`);
  assert(rails.newGames.length >= 3, `home new-games rail parsed (${rails.newGames.length})`);
  const featured = parser.parseHomeFeaturedHtml(homeHtml, rails.popular);
  assert(featured.length > 0, `home featured parsed (${featured.length})`);

  const catalog = parser.parseCatalogHtml(read('catalog.html.gz'), 1);
  assert(catalog.games.length >= 10, `catalog games parsed (${catalog.games.length} on page ${catalog.page}/${catalog.totalPages})`);
  const first = catalog.games[0];
  assert(Boolean(first.slug && first.title && first.coverUrl), `catalog first card complete (${first.slug})`);
  assert(first.tags.length > 0, `catalog first card tags parsed (${first.tags.length})`);

  const detail = parser.parseGameDetailHtml(
    read('detail.html.gz'),
    'being-a-dik-a6z',
    'https://lewdzone.com/game/being-a-dik-a6z/'
  );
  assert(detail.title.toLowerCase().includes('being a dik'), `detail title parsed (${detail.title})`);
  assert(detail.mirrors.length > 0 || (detail.lockedMirrorsCount || 0) > 0, `detail mirrors parsed (${detail.mirrors.length} unlocked, ${detail.lockedMirrorsCount ?? 0} locked)`);
  assert((detail.versions || []).length >= 2, `detail versions parsed (${(detail.versions || []).length})`);
  assert(detail.tags.length > 5, `detail tags parsed (${detail.tags.length})`);
  assert(detail.screenshots.length > 0, `detail screenshots parsed (${detail.screenshots.length})`);

  log.ok(SCOPE, 'PASS');
}

try {
  main();
} catch (err) {
  fail(SCOPE)(err);
}
