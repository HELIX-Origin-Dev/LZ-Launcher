#!/usr/bin/env node
/**
 * Compile the Electron main process, preload and shared code with tsc.
 *
 * Output: `dist-electron/` — CommonJS consumed by the packaged app:
 *   dist-electron/main/index.js    Electron entry
 *   dist-electron/preload/index.js contextBridge
 *   dist-electron/shared/*.js      isomorphic modules
 *
 * The renderer is NOT compiled here — Vite owns that (see build/renderer.mjs).
 *
 * Usage:
 *   node scripts/build/electron.mjs [--dry-run] [--watch]
 *
 * Flags:
 *   --dry-run     print the plan, change nothing
 *   --watch       recompile on change (used by dev/electron.mjs)
 */
import { run, log, timed, fail, announceMode, parseFlag } from '../_common.mjs';

const SCOPE = 'build:electron';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Electron build (tsc)');

  const watch = parseFlag('watch') === true;
  const args = ['-p', 'tsconfig.electron.json'];
  if (watch) {
    args.push('--watch', '--preserveWatchOutput');
    log.step(SCOPE, 'watch mode — recompiles on change');
  }

  await timed(SCOPE, watch ? 'tsc --watch' : 'tsc', () => run('tsc', args));
  if (!watch) log.ok(SCOPE, 'main/preload/shared compiled to dist-electron/');
}

main().catch(fail(SCOPE));
