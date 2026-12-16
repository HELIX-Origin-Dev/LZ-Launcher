#!/usr/bin/env node
/**
 * Development renderer server (Vite) with watch + overlay.
 *
 * This is the UI half of the dev loop. Pair it with `scripts/dev/electron.mjs`
 * for the main process, or use `scripts/dev/start.mjs` to run both together.
 *
 * Usage:
 *   node scripts/dev/renderer.mjs [--port=5174] [--open]
 */
import { run, log, fail, announceMode, parseFlag } from '../_common.mjs';

const SCOPE = 'dev:renderer';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Dev renderer (Vite)');

  const port = String(parseFlag('port', '5174'));
  const args = ['--port', port, '--strictPort'];
  if (parseFlag('open')) args.push('--open');

  log.step(SCOPE, `http://localhost:${port}`);
  log.step(SCOPE, 'Ctrl+C to stop');

  await run('vite', args);
}

main().catch(fail(SCOPE));
