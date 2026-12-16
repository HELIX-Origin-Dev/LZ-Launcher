#!/usr/bin/env node
/**
 * Bundle the Electron main process and preload with esbuild.
 *
 * Output: `dist-electron/` — CommonJS consumed by the packaged app:
 *   dist-electron/main/index.js    Electron entry (single-file bundle)
 *   dist-electron/preload/index.js contextBridge (single-file bundle)
 *
 * Startup rationale (research: .opencode/research/startup-performance.md):
 * hundreds of small `require()`s from inside asar are a classic slow
 * cold-start shape on Windows; one bundle pays module-graph overhead
 * once. Typechecking stays with tsc (`scripts/check/typecheck.mjs`) —
 * this script only emits JS. Native/asset-loaded deps stay external
 * (`electron`, `@ghostery/adblocker-electron` loads WASM by path).
 *
 * The renderer is NOT compiled here — Vite owns that (see build/renderer.mjs).
 *
 * Usage:
 *   node scripts/build/electron.mjs [--dry-run] [--watch]
 *
 * Flags:
 *   --dry-run     print the plan, change nothing
 *   --watch       rebuild on change (used by dev/electron.mjs)
 */
import { log, timed, fail, announceMode, parseFlag, DRY_RUN, ROOT_DIR } from '../_common.mjs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const SCOPE = 'build:electron';

// 7zip-bin resolves its bundled 7za binary by package-relative path, so it
// must stay external (and asar-unpacked at packaging time).
const EXTERNAL = ['electron', '@ghostery/adblocker-electron', '7zip-bin'];

function bundleOptions() {
  return {
    entryPoints: [
      { in: path.join(ROOT_DIR, 'src/main/index.ts'), out: 'main/index' },
      { in: path.join(ROOT_DIR, 'src/preload/index.ts'), out: 'preload/index' },
    ],
    outdir: path.join(ROOT_DIR, 'dist-electron'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: EXTERNAL,
    logLevel: 'warning',
  };
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Electron build (esbuild bundle)');

  const watch = parseFlag('watch') === true;

  if (DRY_RUN) {
    log.step(SCOPE, `would bundle main+preload -> dist-electron/ (external: ${EXTERNAL.join(', ')})`);
    return;
  }

  if (watch) {
    log.step(SCOPE, 'watch mode — rebuilds on change');
    const ctx = await esbuild.context(bundleOptions());
    await ctx.watch();
    log.ok(SCOPE, 'watching main/preload/shared for changes');
    return;
  }

  await timed(SCOPE, 'esbuild', async () => {
    await esbuild.build(bundleOptions());
  });
  log.ok(SCOPE, 'main/preload bundled to dist-electron/');
}

main().catch(fail(SCOPE));
