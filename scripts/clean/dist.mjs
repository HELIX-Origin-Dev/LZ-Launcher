#!/usr/bin/env node
/**
 * Remove generated build output.
 *
 * Only deletes things the build produces — never source, never config.
 *
 * Usage:
 *   node scripts/clean/dist.mjs [--all] [--dry-run]
 *
 * Flags:
 *   --all       also clear caches and installed dependencies
 *   --dry-run   print what would be removed, delete nothing
 */
import { log, fail, announceMode, parseFlag, removePath, exists, formatDuration } from '../_common.mjs';

const SCOPE = 'clean';

const BUILD_OUTPUTS = ['dist', 'dist-electron', 'build/app', 'build/installer'];

const EXTRA = ['.vite', '.vite-temp', 'node_modules/.vite', 'tsconfig.tsbuildinfo'];

const HEAVY = ['node_modules', '.npm-cache'];

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Clean build output');

  const all = parseFlag('all') === true;
  const started = Date.now();

  const targets = [...BUILD_OUTPUTS, ...EXTRA, ...(all ? HEAVY : [])];
  let removed = 0;

  for (const target of targets) {
    if (!exists(target)) {
      log.step(SCOPE, `absent   ${target}`);
      continue;
    }
    const didRemove = removePath(target);
    if (didRemove) {
      log.step(SCOPE, `removed  ${target}`);
      removed++;
    }
  }

  if (!all) {
    log.step(SCOPE, '(pass --all to also clear node_modules and .npm-cache)');
  }

  log.ok(SCOPE, `${removed} item(s) removed in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));
