#!/usr/bin/env node
/**
 * Package the LZ Launcher installer (custom XP-fluid wizard UI over the
 * embedded NSIS engine). The installer source lives in src/installer/ and
 * is packaged by this step of the app's own build — it is not a
 * separate app; it reuses the app's Electron dist.
 *
 * Layout produced (mirrors scripts/build/package.mjs — Electron dist copy,
 * no electron-builder):
 *   build/installer/staging/LZ Launcher Setup <v>.exe          (NSIS engine, staging)
 *   build/installer/staging/app.asar                         (installer UI, separate resource)
 *   build/installer/payload/LZ Launcher Setup.exe              (Electron runtime dir -> embedded.zip)
 *   build/installer/assets/sidebar-{dark,light}.jpg          (generated art)
 *   build/installer/release/LZ-Launcher-setup.exe              (FINAL, portable)
 *
 * The deliverable is the single-file exe: a small C# launcher stub
 * (src/installer/launcher/Launcher.cs, compiled with the Windows
 * csc) embedding three resources: the Electron runtime zip (cached by
 * Electron runtime stamp across app updates), app.asar (installer UI,
 * ~KB, refreshed in place), and engine.exe (the signed NSIS installer,
 * extracted in the background/on-demand by the Setup shell so startup UI
 * never blocks on extracting the app payload). Forwards all arguments
 * + exit code.
 *
 * Prerequisites: the packaged app payload (scripts/build/package.mjs),
 * makensis (NSIS 3.x — $MAKENSIS env, PATH, or Program Files),
 * and an installed electron devDependency. With --sign, the engine is
 * signed before embedding and the single-file exe after compiling
 * (org cert via osslsigncode, password via -readpass file only).
 *
 * Usage:
 *   node scripts/build/installer.mjs [--dry-run] [--sign]
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import * as asar from '@electron/asar';

import { DRY_RUN, ROOT_DIR, announceMode, exists, fail, fromRoot, log, parseFlag } from '../_common.mjs';

const SCOPE = 'build:installer';
// Consolidated installer folders: build/installer/assets (generated
// image assets, kept), build/installer/staging (wiped intermediates:
// engine exe, asar staging, zip, stamp), build/installer/payload
// (Electron assembly that gets zipped), build/installer/release/
// (final single-file LZ-Launcher-setup.exe). The app payload itself
// lives at build/app/payload (package.mjs output).
const WORK_DIR = fromRoot('build', 'installer', 'staging');
const OUT_DIR = fromRoot('build', 'installer', 'payload');
const STAGING = fromRoot('build', 'installer', 'staging', 'app');

function readVersion() {
  // VERSION is the release source of truth (mirrors package.json);
  // every installer version (engine define, staging package.json,
  // launcher assembly version, stamp) derives from it.
  const versionFile = fromRoot('VERSION');
  if (exists(versionFile)) {
    const v = fs.readFileSync(versionFile, 'utf8').trim();
    if (/^\d+\.\d+\.\d+/.test(v)) return v;
  }
  const pkg = JSON.parse(fs.readFileSync(fromRoot('package.json'), 'utf8'));
  return pkg.version;
}

function readPublisher() {
  const pkg = JSON.parse(fs.readFileSync(fromRoot('package.json'), 'utf8'));
  const raw = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return clean || 'HELIX Origin';
}

function fourPartVersion(version) {
  const parts = version.split('-')[0].split('.').map((p) => parseInt(p, 10) || 0);
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join('.');
}

function copyTree(src, dest, label) {
  log.step(SCOPE, `${label} -> ${path.relative(ROOT_DIR, dest)}`);
  if (DRY_RUN) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}

function copyFile(src, dest, label) {
  log.step(SCOPE, `${label} -> ${path.relative(ROOT_DIR, dest)}`);
  if (DRY_RUN) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/** First PATH hit for a tool name (`where` on Windows, `which` elsewhere). */
function findOnPath(tool) {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [tool], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? null;
  } catch {
    return null;
  }
}

function findMakensis() {
  if (process.env.MAKENSIS) return process.env.MAKENSIS;
  const onPath = findOnPath(process.platform === 'win32' ? 'makensis.exe' : 'makensis');
  if (onPath) return onPath;
  const candidates = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter(Boolean)
    .map((dir) => path.join(dir, 'NSIS', 'makensis.exe'));
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

// NSIS plugins (ELECTRON-STANDARDS.md §15): binaries live in the
// machine tool dir, never in the repo. Resolution is env-only, per
// the no-machine-paths rule (LOCKEDLIST_PLUGIN_DIR /
// WINSHELL_PLUGIN_DIR = the plugin's x86-unicode dir, or
// NSIS_PLUGIN_DIR = the tool-dir root; set NSIS_PLUGIN_DIR in the
// machine/user environment on dev hosts). Absent everywhere (CI
// runners stage nothing) the engine compiles without the plugin
// calls — graceful by design; an explicitly-set env var pointing at
// a missing DLL is a hard error.
function resolvePluginDir(envName, pluginName) {
  const candidates = [
    process.env[envName],
    process.env.NSIS_PLUGIN_DIR && path.join(process.env.NSIS_PLUGIN_DIR, pluginName, 'x86-unicode'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, `${pluginName}.dll`))) return path.resolve(dir);
  }
  if (process.env[envName] || process.env.NSIS_PLUGIN_DIR) {
    throw new Error(
      `${envName}/NSIS_PLUGIN_DIR is set but ${pluginName}.dll was not found under: ${candidates.join(', ')}`,
    );
  }
  return null;
}

// The WinShell shortcut stamp must equal the AUMID the app claims at
// runtime (app.setAppUserModelId in src/main). Extract it from source
// so the two can never drift; no explicit runtime ID -> no stamp.
function findRuntimeAppUserModelId() {
  const mainDir = fromRoot('src', 'main');
  const found = new Set();
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.ts')) {
        const m = fs
          .readFileSync(p, 'utf8')
          .match(/setAppUserModelId\(\s*['"`]([^'"`]+)['"`]\s*\)/g);
        for (const hit of m ?? []) found.add(hit.match(/['"`]([^'"`]+)['"`]/)[1]);
      }
    }
  };
  walk(mainDir);
  if (found.size > 1) {
    throw new Error(`conflicting setAppUserModelId values in src/main: ${[...found].join(', ')}`);
  }
  return found.size === 1 ? [...found][0] : null;
}

function newestMtimeAmong(roots) {
  let newest = 0;
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const entry of fs.readdirSync(p)) walk(path.join(p, entry));
    } else {
      newest = Math.max(newest, st.mtimeMs);
    }
  };
  for (const root of roots) {
    if (exists(root)) walk(root);
  }
  return newest;
}

// Signing material is repo-scoped: a per-repo gitignored copy of the
// org signing folder lives at <repo>/signing/. Repo scripts must never
// reference the org root (it is local-only and may move).
const CERT_PATH = process.env.HELIX_CODESIGN_PFX
  ? path.resolve(process.env.HELIX_CODESIGN_PFX)
  : path.join(ROOT_DIR, 'signing', 'certs', 'helix-origin-codesign.pfx');

function readRepoEnvValue(name) {
  for (const envPath of [
    path.join(ROOT_DIR, 'signing', '.env.secrets'),
    path.join(ROOT_DIR, '.env.secrets'),
    path.join(ROOT_DIR, '.env'),
  ]) {
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(new RegExp(`^${name}=(.*)$`));
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

function resolveSignPassword() {
  if (process.env.HELIX_CODESIGN_PASSWORD) return process.env.HELIX_CODESIGN_PASSWORD;
  for (const key of ['WINDOWS_CERTIFICATE_PASSWORD', 'WINDOWS_CODESIGN_PFX_PASSWORD']) {
    const v = readRepoEnvValue(key);
    if (v) return v;
  }
  try {
    const certDir = path.dirname(CERT_PATH);
    const hit = fs
      .readdirSync(certDir)
      .filter((f) => /password/i.test(f) && f.endsWith('.txt'))
      .sort()[0];
    if (hit) return fs.readFileSync(path.join(certDir, hit), 'utf8').trim();
  } catch {
    /* fall through to empty password */
  }
  return '';
}

function signFileWithOrgCert(filePath, label) {
  const tool =
    process.env.OSSLSIGNCODE || findOnPath('osslsigncode') || 'osslsigncode';
  log.step(SCOPE, `sign ${label} -> ${path.relative(ROOT_DIR, filePath)}`);
  if (DRY_RUN) return;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lz-sign-'));
  const passFile = path.join(tmpDir, 'pass.txt');
  const outPath = `${filePath}.signed`;
  try {
    fs.writeFileSync(passFile, resolveSignPassword());
    execFileSync(
      tool,
      [
        'sign',
        '-pkcs12',
        CERT_PATH,
        '-readpass',
        passFile,
        '-n',
        'LZ Launcher',
        '-i',
        'https://lz-launcher.helix-origin.club/',
        '-t',
        'http://timestamp.digicert.com',
        '-in',
        filePath,
        '-out',
        outPath,
      ],
      { stdio: 'inherit' },
    );
    fs.renameSync(outPath, filePath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  try {
    const thumb = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `(Get-AuthenticodeSignature -LiteralPath '${filePath.replace(/'/g, "''")}').SignerCertificate.Thumbprint`,
      ],
      { encoding: 'utf8' },
    ).trim();
    if (thumb) log.step(SCOPE, `signer thumbprint (${label}): ${thumb}`);
  } catch {
    /* verification is informational; signing already succeeded */
  }
}

function dirSizeKb(dir) {
  let total = 0;
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else total += fs.statSync(p).size;
    }
  };
  walk(dir);
  return Math.ceil(total / 1024);
}

function sha256Short(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex').slice(0, 12);
}

function computeElectronRuntimeStamp(distDir) {
  const versionPath = path.join(distDir, 'version');
  const ver = exists(versionPath) ? fs.readFileSync(versionPath, 'utf8').trim() : 'electron';
  const hash = crypto.createHash('sha256');
  hash.update(`${ver}:${process.arch}\n`);
  const entries = [];
  const walk = (d, relBase) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p, rel);
      else entries.push(`${rel}:${fs.statSync(p).size}`);
    }
  };
  walk(distDir, '');
  entries.sort();
  hash.update(entries.join('\n'));
  const exePath = path.join(distDir, 'electron.exe');
  if (exists(exePath)) hash.update(fs.readFileSync(exePath));
  return `${ver}-${process.arch}-${hash.digest('hex').slice(0, 12)}`;
}

async function main() {
  announceMode(SCOPE);
  const version = readVersion();
  const publisher = readPublisher();
  const wantSign = parseFlag('sign') === true;
  const winLayout = fromRoot('build', 'app', 'payload');
  // Electron-conventional artifact name, in staging only (gitignored);
  // the user-facing deliverable is the single-file shell exe.
  const engineOut = path.join(WORK_DIR, `LZ Launcher Setup ${version}.exe`);
  const electronDist = fromRoot('node_modules', 'electron', 'dist');
  const installerSrc = fromRoot('src', 'installer');
  const makensis = findMakensis();
  for (const [p, hint] of [
    [winLayout, 'run node scripts/build/package.mjs first (packaged app payload)'],
    [electronDist, 'run npm install'],
    [path.join(installerSrc, 'main.cjs'), 'installer source missing (src/installer)'],
  ]) {
    if (!exists(p)) throw new Error(`missing: ${path.relative(ROOT_DIR, p)} — ${hint}`);
  }
  if (!makensis) throw new Error('makensis.exe not found — set MAKENSIS or install NSIS 3.x');
  if (wantSign && !exists(CERT_PATH)) {
    throw new Error(`code-signing certificate not found: ${CERT_PATH}`);
  }

  // Ordering guard: the installer embeds the packaged app layout, so
  // it must never be built from a stale one. If app sources changed
  // after the layout was packaged, refuse and point at the package
  // step (the all.mjs pipeline sequences this correctly).
  const layoutAsar = path.join(winLayout, 'resources', 'app.asar');
  if (!DRY_RUN && exists(layoutAsar)) {
    const newestSource = newestMtimeAmong([
      fromRoot('src', 'main'),
      fromRoot('src', 'renderer'),
      fromRoot('src', 'shared'),
      fromRoot('package.json'),
    ]);
    if (newestSource > fs.statSync(layoutAsar).mtimeMs) {
      fail(
        SCOPE,
        'packaged app payload is stale (app sources are newer than build/app/payload/resources/app.asar) — run `node scripts/build/package.mjs` (or `npm run package`) first, then build the installer',
      );
    }
  }

  // ── Build the NSIS engine from the packaged app layout ───────────────
  log.section(SCOPE, 'Build NSIS engine');
  log.step(
    SCOPE,
    `makensis engine.nsi -> ${path.relative(ROOT_DIR, engineOut)} (version ${version})`,
  );
  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(engineOut), { recursive: true });
    const lockedListDir = resolvePluginDir('LOCKEDLIST_PLUGIN_DIR', 'LockedList');
    const winShellDir = resolvePluginDir('WINSHELL_PLUGIN_DIR', 'WinShell');
    const appAumid = findRuntimeAppUserModelId();
    log.step(
      SCOPE,
      `NSIS plugins: LockedList=${lockedListDir ?? 'absent (compiled out)'} WinShell=${winShellDir ?? 'absent (compiled out)'} APP_AUMID=${appAumid ?? '(none — shortcuts unstamped)'}`,
    );
    const makensisArgs = [
      '/INPUTCHARSET',
      'UTF8',
      `/DVERSION=${version}`,
      `/DAPP_PUBLISHER=${publisher}`,
      `/DWINLAYOUT=${winLayout}`,
      `/DOUTFILE=${engineOut}`,
      `/DSIZEKB=${dirSizeKb(winLayout)}`,
    ];
    if (lockedListDir) makensisArgs.push(`/DLOCKEDLIST_PLUGIN_DIR=${lockedListDir}`);
    if (winShellDir) makensisArgs.push(`/DWINSHELL_PLUGIN_DIR=${winShellDir}`);
    if (appAumid && winShellDir) makensisArgs.push(`/DAPP_AUMID=${appAumid}`);
    makensisArgs.push(path.join(installerSrc, 'nsis', 'engine.nsi'));
    execFileSync(makensis, makensisArgs, { stdio: 'inherit' });
  }
  if (wantSign) signFileWithOrgCert(engineOut, 'NSIS engine');

  // Sidebar/DMG art is committed under src/installer/renderer/assets/;
  // this build only consumes those files (via the renderer copy below).

  // ── Stage the installer app ──────────────────────────────────────────
  log.section(SCOPE, 'Stage installer app');
  if (!DRY_RUN) fs.rmSync(STAGING, { recursive: true, force: true });
  copyFile(path.join(installerSrc, 'main.cjs'), path.join(STAGING, 'main.cjs'), 'main.cjs');
  copyFile(path.join(installerSrc, 'preload.js'), path.join(STAGING, 'preload.js'), 'preload.js');
  copyFile(fromRoot('LICENSE'), path.join(STAGING, 'LICENSE.txt'), 'LICENSE.txt');
  copyTree(path.join(installerSrc, 'renderer'), path.join(STAGING, 'renderer'), 'renderer');
  // The raw stock photo is a generation source only — the committed
  // kit-generated variants beside it are what ships.
  if (!DRY_RUN) fs.rmSync(path.join(STAGING, 'renderer', 'assets', 'sidebar-stock.jpg'), { force: true });
  for (const mode of ['dark', 'light']) {
    copyFile(
      fromRoot('.github', 'branding', 'logo', 'png', `lz-launcher-512x512-${mode}.png`),
      path.join(STAGING, 'renderer', 'assets', `logo-${mode}.png`),
      `logo (${mode})`,
    );
  }
  const stagingPkg = {
    name: 'lz-launcher-setup',
    version,
    productName: 'LZ Launcher Setup',
    description: 'LZ Launcher installer (custom wizard UI over the embedded NSIS engine)',
    main: 'main.cjs',
  };
  log.step(SCOPE, `package.json (${version})`);
  if (!DRY_RUN) {
    fs.writeFileSync(path.join(STAGING, 'package.json'), JSON.stringify(stagingPkg, null, 2) + '\n');
  }

  // ── Assemble Electron dist ───────────────────────────────────────────
  log.section(SCOPE, 'Assemble installer distribution');
  if (!DRY_RUN) fs.rmSync(OUT_DIR, { recursive: true, force: true });
  copyTree(electronDist, OUT_DIR, 'electron dist');
  const stockExe = path.join(OUT_DIR, 'electron.exe');
  const installerExe = path.join(OUT_DIR, 'LZ Launcher Setup.exe');
  log.step(SCOPE, `rename electron.exe -> LZ Launcher Setup.exe`);
  if (!DRY_RUN) fs.renameSync(stockExe, installerExe);

  const asarPath = path.join(WORK_DIR, 'app.asar');
  log.step(SCOPE, `asar -> ${path.relative(ROOT_DIR, asarPath)}`);
  if (!DRY_RUN) await asar.createPackage(STAGING, asarPath);

  // ── Single-file portable exe (launcher stub + split resources) ────────
  log.section(SCOPE, 'Single-file portable exe');
  const singleStaging = WORK_DIR;
  const zipPath = path.join(singleStaging, 'embedded.zip');
  const stampPath = path.join(singleStaging, 'stamp.txt');
  const singleExe = fromRoot('build', 'installer', 'release', process.arch === 'arm64' ? 'LZ-Launcher-setup-arm64.exe' : 'LZ-Launcher-setup.exe');
  const windir = process.env.WINDIR || process.env.SystemRoot;
  const csc = [
    process.env.CSC,
    windir && path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    windir && path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
    .filter(Boolean)
    .find((p) => fs.existsSync(p));
  if (!csc) throw new Error('csc.exe not found (expected .NET Framework compiler on Windows)');
  log.step(SCOPE, `zip runtime -> ${path.relative(ROOT_DIR, zipPath)}`);
  if (!DRY_RUN) {
    fs.mkdirSync(singleStaging, { recursive: true });
    fs.mkdirSync(path.dirname(singleExe), { recursive: true });
    // Compress-Archive rejects pre-1980 zip timestamps (Electron's
    // default_app.asar ships stamped 1979) — touch payload files first.
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Get-ChildItem -Recurse -File '${OUT_DIR}' | ForEach-Object { $_.LastWriteTime = Get-Date }`,
      ],
      { stdio: 'inherit' },
    );
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Compress-Archive -Path '${OUT_DIR}\\*' -DestinationPath '${zipPath}' -Force`,
      ],
      { stdio: 'inherit' },
    );
    const runtimeStamp = computeElectronRuntimeStamp(electronDist);
    const appStamp = `${version}-${sha256Short(asarPath)}`;
    const engineStamp = `${version}-${sha256Short(engineOut)}`;
    const engineName = `LZ Launcher Setup ${version}.exe`;
    const stampBody = [
      `runtime=${runtimeStamp}`,
      `app=${appStamp}`,
      `engine=${engineStamp}`,
      `engineName=${engineName}`,
      '',
    ].join('\n');
    fs.writeFileSync(stampPath, stampBody);
    const launcherVersionCs = path.join(singleStaging, 'LauncherVersion.cs');
    const asmVersion = fourPartVersion(version);
    fs.writeFileSync(
      launcherVersionCs,
      [
        'using System.Reflection;',
        `[assembly: AssemblyTitle("LZ Launcher Setup")]`,
        `[assembly: AssemblyProduct("LZ Launcher Setup")]`,
        `[assembly: AssemblyVersion("${asmVersion}")]`,
        `[assembly: AssemblyFileVersion("${asmVersion}")]`,
        '',
      ].join('\n'),
    );
    log.step(
      SCOPE,
      `compile launcher -> ${path.relative(ROOT_DIR, singleExe)} (runtime=${runtimeStamp}, app=${appStamp}, engine=${engineStamp}, version=${asmVersion})`,
    );
    execFileSync(
      csc,
      [
        '/nologo',
        '/optimize+',
        '/target:winexe',
        '/reference:System.IO.Compression.dll',
        '/reference:System.IO.Compression.FileSystem.dll',
        '/reference:System.Windows.Forms.dll',
        `/resource:${zipPath},embedded.zip`,
        `/resource:${asarPath},app.asar`,
        `/resource:${engineOut},engine.exe`,
        `/resource:${stampPath},stamp.txt`,
        `/win32icon:${fromRoot('build', 'icons', 'windows', 'icon.ico')}`,
        `/out:${singleExe}`,
        fromRoot('src', 'installer', 'launcher', 'Launcher.cs'),
        launcherVersionCs,
      ],
      { stdio: 'inherit' },
    );
    if (wantSign) signFileWithOrgCert(singleExe, 'single-file installer');
    // Intermediates are not deliverables: clear staging/payload/zip/
    // engine staging copy, leaving only generated assets and the
    // final single-file exe. (Source of truth is src/installer/.)
    fs.rmSync(STAGING, { recursive: true, force: true });
    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.rmSync(asarPath, { force: true });
    fs.rmSync(zipPath, { force: true });
    fs.rmSync(stampPath, { force: true });
    fs.rmSync(engineOut, { force: true });
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }

  log.ok(
    SCOPE,
    DRY_RUN
      ? 'dry run complete — nothing written'
      : `portable single-file installer written to ${path.relative(ROOT_DIR, singleExe)} (${wantSign ? 'signed with org cert' : 'unsigned verification build'}; staging cleaned)`,
  );
}

main().catch(fail(SCOPE));
