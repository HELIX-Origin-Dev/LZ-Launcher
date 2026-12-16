#!/usr/bin/env node
/**
 * Typecheck both compilation targets without emitting anything.
 *
 * Two separate projects, checked independently so a failure names the boundary
 * it broke in:
 *   - renderer + shared      (tsconfig.json)
 *   - main + preload + shared (tsconfig.electron.json)
 *
 * Usage:
 *   node scripts/check/typecheck.mjs [--target=all|renderer|electron] [--dry-run]
 */
import { run, log, timed, fail, announceMode, parseFlag, formatDuration } from '../_common.mjs';

const SCOPE = 'check:type';

const PROJECTS = {
  renderer: { config: 'tsconfig.json', label: 'renderer + shared' },
  electron: { config: 'tsconfig.electron.json', label: 'main + preload + shared' },
};

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Typecheck');

  const target = String(parseFlag('target', 'all')).toLowerCase();
  const keys = target === 'all' ? Object.keys(PROJECTS) : [target];

  for (const key of keys) {
    const project = PROJECTS[key];
    if (!project) {
      throw new Error(`Unknown --target=${key}. Expected one of: all, ${Object.keys(PROJECTS).join(', ')}`);
    }
    log.step(SCOPE, `${key}: ${project.label} (${project.config})`);
  }

  const started = Date.now();
  const failures = [];

  for (const key of keys) {
    const { config } = PROJECTS[key];
    try {
      await timed(SCOPE, `typecheck ${key}`, () => run('tsc', ['--noEmit', '-p', config]));
    } catch (err) {
      failures.push({ key, config, err });
    }
  }

  if (failures.length) {
    log.error(SCOPE, `${failures.length} project(s) failed typecheck:`);
    for (const f of failures) log.error(SCOPE, `  - ${f.key} (${f.config})`);
    throw new Error(`Typecheck failed for: ${failures.map((f) => f.key).join(', ')}`);
  }

  log.ok(SCOPE, `all ${keys.length} project(s) typecheck clean in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));
