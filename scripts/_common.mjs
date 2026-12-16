/**
 * Shared kernel for the modular `scripts/` tooling.
 *
 * These scripts wrap the native toolchain (tsc, vite, electron, eslint)
 * rather than replacing it. They exist to add what the raw commands lack:
 * consistent logging, timing, dry-run safety, fine-grained phase control, and
 * zero shell interpolation on Windows.
 *
 * Design rules for anything built on top of this module:
 *
 *  - **One script, one job.** Each entry point does exactly one thing and does
 *    it well. Composition happens by calling sibling scripts, not by growing a
 *    single monolith.
 *  - **Never use `shell: true`.** Tools are resolved to their JS entrypoints in
 *    `node_modules` so we never spawn `cmd.exe`. This avoids DEP0190 warnings
 *    and orphaned grandchild processes on Ctrl+C.
 *  - **Dry-run must never mutate.** `--dry-run` (or `HELIX_DRY_RUN=1`) prints
 *    the plan and touches nothing. Verification always goes through dry-run.
 *  - **Fail loudly and specifically.** A failing step reports which command,
 *    which args, and which exit code.
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Repo root — `scripts/` lives directly beneath it. */
export const ROOT_DIR = path.resolve(__dirname, '..');

export const IS_WIN = process.platform === 'win32';

/**
 * Dry-run mode. When set, no build/check/clean command is spawned and no file
 * is created, modified or deleted. Callers log exactly what they *would* do.
 */
export const DRY_RUN = process.argv.includes('--dry-run') || process.env.HELIX_DRY_RUN === '1';

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

const ANSI = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
};

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

function paint(code, text) {
  return useColor ? `${code}${text}${ANSI.reset}` : text;
}

function timestamp() {
  return new Date().toISOString().slice(11, 19);
}

/** Structured logger. Every script takes a `scope` so output is attributable. */
export const log = {
  info(scope, msg) {
    console.log(`${paint(ANSI.dim, `[${timestamp()}]`)} ${paint(ANSI.cyan, `[${scope}]`)} ${msg}`);
  },
  ok(scope, msg) {
    console.log(`${paint(ANSI.dim, `[${timestamp()}]`)} ${paint(ANSI.green, `[${scope}]`)} ${msg}`);
  },
  warn(scope, msg) {
    console.warn(`${paint(ANSI.dim, `[${timestamp()}]`)} ${paint(ANSI.yellow, `[${scope}]`)} ${msg}`);
  },
  error(scope, msg) {
    console.error(`${paint(ANSI.dim, `[${timestamp()}]`)} ${paint(ANSI.red, `[${scope}]`)} ${msg}`);
  },
  /** Major phase banner. */
  section(scope, title) {
    const bar = '─'.repeat(Math.max(0, 58 - title.length));
    console.log(`\n${paint(ANSI.magenta, `━━ ${title} ${bar}`)} ${paint(ANSI.dim, `[${scope}]`)}`);
  },
  /** Indented sub-step, for use inside a section. */
  step(scope, msg) {
    console.log(`  ${paint(ANSI.dim, '·')} ${msg}`);
  },
};

// ---------------------------------------------------------------------------
// CLI flags
// ---------------------------------------------------------------------------

/**
 * Read a CLI flag in three forms: `--name=value`, `--name value`, or bare
 * `--name` (returns `true`). Falls back to `npm_config_name` then `fallback`.
 */
export function parseFlag(name, fallback = undefined) {
  const argv = process.argv.slice(2);
  const prefix = `--${name}=`;
  const inline = argv.find((a) => a.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);

  const idx = argv.indexOf(`--${name}`);
  if (idx !== -1) {
    const next = argv[idx + 1];
    if (next !== undefined && !next.startsWith('--')) return next;
    return true;
  }

  const npmKey = `npm_config_${name.replace(/-/g, '_')}`;
  if (process.env[npmKey]) return process.env[npmKey];

  return fallback;
}

/** All positional (non-flag) arguments. */
export function positionalArgs() {
  return process.argv.slice(2).filter((a) => !a.startsWith('--'));
}

// ---------------------------------------------------------------------------
// Process execution
// ---------------------------------------------------------------------------

/**
 * Node CLI tools resolved straight to their JS entrypoint so we never need
 * `cmd.exe` or `shell: true` on Windows.
 */
const DIRECT_JS_BINS = {
  tsc: 'typescript/bin/tsc',
  vite: 'vite/bin/vite.js',
  electron: 'electron/cli.js',
  eslint: 'eslint/bin/eslint.js',
};

/**
 * Map a tool name to the exact command + args to execute.
 * Returns a bare tool name unchanged so system binaries still work.
 */
export function resolveInvocation(tool, args = []) {
  const entry = DIRECT_JS_BINS[tool];
  if (entry) {
    const scriptPath = path.join(ROOT_DIR, 'node_modules', entry);
    if (fs.existsSync(scriptPath)) {
      return { command: process.execPath, finalArgs: [scriptPath, ...args] };
    }
  }
  return { command: tool, finalArgs: args };
}

/**
 * Spawn a tool and resolve when it exits.
 *
 * @param {string}   tool        tool name (`tsc`, `vite`, ...) or a binary
 * @param {string[]} args
 * @param {object}   [opts]      { cwd, env, stdio, allowFailure }
 * @returns {Promise<number>}    exit code
 */
export function run(tool, args = [], opts = {}) {
  const { command, finalArgs } = resolveInvocation(tool, args);
  const cwd = opts.cwd || ROOT_DIR;

  if (DRY_RUN) {
    log.info('dry-run', `would run: ${command} ${finalArgs.join(' ')}`);
    if (cwd !== ROOT_DIR) log.info('dry-run', `         cwd: ${cwd}`);
    return Promise.resolve(0);
  }

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(command, finalArgs, {
      cwd,
      stdio: opts.stdio || 'inherit',
      shell: false,
      env: { ...process.env, ...(opts.env || {}) },
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (code === 0) {
        resolve(0);
        return;
      }
      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      if (opts.allowFailure) {
        log.warn('run', `${tool} failed (${reason}) after ${secs}s — continuing`);
        resolve(code ?? 1);
        return;
      }
      reject(new Error(`Command "${tool} ${finalArgs.join(' ')}" failed with ${reason} after ${secs}s (cwd: ${cwd})`));
    });
  });
}

/** Run a tool and fail the process if it exits non-zero. */
export async function runOrThrow(tool, args = [], opts = {}) {
  return run(tool, args, opts);
}

/**
 * Run one of our own `scripts/**` entry points as a child node process.
 *
 * Unlike `run()`, this **is** spawned even in dry-run mode (with `--dry-run`
 * appended) so an orchestrator's plan expands recursively and shows the full
 * detail of every phase. The child honours DRY_RUN too, so nothing mutates —
 * this is safe, and it is the only deliberate exception to the "spawn nothing"
 * rule.
 */
export function runPhaseScript(scriptRelPath, extraArgs = []) {
  const scriptPath = fromRoot(scriptRelPath);
  if (!fs.existsSync(scriptPath)) {
    return Promise.reject(new Error(`Phase script not found: ${scriptRelPath}`));
  }

  const args = [scriptPath, ...extraArgs];
  if (DRY_RUN && !args.includes('--dry-run')) args.push('--dry-run');

  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      shell: false,
      env: { ...process.env },
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (code === 0) {
        resolve(0);
      } else {
        reject(new Error(`Phase "${scriptRelPath}" failed with exit code ${code} after ${secs}s`));
      }
    });
  });
}

/** Run a tool capturing stdout. Returns trimmed stdout; throws on failure. */
export function capture(tool, args = [], opts = {}) {
  const { command, finalArgs } = resolveInvocation(tool, args);
  if (DRY_RUN) {
    log.info('dry-run', `would run: ${command} ${finalArgs.join(' ')}`);
    return '';
  }
  return execFileSync(command, finalArgs, {
    cwd: opts.cwd || ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...(opts.env || {}) },
  }).trim();
}

/**
 * Run a tool in the background, returning the handle immediately.
 * Used by `dev/*` for long-running watch processes.
 */
export function spawnBackground(tool, args = [], opts = {}) {
  const { command, finalArgs } = resolveInvocation(tool, args);
  if (DRY_RUN) {
    log.info('dry-run', `would background: ${command} ${finalArgs.join(' ')}`);
    const fake = new EventEmitter();
    fake.pid = undefined;
    fake.kill = () => false;
    fake.stdin = null;
    fake.stdout = new EventEmitter();
    fake.stderr = new EventEmitter();
    process.nextTick(() => {
      fake.emit('exit', 0, null);
      fake.emit('close', 0, null);
    });
    return fake;
  }
  return spawn(command, finalArgs, {
    cwd: opts.cwd || ROOT_DIR,
    stdio: opts.stdio || 'inherit',
    shell: false,
    env: { ...process.env, ...(opts.env || {}) },
  });
}

/** Kill a process and its whole tree (needed on Windows for node children). */
export function killTree(child) {
  if (!child || !child.pid || child.killed) return;
  try {
    if (IS_WIN) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    /* already gone */
  }
}

// ---------------------------------------------------------------------------
// Timing + filesystem
// ---------------------------------------------------------------------------

/**
 * Time a phase. `label` is logged on completion, including on failure, so slow
 * or broken phases are always identifiable.
 */
export async function timed(scope, label, fn) {
  const started = Date.now();
  log.info(scope, `${label}…`);
  try {
    const result = await fn();
    log.ok(scope, `${label} — ${formatDuration(Date.now() - started)}`);
    return result;
  } catch (err) {
    log.error(scope, `${label} FAILED after ${formatDuration(Date.now() - started)}`);
    throw err;
  }
}

export function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m${String(secs).padStart(2, '0')}s`;
}

/** Resolve a path relative to the repo root. */
export function fromRoot(...segments) {
  return path.join(ROOT_DIR, ...segments);
}

/** True when the path exists. */
export function exists(relOrAbs) {
  return fs.existsSync(path.isAbsolute(relOrAbs) ? relOrAbs : fromRoot(relOrAbs));
}

/**
 * Remove a directory or file relative to the repo root.
 * Honours dry-run. Returns true when something was actually removed.
 */
export function removePath(relPath) {
  const full = fromRoot(relPath);
  if (!fs.existsSync(full)) return false;
  if (DRY_RUN) {
    log.info('clean', `would remove ${relPath}`);
    return false;
  }
  fs.rmSync(full, { recursive: true, force: true });
  return true;
}

/**
 * Standard top-level error handler: report the failure legibly and exit 1.
 * Every entry point should end with `main().catch(fail('scope'))`.
 */
export function fail(scope) {
  return (err) => {
    log.error(scope, err instanceof Error ? err.message : String(err));
    if (process.env.HELIX_DEBUG && err instanceof Error && err.stack) {
      console.error(err.stack);
    }
    process.exit(1);
  };
}

/** Print a dry-run banner once if dry-run is active. */
export function announceMode(scope) {
  if (DRY_RUN) log.warn(scope, 'DRY RUN — no commands will be executed and no files changed');
}
