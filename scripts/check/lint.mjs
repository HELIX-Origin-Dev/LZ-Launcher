#!/usr/bin/env node
/**
 * Lint `src/` and `scripts/` with the flat ESLint config.
 * Warnings fail the lane (`--max-warnings=0`) so the suite stays honest
 * rather than accumulating tolerated findings.
 *
 * Usage:
 *   node scripts/check/lint.mjs [paths...] [--dry-run]
 */
import { run, log, fail, announceMode, formatDuration } from '../_common.mjs';

const SCOPE = 'check:lint';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Lint');
  const targets = process.argv.slice(2).filter((a) => a !== '--dry-run');
  const paths = targets.length ? targets : ['src', 'scripts', 'eslint.config.mjs'];
  for (const p of paths) log.step(SCOPE, p);

  const started = Date.now();
  await run('eslint', [...paths, '--max-warnings=0']);
  log.ok(SCOPE, `lint clean in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));
