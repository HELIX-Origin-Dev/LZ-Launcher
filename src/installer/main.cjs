// LZ Launcher installer — main process.
//
// Custom XP-fluid wizard UI (renderer) over the embedded NSIS engine
// (resources/engine/, Electron-conventional artifact name). This
// process owns: existing-install detection, theme, engine spawn with
// log tailing, uninstall launching, and silent-mode passthrough.
// All install/uninstall file work is the engine's; user-data deletion
// for the remove-all toggle is done here after the uninstaller exits.
const { app, BrowserWindow, dialog, ipcMain, nativeTheme } = require('electron');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const UNINSTALL_ROOTS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

// ── Existing-install detection (registry scan) ────────────────────────
function parseRegQueryS(stdout) {
  const blocks = [];
  let current = null;
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('HKEY_')) {
      current = { key: line, values: {} };
      blocks.push(current);
      continue;
    }
    if (current && line.includes('REG_SZ')) {
      const idx = line.indexOf('REG_SZ');
      current.values[line.slice(0, idx).trim()] = line.slice(idx + 6).trim();
    }
  }
  return blocks;
}

async function detectExistingInstall() {
  const outputs = await Promise.all(
    UNINSTALL_ROOTS.map(
      (root) =>
        new Promise((resolve) => {
          execFile(
            'reg.exe',
            ['query', root, '/s'],
            { windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
            (err, out) => resolve(err ? '' : out),
          );
        }),
    ),
  );
  for (const stdout of outputs) {
    if (!stdout) continue;
    for (const block of parseRegQueryS(stdout)) {
      if (!(block.values.DisplayName || '').startsWith('LZ Launcher')) continue;
      const uninstallString = block.values.UninstallString || '';
      if (uninstallString.toLowerCase().includes('unins000')) continue;
      return {
        version: block.values.DisplayVersion || null,
        installLocation: block.values.InstallLocation || null,
        uninstallString,
        keyName: block.key.split('\\').pop(),
      };
    }
  }
  // Residue fallback: a previous install whose registry entry is gone
  // (e.g. uninstall residue) still counts as detected when the app exe
  // sits in the default location — update/repair/uninstall stay offered.
  const defaultDir = path.join(process.env.LOCALAPPDATA || os.homedir(), 'Programs', 'LZ Launcher');
  if (fs.existsSync(path.join(defaultDir, 'LZ Launcher.exe'))) {
    return {
      version: null,
      installLocation: defaultDir,
      uninstallString: path.join(defaultDir, 'Uninstall LZ Launcher.exe'),
      keyName: null,
    };
  }
  return null;
}

// ── Engine resolution ─────────────────────────────────────────────────
function findEngineSetup() {
  const name = `LZ Launcher Setup ${app.getVersion()}.exe`;
  const envPath = process.env.HELIX_SETUP_ENGINE_PATH;
  const expectedStamp = (process.env.HELIX_SETUP_ENGINE_STAMP || '').trim();
  if (envPath && fs.existsSync(envPath)) {
    if (!expectedStamp) return envPath;
    try {
      if (fs.readFileSync(`${envPath}.ready`, 'utf8').trim() === expectedStamp) return envPath;
    } catch {
      /* treat missing/stale marker as not yet extracted */
    }
  }
  const packaged = path.join(process.resourcesPath || '', 'engine', name);
  if (fs.existsSync(packaged)) return packaged;
  // Dev fallback: engine built into the repo staging folder.
  const devDir = path.join(__dirname, '..', '..', 'build', 'installer', 'staging');
  try {
    const hit = fs
      .readdirSync(devDir)
      .filter((f) => /^LZ Launcher Setup .*\.exe$/.test(f))
      .sort()
      .reverse()[0];
    if (hit) return path.join(devDir, hit);
  } catch {
    /* not packaged, not built — caller reports clearly */
  }
  return null;
}

let engineExtractPromise = null;
let engineExtractProc = null;
let engineStatus = { state: 'ready', percent: 100, message: '' };

function updateEngineStatus(next) {
  engineStatus = next;
  win?.webContents.send('engine-status', next);
}

function getInitialEngineStatus() {
  const envPath = process.env.HELIX_SETUP_ENGINE_PATH;
  const launcherExe = process.env.HELIX_SETUP_LAUNCHER_EXE;
  const expectedStamp = (process.env.HELIX_SETUP_ENGINE_STAMP || '').trim();
  if (!envPath || !launcherExe || !fs.existsSync(launcherExe)) {
    return findEngineSetup()
      ? { state: 'ready', percent: 100, message: '' }
      : { state: 'error', percent: 0, message: 'Embedded installer engine not found.' };
  }
  if (isEngineExtracted(envPath, expectedStamp)) {
    return { state: 'ready', percent: 100, message: '' };
  }
  return { state: 'preparing', percent: 0, message: 'Preparing installation files…' };
}

function isEngineExtracted(targetPath, expectedStamp) {
  if (!targetPath || !fs.existsSync(targetPath)) return false;
  if (!expectedStamp) return true;
  try {
    return fs.readFileSync(`${targetPath}.ready`, 'utf8').trim() === expectedStamp;
  } catch {
    return false;
  }
}

function cleanupEnginePart(targetPath) {
  if (!targetPath) return;
  try {
    fs.rmSync(`${targetPath}.part`, { force: true });
  } catch {
    /* best effort */
  }
}

function ensureEngineReady() {
  const envPath = process.env.HELIX_SETUP_ENGINE_PATH;
  const launcherExe = process.env.HELIX_SETUP_LAUNCHER_EXE;
  const expectedStamp = (process.env.HELIX_SETUP_ENGINE_STAMP || '').trim();
  if (!envPath || !launcherExe || !fs.existsSync(launcherExe)) {
    const resolved = findEngineSetup();
    updateEngineStatus(
      resolved
        ? { state: 'ready', percent: 100, message: '' }
        : { state: 'error', percent: 0, message: 'Embedded installer engine not found.' },
    );
    return Promise.resolve(resolved);
  }
  if (isEngineExtracted(envPath, expectedStamp)) {
    updateEngineStatus({ state: 'ready', percent: 100, message: '' });
    return Promise.resolve(envPath);
  }
  if (engineExtractPromise) return engineExtractPromise;
  updateEngineStatus({ state: 'preparing', percent: 0, message: 'Preparing installation files…' });
  engineExtractPromise = new Promise((resolve, reject) => {
    const proc = spawn(launcherExe, ['--extract-engine', envPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    engineExtractProc = proc;
    let stdoutBuf = '';
    let stderr = '';
    proc.stdout?.on('data', (d) => {
      stdoutBuf += d.toString();
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const line of lines) {
        const m = line.trim().match(/^PROGRESS\s+(\d+)$/);
        if (m) {
          const pct = Math.max(0, Math.min(99, Number(m[1])));
          if (engineStatus.state === 'preparing' && pct !== engineStatus.percent) {
            updateEngineStatus({
              state: 'preparing',
              percent: pct,
              message: 'Preparing installation files…',
            });
          }
        }
      }
    });
    proc.stderr?.on('data', (d) => (stderr += d.toString()));
    proc.on('error', (err) => {
      if (engineExtractProc === proc) engineExtractProc = null;
      engineExtractPromise = null;
      cleanupEnginePart(envPath);
      updateEngineStatus({
        state: 'error',
        percent: 0,
        message: String(err?.message || err || 'Failed to prepare installer engine.'),
      });
      reject(err);
    });
    proc.on('close', (code) => {
      if (engineExtractProc === proc) engineExtractProc = null;
      if (code === 0 && isEngineExtracted(envPath, expectedStamp)) {
        updateEngineStatus({ state: 'ready', percent: 100, message: '' });
        resolve(envPath);
      } else {
        engineExtractPromise = null;
        cleanupEnginePart(envPath);
        const msg = stderr.trim() || `Installer engine extraction exited with code ${code}`;
        updateEngineStatus({ state: 'error', percent: 0, message: msg });
        reject(new Error(msg));
      }
    });
  });
  return engineExtractPromise;
}

// ── Arguments / silent mode ───────────────────────────────────────────
function parseArgs(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  const lower = args.map((a) => a.toLowerCase());
  const silent = lower.some(
    (a) => a === '/s' || a === '/silent' || a === '/verysilent' || a === '/suppressmsgboxes',
  );
  let dir = null;
  let log = null;
  for (const a of args) {
    if (a.toLowerCase().startsWith('/dir=')) dir = a.slice(5).replace(/^"|"$/g, '');
    if (a.toLowerCase().startsWith('/installdir=')) dir = a.slice(12).replace(/^"|"$/g, '');
    if (a.toLowerCase().startsWith('/log=')) log = a.slice(5).replace(/^"|"$/g, '');
  }
  return { raw: args, silent, dir, log };
}

// Map commonly used foreign silent flags onto the NSIS engine params.
// NOTE: /INSTALLDIR= and /LOG= deliberately do NOT travel on the engine
// command line — paths routinely contain spaces, which NSIS GetOptions
// cannot parse from a quoted token (the value is silently dropped and
// the default dir wins). They travel via HELIX_INSTALLDIR /
// HELIX_INSTALL_LOG environment variables instead (see engine.nsi).
function translateSilentArgs(args) {
  const out = ['/S'];
  for (const a of args) {
    const lower = a.toLowerCase();
    if (lower === '/tasks=desktopicon') out.push('/DESKTOP=1');
    else if (lower === '/tasks=' || lower === '/tasks=""') out.push('/DESKTOP=0');
    else if (lower.startsWith('/uninstallkey=')) out.push(a);
  }
  return out;
}

async function runSilentPassthrough(args) {
  let engine = null;
  try {
    engine = await ensureEngineReady();
  } catch (err) {
    console.error(`[installer] engine extraction failed: ${String(err?.message || err)}`);
    app.exit(1);
    return;
  }
  if (!engine) app.exit(1);
  else {
    // NOTE: disableHardwareAcceleration() must run before app-ready —
    // handled at module scope below when silent args are present.
    const { dir, log } = parseArgs(process.argv);
    const env = { ...process.env };
    if (dir) env.HELIX_INSTALLDIR = dir;
    if (log) env.HELIX_INSTALL_LOG = log;
    const code = await new Promise((resolve) => {
      const proc = spawn(engine, translateSilentArgs(args), { stdio: 'inherit', windowsHide: true, env });
      proc.on('close', (c) => resolve(typeof c === 'number' ? c : 1));
      proc.on('error', () => resolve(1));
    });
    app.exit(code);
  }
}

// ── Helpers ───────────────────────────────────────────────────────────
function readLicenseText() {
  const candidates = [
    path.join(__dirname, 'LICENSE.txt'),
    path.join(__dirname, '..', '..', 'LICENSE'),
  ];
  for (const p of candidates) {
    try {
      return fs.readFileSync(p, 'utf8');
    } catch {
      /* try the next candidate */
    }
  }
  return 'License text not found.';
}

function freeSpaceFor(dir) {
  try {
    let p = dir;
    while (!fs.existsSync(p)) {
      const parent = path.dirname(p);
      if (parent === p) break;
      p = parent;
    }
    const st = fs.statfsSync(p);
    return Number(st.bfree) * Number(st.bsize);
  } catch {
    return null;
  }
}

function deleteUserData() {
  const roots = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'HELIX Origin', 'LZ Launcher'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'HELIX Origin', 'LZ Launcher'),
  ].filter(Boolean);
  for (const dir of roots) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort — uninstall itself already succeeded */
    }
  }
}

function parseUninstallExe(uninstallString, installLocation) {
  if (uninstallString) {
    const quoted = uninstallString.match(/^"([^"]+\.exe)"/i);
    if (quoted) return quoted[1];
    const end = uninstallString.toLowerCase().indexOf('.exe');
    if (end > 0) return uninstallString.slice(0, end + 4).replace(/^"|"$/g, '');
  }
  return installLocation ? path.join(installLocation, 'Uninstall LZ Launcher.exe') : null;
}

// ── Engine driving ────────────────────────────────────────────────────
let win = null;
let installProc = null;
let installCancelled = false;
let logTimer = null;
let logPath = null;
let detectedCache = null;

function tailLog() {
  try {
    const lines = fs
      .readFileSync(logPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.replace(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?\s+/, '').trim())
      .filter(Boolean);
    return lines.slice(-3).join('  ·  ') || 'Installing…';
  } catch {
    return 'Installing…';
  }
}

async function startInstall({ dir, desktopIcon }) {
  installCancelled = false;
  let engine = findEngineSetup();
  if (!engine) {
    win?.webContents.send('install-progress', { status: 'Preparing installer engine…' });
    try {
      engine = await ensureEngineReady();
    } catch (err) {
      if (!installCancelled) {
        win?.webContents.send('install-done', {
          code: -1,
          error: String(err?.message || err || 'Failed to prepare installer engine.'),
        });
      }
      return;
    }
  }
  if (installCancelled) return;
  if (!engine) {
    win?.webContents.send('install-done', { code: -1, error: 'Embedded installer engine not found.' });
    return;
  }
  logPath = path.join(os.tmpdir(), `lz-launcher-setup-${Date.now()}.log`);
  // Dir/log travel via env (space-proof) — see translateSilentArgs note.
  const args = [
    '/S',
    `/DESKTOP=${desktopIcon ? 1 : 0}`,
    ...(detectedCache?.keyName ? [`/UNINSTALLKEY=${detectedCache.keyName}`] : []),
  ];
  installProc = spawn(engine, args, {
    windowsHide: true,
    env: { ...process.env, HELIX_INSTALLDIR: dir, HELIX_INSTALL_LOG: logPath },
  });
  logTimer = setInterval(() => {
    win?.webContents.send('install-progress', { status: tailLog() });
  }, 300);
  let stderr = '';
  installProc.stderr?.on('data', (d) => (stderr += d.toString()));
  installProc.on('error', (err) => {
    clearInterval(logTimer);
    win?.webContents.send('install-done', {
      code: -1,
      error: String(err?.message || err),
      logPath,
    });
  });
  installProc.on('close', (code) => {
    clearInterval(logTimer);
    installProc = null;
    win?.webContents.send('install-done', { code, logPath, stderr: stderr.slice(-2000) });
  });
}

function cancelInstall() {
  installCancelled = true;
  if (engineExtractProc && !installProc) {
    try {
      engineExtractProc.kill();
    } catch {
      /* best effort */
    }
    engineExtractProc = null;
    engineExtractPromise = null;
    cleanupEnginePart(process.env.HELIX_SETUP_ENGINE_PATH);
    win?.webContents.send('install-done', { code: -2, cancelled: true, logPath });
    return;
  }
  if (!installProc) return;
  clearInterval(logTimer);
  execFile('taskkill.exe', ['/PID', String(installProc.pid), '/T', '/F'], { windowsHide: true }, () => {
    installProc = null;
    win?.webContents.send('install-done', { code: -2, cancelled: true, logPath });
  });
}

function startUninstall({ removeAll }) {
  const target = parseUninstallExe(detectedCache?.uninstallString, detectedCache?.installLocation);
  if (!target || !fs.existsSync(target)) {
    win?.webContents.send('uninstall-done', { code: -1, error: 'Uninstaller not found.' });
    return;
  }
  const proc = spawn(target, ['/S'], { windowsHide: true });
  proc.on('error', (err) => {
    win?.webContents.send('uninstall-done', { code: -1, error: String(err?.message || err) });
  });
  proc.on('close', (code) => {
    if (code === 0 && removeAll) deleteUserData();
    win?.webContents.send('uninstall-done', { code });
  });
}

// ── Window + IPC ──────────────────────────────────────────────────────
function createWindow() {
  win = new BrowserWindow({
    width: 920,
    height: 620,
    minWidth: 760,
    minHeight: 520,
    show: false,
    autoHideMenuBar: true,
    // Frameless: the renderer draws custom caption controls (min/max/
    // close, padded off the right edge) in the top bar.
    frame: false,
    title: 'LZ Launcher Setup',
    icon: path.join(__dirname, 'renderer', 'assets', 'logo-dark.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#090b12' : '#eef1f7',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const sess = win.webContents.session;
  sess.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  sess.setPermissionCheckHandler(() => false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error(`[installer] did-fail-load ${code} ${desc}`);
    win.show();
  });
  win.once('ready-to-show', () => {
    win.show();
    // Unpack the embedded NSIS engine in the background once the UI window
    // is visible so clicking Install proceeds immediately while never
    // blocking startup UI display. Failures here are surfaced if Install runs.
    ensureEngineReady().catch(() => {});
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Permission handlers are per-session (app.setPermissionRequestHandler
// was removed in Electron 45) — set in createWindow below.

ipcMain.handle('get-state', async () => {
  detectedCache = await detectExistingInstall();
  const { dir } = parseArgs(process.argv);
  return {
    version: app.getVersion(),
    detected: detectedCache,
    licenseText: readLicenseText(),
    defaultDir:
      dir ||
      detectedCache?.installLocation ||
      path.join(process.env.LOCALAPPDATA || os.homedir(), 'Programs', 'LZ Launcher'),
    dark: nativeTheme.shouldUseDarkColors,
    engineStatus: engineExtractPromise ? engineStatus : getInitialEngineStatus(),
  };
});

ipcMain.handle('get-engine-status', () =>
  engineExtractPromise ? engineStatus : getInitialEngineStatus(),
);
ipcMain.on('retry-engine-prep', () => {
  ensureEngineReady().catch(() => {});
});

ipcMain.handle('browse-dir', async (_e, current) => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Select Destination Location',
    defaultPath: current || undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('free-space', (_e, dir) => freeSpaceFor(dir));
ipcMain.on('start-install', (_e, opts) => {
  void startInstall(opts);
});
ipcMain.on('cancel-install', () => cancelInstall());
ipcMain.on('start-uninstall', (_e, opts) => startUninstall(opts));
ipcMain.on('launch-app', (_e, dir) => {
  spawn(path.join(dir, 'LZ Launcher.exe'), [], { detached: true, stdio: 'ignore' }).unref();
});
ipcMain.on('finish', (_e, code) => app.exit(typeof code === 'number' ? code : 0));
ipcMain.on('window-minimize', () => win?.minimize());
ipcMain.on('window-maximize', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('window-close', () => win?.close());
nativeTheme.on('updated', () => {
  win?.webContents.send('theme', { dark: nativeTheme.shouldUseDarkColors });
});

// Silent passthrough must skip hardware acceleration, and that API is
// only legal before app-ready — decide from argv at module scope.
if (parseArgs(process.argv).silent) {
  app.disableHardwareAcceleration();
}

// Dev/tour only: expose CDP when explicitly requested via env (never by default).
if (process.env.LZ_INSTALLER_CDP_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.LZ_INSTALLER_CDP_PORT);
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
}

app.whenReady().then(async () => {
  const { silent, raw } = parseArgs(process.argv);
  if (silent) {
    await runSilentPassthrough(raw);
    return;
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (installProc || engineExtractProc) cancelInstall();
  app.quit();
});
