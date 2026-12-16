#!/usr/bin/env node
/**
 * Development Electron main process.
 *
 * Compiles `src/main`, `src/preload` and `src/shared` in watch mode, then
 * launches the app against the Vite dev server. In `--prod` mode it runs the
 * already-built output instead and does no compiling.
 *
 * Usage:
 *   node scripts/dev/electron.mjs [--prod] [--url=http://localhost:5174] [--restart]
 *
 * Flags:
 *   --prod        run the built app (no watch, no dev server)
 *   --url=<u>     renderer dev-server URL (default: http://localhost:5174)
 *   --restart     relaunch Electron whenever main-process code changes
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stampWindowsExe, readExeProductName } from '../_iconStamp.mjs';
import {
  run,
  spawnBackground,
  killTree,
  log,
  fail,
  announceMode,
  parseFlag,
  exists,
  ROOT_DIR,
} from '../_common.mjs';

const SCOPE = 'dev:electron';

const ELECTRON_ENTRY = path.join(ROOT_DIR, 'dist-electron', 'main', 'index.js');

/**
 * Dev taskbar/Explorer icon: Windows shows the HOST EXE's icon resource
 * for the running process, so the stock node_modules electron.exe
 * (atom icon) wins over any window icon unless the binary itself is
 * stamped. Stamp this repo's disposable Electron binary once (same
 * resedit stamp the packager applies to the payload exe); a fresh
 * `npm install` simply re-stamps on next dev launch. Best-effort: if
 * an instance is already running the file is locked — warn and move on.
 */
function ensureDevElectronIcon() {
  if (process.platform !== 'win32') return;
  const exePath = path.join(ROOT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
  const iconPath = path.join(ROOT_DIR, 'build', 'icons', 'windows', 'icon.ico');
  if (!exists(exePath) || !exists(iconPath)) return;
  if (readExeProductName(exePath) === 'LZ Launcher') return;
  try {
    const version = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || '0.0.0';
    stampWindowsExe(exePath, {
      iconPath,
      version,
      productName: 'LZ Launcher',
      companyName: 'HELIX Origin',
      exeName: 'electron.exe',
    });
    log.step(SCOPE, 'stamped dev electron.exe with LZ Launcher icon + version info');
  } catch (err) {
    log.warn(SCOPE, `could not stamp dev electron.exe (${err instanceof Error ? err.message : String(err)}) — taskbar will show the Electron icon`);
  }
}

function launchElectron(env) {
  log.step(SCOPE, `launching ${path.relative(ROOT_DIR, ELECTRON_ENTRY)}`);
  return spawnBackground('electron', [ELECTRON_ENTRY], { env });
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Dev electron');

  const prod = parseFlag('prod') === true;
  const devUrl = String(parseFlag('url', 'http://localhost:5174'));
  const restartOnChange = parseFlag('restart') === true;

  ensureDevElectronIcon();

  if (prod) {
    log.step(SCOPE, 'production mode — running built output');
    if (!exists(ELECTRON_ENTRY)) {
      throw new Error(
        `Built entry not found: ${path.relative(ROOT_DIR, ELECTRON_ENTRY)}\n` +
          `Run scripts/build/all.mjs first, or drop --prod for the dev loop.`
      );
    }
    await run('electron', [ELECTRON_ENTRY]);
    return;
  }

  if (!exists('tsconfig.electron.json')) {
    throw new Error('tsconfig.electron.json not found — cannot start the main-process dev loop');
  }

  log.step(SCOPE, `renderer: ${devUrl}`);
  log.step(SCOPE, 'compiling main/preload/shared in watch mode');

  // tsc --watch never exits on its own, so it runs in the background and we
  // watch its output for the first successful compile before launching.
  const compiler = spawnBackground('tsc', ['-p', 'tsconfig.electron.json', '--watch', '--preserveWatchOutput']);

  let electron = null;
  let launched = false;
  let launchedMtime = 0;
  // Set when a code change asked for a restart. The relaunch happens in
  // the exit handler, NEVER directly after killTree(): the killed
  // instance can still hold the shared userData cache handles while
  // tearing down, and a fresh instance starting inside that window
  // hits Chromium disk-cache "Unable to move the cache: Access is
  // denied (0x5)" / GPU-cache failures — upstream electron#33801
  // (two processes on one user-data directory is unsupported).
  // Awaiting exit removes the overlap on every platform (taskkill
  // returning does not mean file handles are released yet, and the
  // Unix SIGTERM path is async outright).
  let restartPending = false;
  // After the old process exits, poll until no Electron process for
  // THIS app remains: the direct child (electron shim) can exit while
  // the real Electron/GPU processes are still tearing down and holding
  // userData cache handles — a fixed settle delay proved too short
  // under load and still produced access-denied cache errors.
  let waitingForTeardown = false;
  // Anti-loop guards: require the entry mtime to be stable across two
  // polls before acting (multi-file tsc emits flap mtimes), and cap
  // restarts per minute — a watcher must never restart-loop forever.
  let lastSeenMtime = 0;
  let stableMtime = 0;
  const restartTimestamps = [];

  const appElectronStillRunning = () => {
    if (process.platform !== 'win32') return false;
    try {
      const out = execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -like '*lz-launcher*node_modules*electron*' -and $_.CommandLine -like '*dist-electron*' }).Count`,
        ],
        { encoding: 'utf8', timeout: 5000 }
      );
      return Number(String(out).trim()) > 0;
    } catch {
      return false;
    }
  };

  const tryLaunch = () => {
    if (!exists(ELECTRON_ENTRY)) return;
    if (waitingForTeardown) return;
    // Relaunch only when the compiled entry actually changed. Polling every
    // 500ms with an unconditional kill+relaunch (the previous behaviour)
    // restarted Electron forever and it never survived startup.
    const mtime = fs.statSync(ELECTRON_ENTRY).mtimeMs;
    if (mtime !== lastSeenMtime) {
      lastSeenMtime = mtime;
      return; // wait one poll to confirm the emit has settled
    }
    stableMtime = mtime;
    if (launched && (!restartOnChange || stableMtime === launchedMtime)) return;

    if (electron && restartOnChange) {
      const now = Date.now();
      restartTimestamps.push(now);
      while (restartTimestamps.length > 0 && restartTimestamps[0] < now - 60_000) restartTimestamps.shift();
      if (restartTimestamps.length > 5) {
        log.error(
          SCOPE,
          'restart loop detected (>5 restarts in 60s) — auto-restart disabled. Fix the error above, then restart the dev loop.'
        );
        clearInterval(poll);
        return;
      }
      log.step(SCOPE, 'code changed — restarting Electron');
      restartPending = true;
      killTree(electron);
      return;
    }
    if (electron) return; // dying, restart pending — exit handler relaunches
    launchedMtime = mtime;
    electron = launchElectron({
      ...process.env,
      ELECTRON_RENDERER_URL: devUrl,
      NODE_ENV: 'development',
    });
    launched = true;
    // Attach per spawn: registering once at setup (when electron is still
    // null) silently no-ops, and a crashing Electron then respawns every
    // poll tick with no trace of why.
    electron.on('exit', (code) => {
      electron = null;
      if (code) {
        log.warn(SCOPE, `electron exited with code ${code}`);
        if (restartOnChange && !restartPending) {
          log.warn(SCOPE, 'not relaunching (same binary) — see output above / Logs/main.log, then save a main-process file to relaunch');
        }
      }
      if (restartOnChange && restartPending) {
        restartPending = false;
        waitingForTeardown = true;
        void (async () => {
          const deadline = Date.now() + 10_000;
          while (appElectronStillRunning() && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
          waitingForTeardown = false;
          tryLaunch();
        })();
        return;
      }
      if (!restartOnChange) {
        clearInterval(poll);
        killTree(compiler);
        process.exit(code ?? 0);
      }
    });
  };

  // Poll for the compiled entry rather than parsing tsc output, which changes
  // with TypeScript versions.
  const poll = setInterval(tryLaunch, 500);

  const shutdown = () => {
    clearInterval(poll);
    killTree(electron);
    killTree(compiler);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  compiler.on('exit', (code) => {
    clearInterval(poll);
    killTree(electron);
    if (code !== 0) log.error(SCOPE, `tsc exited with code ${code}`);
    process.exit(code ?? 0);
  });

  log.step(SCOPE, 'Ctrl+C to stop');
}

main().catch(fail(SCOPE));
