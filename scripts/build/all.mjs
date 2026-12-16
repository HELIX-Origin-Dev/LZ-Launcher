#!/usr/bin/env node
/**
 * Full build pipeline: renderer → main/preload/shared → (optionally) package → installer.
 *
 * This is the composition point. Each phase is a standalone script, so you can
 * always run one of them directly when you only need that phase.
 *
 * Usage:
 *   node scripts/build/all.mjs [--target=win|mac|linux|all|dir] [--dry-run] [--no-package] [--sign] [--no-installer]
 *
 * Flags:
 *   --target=<t>  forwarded to scripts/build/package.mjs
 *   --no-package  build only, skip the packaging step
 *   --sign        forwarded to scripts/build/package.mjs
 *   --no-installer  skip the Setup installer step (Windows only;
 *                 runs after packaging, never before it — the installer
 *                 embeds the packaged payload)
 *   --dry-run     print the plan, change nothing
 */
import {
  runPhaseScript,
  log,
  fail,
  announceMode,
  parseFlag,
  formatDuration,
} from '../_common.mjs';

const SCOPE = 'build:all';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Full build pipeline');

  const started = Date.now();
  const noPackage = parseFlag('no-package') === true;

  await runPhaseScript('scripts/build/renderer.mjs');
  await runPhaseScript('scripts/build/electron.mjs');

  if (noPackage) {
    log.warn(SCOPE, 'skipping package step (--no-package)');
  } else {
    const forward = [];
    for (const flag of ['target', 'sign', 'no-fuses']) {
      const value = parseFlag(flag);
      if (value === true) forward.push(`--${flag}`);
      else if (value !== undefined) forward.push(`--${flag}=${value}`);
    }
    await runPhaseScript('scripts/build/package.mjs', forward);

    // Setup installer — strictly AFTER packaging: it embeds the
    // packaged app payload (NSIS engine source), so it must never
    // run before or concurrently with the package step.
    const target = parseFlag('target');
    if (parseFlag('no-installer') === true) {
      log.warn(SCOPE, 'skipping installer step (--no-installer)');
    } else if (target === 'mac' || target === 'linux') {
      log.warn(SCOPE, `skipping installer step (Windows-only installer, target=${target})`);
    } else if (process.platform !== 'win32') {
      log.warn(SCOPE, 'skipping installer step (Windows host only)');
    } else {
      await runPhaseScript(
        'scripts/build/installer.mjs',
        parseFlag('sign') === true ? ['--sign'] : [],
      );
    }
  }

  log.ok(SCOPE, `build pipeline complete in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));
