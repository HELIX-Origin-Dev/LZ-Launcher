#!/usr/bin/env node
/**
 * Development loop: renderer dev server + Electron main process together.
 *
 * Composition only — each half is its own script (`scripts/dev/renderer.mjs`
 * and `scripts/dev/electron.mjs`) and can be run standalone when you only need
 * one of them.
 *
 * Usage:
 *   node scripts/dev/start.mjs [--port=5174] [--no-restart] [--prod]
 */
import {
  spawnBackground,
  killTree,
  log,
  fail,
  announceMode,
  parseFlag,
  formatDuration,
} from '../_common.mjs';

const SCOPE = 'dev:start';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Development loop');

  const started = Date.now();
  const port = String(parseFlag('port', '5174'));
  const devUrl = `http://localhost:${port}`;

  // 1. renderer dev server
  log.step(SCOPE, `renderer on ${devUrl}`);
  const renderer = spawnBackground(process.execPath, [
    new URL('./renderer.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    '--port',
    port,
  ]);

  // 2. main process, pointed at that server
  log.step(SCOPE, 'electron main process (watching for changes)');
  const electronArgs = [
    new URL('./electron.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    `--url=${devUrl}`,
  ];
  if (parseFlag('no-restart') !== true) electronArgs.push('--restart');
  if (parseFlag('prod') === true) electronArgs.push('--prod');

  const electron = spawnBackground(process.execPath, electronArgs);

  log.step(SCOPE, 'Ctrl+C to stop both');

  const shutdown = (code = 0) => {
    log.info(SCOPE, `shutting down after ${formatDuration(Date.now() - started)}`);
    killTree(electron);
    killTree(renderer);
    process.exit(code);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  // Whichever half exits first tears the loop down, so a crashed main process
  // never leaves a dangling Vite server behind.
  const onChildExit = (name) => (code) => {
    log.warn(SCOPE, `${name} exited with code ${code ?? 0}`);
    shutdown(code ?? 0);
  };
  renderer.on('exit', onChildExit('renderer'));
  electron.on('exit', onChildExit('electron'));
}

main().catch(fail(SCOPE));
