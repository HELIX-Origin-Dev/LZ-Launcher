#!/usr/bin/env node
/**
 * Build the renderer bundle with Vite.
 *
 * Output: `dist/` — the static UI that the main process loads.
 *
 * Usage:
 *   node scripts/build/renderer.mjs [--dry-run]
 *
 * Flags:
 *   --dry-run     print the plan, change nothing
 *   --mode=<m>    Vite mode (default: production)
 */
import { run, log, timed, fail, announceMode, parseFlag } from '../_common.mjs';

const SCOPE = 'build:renderer';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Renderer build (Vite)');

  const mode = parseFlag('mode', 'production');
  const args = ['build'];
  if (mode !== 'production') args.push('--mode', String(mode));
  log.step(SCOPE, `mode: ${mode}`);

  await timed(SCOPE, 'vite build', () => run('vite', args));
  log.ok(SCOPE, 'renderer bundle ready in dist/');
}

main().catch(fail(SCOPE));
