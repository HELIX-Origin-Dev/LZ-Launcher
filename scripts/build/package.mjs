#!/usr/bin/env node
/**
 * Package the built app WITHOUT electron-builder.
 *
 * electron-builder is deliberately not a dependency: its tree pulls the
 * 2021-era `inflight`/`rimraf@2`/`glob@7` chain (known memory-leak and
 * vulnerability advisories) via the Squirrel packager this project never
 * uses. Packaging is instead: stage `dist/` + `dist-electron/` + the
 * production dependency closure (resolved from the lockfile) →
 * `@electron/asar` → copy the Electron binary → rename → flip fuses.
 * App icons come from `build/icons/` (copied from the branding kit at
 * `.github/branding/icons/`) and are stamped onto the Windows exe /
 * macOS bundle when present. Installers are Phase 6a (Setup installer +
 * NSIS engine, scripts/build/installer.mjs), consume this unpacked layout;
 * there is no cross-platform packaging — build on the target OS.
 *
 * This does NOT build the app first — it consumes `dist/` and
 * `dist-electron/`. Use `scripts/build/all.mjs` for build + package.
 *
 * Usage:
 *   node scripts/build/package.mjs [--target=win|mac|linux|all|dir] [--dry-run] [--sign]
 *
 * Flags:
 *   --target=<t>  win | mac | linux | all | dir   (default: current platform;
 *                 `all`/`dir` mean the host platform's unpacked layout)
 *   --sign        accepted for compatibility; the app binary itself is
 *                 packaged unsigned (the Setup installer exe is signed
 *                 by scripts/build/installer.mjs)
 *   --dry-run     print the plan, change nothing
 *
 * Output: build/app/payload/ (unpacked app directory — the payload
 * the installer embeds; `LZ Launcher.app` bundle on macOS).
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as asar from '@electron/asar';
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';
import { stampWindowsExe } from '../_iconStamp.mjs';
import {
  DRY_RUN,
  ROOT_DIR,
  announceMode,
  exists,
  fail,
  fromRoot,
  log,
  parseFlag,
  removePath,
} from '../_common.mjs';

const SCOPE = 'build:package';

const HOST_PLATFORM = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
const HOST_ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';

function targetLabel(platform) {
  return platform === 'win' ? 'Windows (unpacked)' : platform === 'mac' ? 'macOS (app bundle)' : 'Linux (unpacked)';
}

/** Fail early and clearly when prerequisites are missing. */
function assertBuildOutputs() {
  const required = [
    ['dist', 'renderer bundle — run scripts/build/renderer.mjs first'],
    ['dist-electron', 'main/preload/shared — run scripts/build/electron.mjs first'],
    ['node_modules/electron/dist', 'Electron binary — run npm install'],
  ];
  const missing = required.filter(([p]) => !exists(p));
  if (missing.length) {
    throw new Error(
      `Cannot package — missing build input(s):\n` +
        missing.map(([p, why]) => `  - ${p}  (${why})`).join('\n')
    );
  }
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(fromRoot(relPath), 'utf8'));
}

/**
 * App version from the root VERSION file (release source of truth,
 * mirrors package.json). Stamped into the staged manifest (runtime
 * `app.getVersion()` in packaged builds), Windows exe version info,
 * and the macOS bundle versions below.
 */
function readAppVersion(manifest) {
  const versionFile = fromRoot('VERSION');
  if (exists(versionFile)) {
    const v = fs.readFileSync(versionFile, 'utf8').trim();
    if (/^\d+\.\d+\.\d+/.test(v)) return v;
  }
  return manifest.version;
}

/**
 * Production dependency closure from the lockfile, as staging-relative
 * `node_modules/...` package paths. Resolves names the way Node does
 * (walking up `node_modules` chains) so nested conflicts land correctly.
 */
function collectProdDeps(manifest, lock) {
  const packages = lock.packages ?? {};
  const picked = new Set();
  const queue = Object.keys(manifest.dependencies ?? {}).map((name) => ({ name, from: '' }));

  const resolve = (name, fromPath) => {
    let dir = fromPath;
    for (;;) {
      const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
      if (packages[candidate]) return candidate;
      if (!dir) return null;
      const idx = dir.lastIndexOf('/node_modules/');
      dir = idx >= 0 ? dir.slice(0, idx) : '';
    }
  };

  // Optional platform packages (e.g. prebuilds with per-OS binaries)
  // appear in the lockfile for every platform but only install on a
  // matching host — skip entries whose os/cpu constraints exclude us.
  // `libc` variants (glibc/musl) share os/cpu, so they need their own
  // check: npm installs only the host libc's variant, and staging the
  // other fails lstat on an installed tree (caught in the Linux VM).
  const hostLibc = (() => {
    try {
      return process.report?.getReport()?.header?.glibcVersionRuntime ? 'glibc' : 'musl';
    } catch {
      return 'glibc';
    }
  })();
  const hostCompatible = (pkg) => {
    if (Array.isArray(pkg.os) && !pkg.os.includes(process.platform)) return false;
    if (Array.isArray(pkg.cpu) && !pkg.cpu.includes(process.arch)) return false;
    if (Array.isArray(pkg.libc) && pkg.libc.length > 0 && !pkg.libc.includes(hostLibc)) return false;
    return true;
  };

  while (queue.length) {
    const { name, from } = queue.shift();
    const resolved = resolve(name, from);
    if (!resolved || picked.has(resolved)) continue;
    if (!hostCompatible(packages[resolved])) continue;
    picked.add(resolved);
    for (const dep of Object.keys(packages[resolved].dependencies ?? {})) {
      queue.push({ name: dep, from: resolved });
    }
    for (const dep of Object.keys(packages[resolved].optionalDependencies ?? {})) {
      queue.push({ name: dep, from: resolved });
    }
  }
  return [...picked].sort();
}

function copyTree(srcRel, destAbs, { excludeMaps = false } = {}) {
  const srcAbs = fromRoot(srcRel);
  fs.cpSync(srcAbs, destAbs, {
    recursive: true,
    filter: (src) => !excludeMaps || !src.endsWith('.map'),
  });
}

/**
 * Ad-hoc re-sign the assembled .app bundle inside-out (nested code
 * items deepest-first, then the outer bundle preserving entitlements).
 * @electron/fuses' built-in deep re-sign fails on current macOS with
 * "unsealed contents present in the root directory of an embedded
 * framework" (ReactiveObjC.framework) — per-component signing seals
 * each framework/helper first, which codesign accepts.
 */
function signMacAppAdHoc(appPath) {
  log.step(SCOPE, 'ad-hoc codesigning macOS bundle (inside-out)');
  const items = [];
  // Bare Mach-O binaries (e.g. Electron Framework's app_shim_loader
  // helper on x64 builds) are unsigned upstream; codesign rejects the
  // enclosing framework ("code object is not signed at all") unless
  // they are sealed first — collect Mach-O files too, deepest-first.
  const MACHO_MAGICS = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);
  const isMachO = (file) => {
    try {
      const fd = fs.openSync(file, 'r');
      try {
        const buf = Buffer.alloc(4);
        return fs.readSync(fd, buf, 0, 4, 0) === 4 && MACHO_MAGICS.has(buf.readUInt32BE(0));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  };
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (!entry.isDirectory()) {
        if (entry.isFile() && isMachO(p)) items.push(p);
        continue;
      }
      if (entry.name.endsWith('.framework') || entry.name.endsWith('.app')) items.push(p);
      walk(p);
    }
  };
  walk(appPath);
  items.sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  for (const item of items) {
    // Drop the stale upstream seal first: re-signing a framework whose
    // sealed resources no longer match its contents fails with
    // "unsealed contents present in the root directory".
    try {
      execFileSync('codesign', ['--remove-signature', item], { stdio: 'ignore' });
    } catch {
      // not signed / nothing to remove — signing below still applies
    }
    execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none', item], { stdio: 'inherit' });
  }
  execFileSync(
    'codesign',
    ['--force', '--sign', '-', '--timestamp=none', '--preserve-metadata=entitlements,requirements,flags', appPath],
    { stdio: 'inherit' }
  );
}

function buildMacDmg({ outDir, productName }) {
  const dmgPath = fromRoot('build', 'app', `LZ-Launcher-macos-${HOST_ARCH}.dmg`);
  log.step(SCOPE, `dmg -> ${path.relative(ROOT_DIR, dmgPath)}`);
  if (DRY_RUN) return;
  if (process.platform !== 'darwin') {
    log.warn(SCOPE, 'skipping DMG creation (hdiutil requires a macOS host)');
    return;
  }
  const staging = fromRoot('build', 'app', '.dmg-staging');
  removePath(staging);
  try {
    fs.mkdirSync(staging, { recursive: true });
    fs.cpSync(path.join(outDir, `${productName}.app`), path.join(staging, `${productName}.app`), {
      recursive: true,
    });
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'), 'junction');
    const bgSrc = fromRoot('src', 'installer', 'renderer', 'assets', 'dmg-background-dark.png');
    if (exists(bgSrc)) {
      const bgDir = path.join(staging, '.background');
      fs.mkdirSync(bgDir, { recursive: true });
      fs.copyFileSync(bgSrc, path.join(bgDir, 'background.png'));
    }
    removePath(dmgPath);
    execFileSync(
      'hdiutil',
      ['create', '-volname', productName, '-srcfolder', staging, '-ov', '-format', 'UDZO', dmgPath],
      { stdio: 'inherit' },
    );
  } finally {
    removePath(staging);
  }
}

function buildLinuxTarball({ outDir }) {
  const tarPath = fromRoot('build', 'app', `lz-launcher-linux-${HOST_ARCH}.tar.gz`);
  log.step(SCOPE, `tarball -> ${path.relative(ROOT_DIR, tarPath)}`);
  if (DRY_RUN) return;
  removePath(tarPath);
  execFileSync('tar', ['-czf', tarPath, '-C', path.dirname(outDir), path.basename(outDir)], {
    stdio: 'inherit',
  });
}

function buildLinuxDeb({ outDir, productName, appVersion }) {
  const arch = HOST_ARCH === 'arm64' ? 'arm64' : 'amd64';
  const debPath = fromRoot('build', 'app', `lz-launcher_${arch}.deb`);
  log.step(SCOPE, `deb -> ${path.relative(ROOT_DIR, debPath)}`);
  if (DRY_RUN) return;
  if (process.platform !== 'linux') {
    log.warn(SCOPE, 'skipping .deb creation (dpkg-deb requires a Linux host)');
    return;
  }
  const staging = fromRoot('build', 'app', '.deb-staging');
  removePath(staging);
  try {
    const optDir = path.join(staging, 'opt', 'lz-launcher');
    fs.mkdirSync(optDir, { recursive: true });
    fs.cpSync(outDir, optDir, { recursive: true });
    const appsDir = path.join(staging, 'usr', 'share', 'applications');
    fs.mkdirSync(appsDir, { recursive: true });
    fs.writeFileSync(
      path.join(appsDir, 'lz-launcher.desktop'),
      [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${productName}`,
        'Comment=Game storefront, download manager, and library launcher for LewdZone',
        'Exec=/opt/lz-launcher/lz-launcher %U',
        'Icon=lz-launcher',
        'Categories=Game;',
        'Terminal=false',
        '',
      ].join('\n'),
    );
    for (const size of ['16x16', '24x24', '32x32', '48x48', '64x64', '128x128', '256x256', '512x512']) {
      const src = fromRoot('build', 'icons', 'linux', 'hicolor', size, 'apps', 'lz-launcher.png');
      if (!exists(src)) continue;
      const dest = path.join(staging, 'usr', 'share', 'icons', 'hicolor', size, 'apps', 'lz-launcher.png');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
    const debianDir = path.join(staging, 'DEBIAN');
    fs.mkdirSync(debianDir, { recursive: true });
    fs.writeFileSync(
      path.join(debianDir, 'control'),
      [
        'Package: lz-launcher',
        `Version: ${appVersion}`,
        `Architecture: ${arch}`,
        'Maintainer: HELIX Origin',
        'Section: net',
        'Priority: optional',
        'Depends: libgtk-3-0, libnss3, libxss1, libxtst6, libatspi2.0-0, libsecret-1-0, xdg-utils',
        'Description: LZ Launcher',
        ' Clean desktop game storefront for LewdZone: full catalog',
        ' filtering, multi-host downloads with mirror failover,',
        ' automatic extraction, and an offline game library.',
        '',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(debianDir, 'postinst'),
      '#!/bin/sh\nset -e\nln -sf /opt/lz-launcher/lz-launcher /usr/bin/lz-launcher\n',
    );
    fs.writeFileSync(
      path.join(debianDir, 'prerm'),
      '#!/bin/sh\nset -e\nrm -f /usr/bin/lz-launcher\n',
    );
    fs.chmodSync(path.join(debianDir, 'postinst'), 0o755);
    fs.chmodSync(path.join(debianDir, 'prerm'), 0o755);
    removePath(debPath);
    execFileSync('dpkg-deb', ['--build', '--root-owner-group', staging, debPath], {
      stdio: 'inherit',
    });
  } finally {
    removePath(staging);
  }
}

// AppImage arch suffix (appimagetool asset naming): x86_64 or aarch64.
const APPIMAGE_ARCH = HOST_ARCH === 'arm64' ? 'aarch64' : 'x86_64';
const APPIMAGETOOL_CACHE = fromRoot('build', 'tools', `appimagetool-${APPIMAGE_ARCH}.AppImage`);

async function resolveAppimagetool() {
  // Explicit override wins (CI can pre-seed/cache the tool).
  if (process.env.APPIMAGETOOL && exists(process.env.APPIMAGETOOL)) {
    return path.resolve(process.env.APPIMAGETOOL);
  }
  if (exists(APPIMAGETOOL_CACHE)) return APPIMAGETOOL_CACHE;
  const urls = [];
  try {
    const res = await fetch('https://api.github.com/repos/AppImage/AppImageKit/releases/latest', {
      headers: { 'User-Agent': 'HELIX-Origin-package-appimage' },
    });
    if (res.ok) {
      const release = await res.json();
      const asset = (release.assets ?? []).find((a) => new RegExp('^appimagetool-.*' + APPIMAGE_ARCH + '\\.AppImage$').test(a.name ?? ''));
      if (asset?.browser_download_url) urls.push(asset.browser_download_url);
    }
  } catch {
    // fall through to the continuous asset below
  }
  urls.push(`https://github.com/AppImage/AppImageKit/releases/download/continuous/appimagetool-${APPIMAGE_ARCH}.AppImage`);
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      fs.mkdirSync(path.dirname(APPIMAGETOOL_CACHE), { recursive: true });
      fs.writeFileSync(APPIMAGETOOL_CACHE, Buffer.from(await res.arrayBuffer()));
      fs.chmodSync(APPIMAGETOOL_CACHE, 0o755);
      log.step(SCOPE, `appimagetool downloaded -> ${path.relative(ROOT_DIR, APPIMAGETOOL_CACHE)}`);
      return APPIMAGETOOL_CACHE;
    } catch {
      // try the next URL
    }
  }
  return null;
}

async function buildLinuxAppImage({ outDir, productName, appVersion }) {
  const outPath = fromRoot('build', 'app', `lz-launcher-${APPIMAGE_ARCH}.AppImage`);
  log.step(SCOPE, `appimage -> ${path.relative(ROOT_DIR, outPath)}`);
  if (DRY_RUN) return;
  if (process.platform !== 'linux') {
    log.warn(SCOPE, 'skipping AppImage creation (appimagetool requires a Linux host)');
    return;
  }
  const tool = await resolveAppimagetool();
  if (!tool) {
    log.warn(SCOPE, 'skipping AppImage creation (appimagetool unavailable — set APPIMAGETOOL or check network)');
    return;
  }
  const staging = fromRoot('build', 'app', '.appimage-staging');
  removePath(staging);
  try {
    const appDir = path.join(staging, 'AppDir');
    fs.mkdirSync(path.join(appDir, 'usr'), { recursive: true });
    fs.cpSync(outDir, path.join(appDir, 'usr'), { recursive: true });
    fs.writeFileSync(
      path.join(appDir, 'AppRun'),
      '#!/bin/sh\nexec "$APPDIR/usr/lz-launcher" "$@"\n'
    );
    fs.chmodSync(path.join(appDir, 'AppRun'), 0o755);
    // AppStream upstream metainfo (software-center metadata): appimagetool
    // warns when absent; centers (GNOME Software/KDE Discover/AppImageHub)
    // render name/summary/description/screenshots/releases from it.
    const metainfoDir = path.join(appDir, 'usr', 'share', 'metainfo');
    fs.mkdirSync(metainfoDir, { recursive: true });
    fs.writeFileSync(
      path.join(metainfoDir, 'com.helixorigin.lz-launcher.metainfo.xml'),
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<component type="desktop-application">',
        '  <id>com.helixorigin.lz-launcher</id>',
        `  <name>${productName}</name>`,
        '  <summary>Clean desktop game storefront and library launcher for LewdZone</summary>',
        '  <description>',
        '    <p>LZ Launcher is a local-first desktop client for LewdZone: full catalog filtering, a two-tier multi-host download engine with mirror failover and integrity verification, automatic archive extraction, and an offline game library with engine-aware launching.</p>',
        '    <ul>',
        '      <li>Native streaming downloads for Pixeldrain, Gofile, MEGA and more, with checksum verification</li>',
        '      <li>Downloads queue with pause/resume/failover; library games launch fully offline</li>',
        '      <li>Ad-blocked browsing and Safe Download View; password is never stored by the app</li>',
        '    </ul>',
        '  </description>',
        '  <metadata_license>CC0-1.0</metadata_license>',
        '  <project_license>MIT</project_license>',
        '  <developer id="com.helixorigin"><name>HELIX Origin</name></developer>',
        '  <launchable type="desktop-id">lz-launcher.desktop</launchable>',
        '  <provides><binary>lz-launcher</binary></provides>',
        '  <categories><category>Game</category></categories>',
        '  <url type="homepage">https://lz-launcher.helix-origin.club/</url>',
        '  <url type="bugtracker">https://github.com/HELIX-Origin-Dev/lz-launcher/issues</url>',
        '  <screenshots>',
        '    <screenshot type="default"><image>https://raw.githubusercontent.com/HELIX-Origin-Dev/lz-launcher/main/.github/branding/social/github-social-preview-1280x640-dark.png</image></screenshot>',
        '  </screenshots>',
        `  <releases><release version="${appVersion}" date="${new Date().toISOString().slice(0, 10)}"><description><p>Initial release on the HELIX Electron standard.</p></description></release></releases>`,
        '  <content_rating type="oars-1.1"><content_attribute id="sexual">intense</content_attribute></content_rating>',
        '</component>',
        '',
      ].join('\n')
    );
    fs.writeFileSync(
      path.join(appDir, 'lz-launcher.desktop'),
      [
        '[Desktop Entry]',
        'Type=Application',
        `Name=${productName}`,
        'Comment=Game storefront, download manager, and library launcher for LewdZone',
        'Exec=lz-launcher %U',
        'Icon=lz-launcher',
        'StartupWMClass=lz-launcher',
        'Categories=Game;',
        'Terminal=false',
        '',
      ].join('\n')
    );
    const iconSrc = [
      fromRoot('build', 'icons', 'linux', 'png', '256x256.png'),
      fromRoot('build', 'icons', 'linux', 'png', '512x512.png'),
      fromRoot('build', 'icons', 'linux', 'hicolor', '256x256', 'apps', 'lz-launcher.png'),
      fromRoot('build', 'icons', 'linux', 'hicolor', '512x512', 'apps', 'lz-launcher.png'),
    ].find((p) => exists(p));
    if (!iconSrc) {
      throw new Error('Required Linux app icon missing under build/icons/linux/ — cannot build AppImage');
    }
    fs.copyFileSync(iconSrc, path.join(appDir, 'lz-launcher.png'));
    removePath(outPath);
    execFileSync(tool, [appDir, outPath], {
      stdio: 'inherit',
      env: { ...process.env, APPIMAGE_EXTRACT_AND_RUN: '1', ARCH: APPIMAGE_ARCH },
    });
    fs.chmodSync(outPath, 0o755);
  } finally {
    removePath(staging);
  }
}

// ── Bundled 7-Zip baseline (extractor tier 2) ─────────────────────────────
// Official 7-Zip release set pinned by SHA-256, downloaded once into
// build/tools-cache/ at packaging time and staged into resources/bin/
// (win/linux) or Contents/Resources/bin/ (mac). The app never downloads
// an archiver at runtime: this bundled set is the extractor, OS tar is
// the floor (see src/main/services/extractor.ts). Keep the version in
// sync with BUNDLED_SEVENZIP_VERSION there. Note: 26.06 is published on
// GitHub (ip7z/7zip releases) — www.7-zip.org/a/ only carries older
// versions and 404s for the Linux/macOS tarballs.
const SEVENZIP_PIN = {
  version: '26.06',
  // platform -> arch -> pin (all-arch packaging standard). Windows
  // binaries come from www.7-zip.org (GitHub carries the same bytes
  // for linux/mac tarballs; www 404s for those at 26.06).
  win: {
    x64: {
      file: '7z2606-x64.exe',
      url: 'https://www.7-zip.org/a/7z2606-x64.exe',
      sha256: '9b697f65ecc2d9b0152f5ee96d72dde522a7827690349d9307935dacf40f42ec',
      binary: '7z.exe',
      extras: ['7z.dll'],
    },
    arm64: {
      file: '7z2606-arm64.exe',
      url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-arm64.exe',
      sha256: '036a00d478ef81f4b4b85fb37b0f934d558341f3f51aa7d36d2a26454740e625',
      binary: '7z.exe',
      extras: ['7z.dll'],
    },
  },
  linux: {
    x64: {
      file: '7z2606-linux-x64.tar.xz',
      url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-linux-x64.tar.xz',
      sha256: '2b539cf067b2ad48e1baa5093dbaa8818b73542d1222a0ffde9dc5f2922ea62e',
      binary: '7zz',
      extras: [],
    },
    arm64: {
      file: '7z2606-linux-arm64.tar.xz',
      url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-linux-arm64.tar.xz',
      sha256: 'edcc408aacce77da5223728f2eceb5e9f6dc713b8a9df934ad21e2a7f7560627',
      binary: '7zz',
      extras: [],
    },
  },
  mac: {
    x64: {
      file: '7z2606-mac-x64.tar.xz',
      url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-mac-x64.tar.xz',
      sha256: '3af68b124052da7fc2a246c96b0bea6a68bfee389baa788f4cead1a133445586',
      binary: '7zz',
      extras: [],
    },
    arm64: {
      file: '7z2606-mac.tar.xz',
      url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-mac.tar.xz',
      sha256: 'b6f17920b4240940461dac8ef4009891881ac44d2a5ead625ede2ec8472185dd',
      binary: '7zz',
      extras: [],
    },
  },
};

function sha256File(file) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function findFileRecursive(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(p, name);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === name.toLowerCase()) return p;
  }
  return null;
}

// Bootstrap extractor for the Windows installer payloads: the
// pinned 7z2606-extra.7z (official console bundle, SHA-256-pinned)
// carries a 26.06 7za.exe per arch — required because the 21.07
// 7zip-bin 7za cannot decode the arm64 installer's ARM64 BCJ2
// method ("Unsupported Method"). The extra archive itself uses
// plain LZMA2/BCJ2-x86, which the old 7za handles on both arches.
const SEVENZIP_EXTRA_PIN = {
  file: '7z2606-extra.7z',
  url: 'https://github.com/ip7z/7zip/releases/download/26.06/7z2606-extra.7z',
  sha256: '396c180f12d2247c24b0b1fcd482c6fc2a2700f61211ffede1061dd971f5e104',
};

async function resolveBootstrap7za(cacheDir) {
  const archDir = HOST_ARCH === 'arm64' ? 'arm64' : 'x64';
  const extracted = path.join(cacheDir, 'extra-extracted');
  const archExe = path.join(extracted, archDir, '7za.exe');
  const rootExe = path.join(extracted, '7za.exe');
  if (exists(archExe)) return archExe;
  if (exists(rootExe)) return rootExe;

  const archivePath = path.join(cacheDir, SEVENZIP_EXTRA_PIN.file);
  let verified = exists(archivePath) && sha256File(archivePath) === SEVENZIP_EXTRA_PIN.sha256;
  if (!verified) {
    if (exists(archivePath)) fs.rmSync(archivePath);
    const res = await fetch(SEVENZIP_EXTRA_PIN.url, { headers: { 'User-Agent': 'HELIX-Origin-packager' } });
    if (!res.ok) throw new Error(`bootstrap 7-Zip extra download failed: HTTP ${res.status} ${SEVENZIP_EXTRA_PIN.url}`);
    fs.writeFileSync(archivePath, Buffer.from(await res.arrayBuffer()));
    const actual = sha256File(archivePath);
    if (actual !== SEVENZIP_EXTRA_PIN.sha256) {
      throw new Error(`bootstrap 7-Zip extra SHA-256 mismatch: got ${actual}, pin ${SEVENZIP_EXTRA_PIN.sha256}`);
    }
    verified = true;
  }
  if (!verified) throw new Error('bootstrap 7-Zip extra verification failed');

  removePath(path.relative(ROOT_DIR, extracted));
  fs.mkdirSync(extracted, { recursive: true });
  const sevenZa = fromRoot('node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
  const bootstrap = exists(sevenZa) ? sevenZa : '7z';
  execFileSync(bootstrap, ['x', '-y', `-o${extracted}`, archivePath], { stdio: 'inherit' });
  if (exists(archExe)) return archExe;
  if (exists(rootExe)) return rootExe;
  throw new Error('bootstrap 7za.exe not found after extracting the extra bundle');
}

async function stageBundledSevenZip(binDir, platform) {
  const pin = SEVENZIP_PIN[platform]?.[HOST_ARCH];
  if (!pin) {
    log.warn(SCOPE, `skipping bundled 7-Zip (no ${platform}/${HOST_ARCH} pin)`);
    return;
  }
  log.step(SCOPE, `bundled 7-Zip ${SEVENZIP_PIN.version} baseline -> ${path.relative(ROOT_DIR, binDir)}/`);
  const cacheDir = fromRoot('build', 'tools-cache', `7zip-${SEVENZIP_PIN.version}`);
  const archivePath = path.join(cacheDir, pin.file);
  fs.mkdirSync(cacheDir, { recursive: true });

  let verified = exists(archivePath) && sha256File(archivePath) === pin.sha256;
  if (!verified) {
    if (exists(archivePath)) fs.rmSync(archivePath);
    const res = await fetch(pin.url, { headers: { 'User-Agent': 'HELIX-Origin-lz-launcher-packager' } });
    if (!res.ok) throw new Error(`bundled 7-Zip download failed: HTTP ${res.status} ${pin.url}`);
    fs.writeFileSync(archivePath, Buffer.from(await res.arrayBuffer()));
    const actual = sha256File(archivePath);
    if (actual !== pin.sha256) {
      throw new Error(`bundled 7-Zip SHA-256 mismatch for ${pin.file}: got ${actual}, pin ${pin.sha256}`);
    }
    verified = true;
  }
  if (!verified) throw new Error(`bundled 7-Zip verification failed for ${pin.file}`);

  const extractDir = path.join(cacheDir, `extracted-${platform}`);
  const binarySrc = path.join(extractDir, pin.binary);
  if (!exists(binarySrc)) {
    removePath(path.relative(ROOT_DIR, extractDir));
    fs.mkdirSync(extractDir, { recursive: true });
    if (platform === 'win') {
      // Unpack the official installer with a 26.06 7za from the
      // pinned extra bundle (build-time only; never shipped or
      // spawned by the app). The dev-only 7zip-bin 7za (21.07)
      // cannot decode the arm64 installer's ARM64 BCJ2 method.
      const tool = await resolveBootstrap7za(cacheDir);
      execFileSync(tool, ['x', '-y', `-o${extractDir}`, archivePath], { stdio: 'inherit' });
    } else {
      execFileSync('tar', ['-xJf', archivePath, '-C', extractDir], { stdio: 'inherit' });
    }
  }
  const found = findFileRecursive(extractDir, pin.binary);
  if (!found) throw new Error(`bundled 7-Zip: ${pin.binary} not found after extracting ${pin.file}`);

  fs.mkdirSync(binDir, { recursive: true });
  fs.copyFileSync(found, path.join(binDir, pin.binary));
  for (const extra of pin.extras) {
    const extraSrc = findFileRecursive(extractDir, extra);
    if (!extraSrc) throw new Error(`bundled 7-Zip: ${extra} not found after extracting ${pin.file}`);
    fs.copyFileSync(extraSrc, path.join(binDir, extra));
  }
  // License/provenance rides along so the redistribution terms travel
  // with the binary.
  for (const entry of fs.readdirSync(extractDir)) {
    if (/license/i.test(entry) && fs.statSync(path.join(extractDir, entry)).isFile()) {
      fs.copyFileSync(path.join(extractDir, entry), path.join(binDir, entry));
    }
  }
  fs.writeFileSync(
    path.join(binDir, 'PROVENANCE.txt'),
    [
      `7-Zip ${SEVENZIP_PIN.version} (official release set, bundled by LZ Launcher packager)`,
      `Source: ${pin.url}`,
      `SHA-256: ${pin.sha256}`,
      'License: see License.txt in this directory (LGPL + BSD parts, 7-Zip license).',
      '',
    ].join('\n')
  );
  if (platform !== 'win') fs.chmodSync(path.join(binDir, pin.binary), 0o755);
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Package (asar + Electron binary, no electron-builder)');

  const requested = String(parseFlag('target', HOST_PLATFORM)).toLowerCase();
  const platform = requested === 'dir' || requested === 'all' ? HOST_PLATFORM : requested;
  if (!['win', 'mac', 'linux'].includes(platform)) {
    throw new Error(`Unknown --target=${requested}. Expected one of: win, mac, linux, all, dir`);
  }
  if (platform !== HOST_PLATFORM) {
    throw new Error(
      `Cross-packaging ${platform} from a ${HOST_PLATFORM} host is not supported ` +
        `(no electron-builder). Build on the target OS, or use --target=dir for the host layout.`
    );
  }
  if (parseFlag('sign')) {
    log.step(SCOPE, 'app binary unsigned by design — installer signing runs in the installer step (--sign)');
  }

  log.step(SCOPE, `target: ${platform}/${HOST_ARCH} — ${targetLabel(platform)}`);
  assertBuildOutputs();

  const manifest = readJson('package.json');
  const lock = readJson('package-lock.json');
  const productName = manifest.productName ?? 'LZ Launcher';
  const appVersion = readAppVersion(manifest);
  const outDirRel = path.join('build', 'app', 'payload');
  const outDir = fromRoot(outDirRel);
  const stagingApp = fromRoot('build', 'app', '.staging', 'app');
  const electronDist = fromRoot('node_modules', 'electron', 'dist');

  log.step(SCOPE, `output: ${outDirRel}/`);
  if (!DRY_RUN) {
    removePath(outDirRel);
    removePath(path.join('build', 'app', '.staging'));
    fs.mkdirSync(stagingApp, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
  }

  // ── Stage the app payload ──────────────────────────────────────────────
  log.step(SCOPE, 'staging dist + dist-electron');
  if (!DRY_RUN) {
    copyTree('dist', path.join(stagingApp, 'dist'));
    copyTree('dist-electron', path.join(stagingApp, 'dist-electron'), { excludeMaps: true });
    if (exists('build/icons')) copyTree('build/icons', path.join(stagingApp, 'build', 'icons'));
    const stagedManifest = {
      name: manifest.name,
      productName,
      version: appVersion,
      description: manifest.description,
      main: 'dist-electron/main/index.js',
      license: manifest.license,
      author: manifest.author,
    };
    fs.writeFileSync(path.join(stagingApp, 'package.json'), `${JSON.stringify(stagedManifest, null, 2)}\n`);
  }

  const prodDeps = collectProdDeps(manifest, lock);
  log.step(SCOPE, `production dependencies: ${prodDeps.length} package(s) from lockfile`);
  if (!DRY_RUN) {
    for (const rel of prodDeps) {
      const dest = path.join(stagingApp, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      copyTree(rel, dest, { excludeMaps: true });
    }
  }

  // ── Layout: resources/app.asar + Electron binary ───────────────────────
  let binaryPath;
  let resourcesDir;
  if (platform === 'mac') {
    const bundle = path.join(outDir, `${productName}.app`);
    const contents = path.join(bundle, 'Contents');
    resourcesDir = path.join(contents, 'Resources');
    binaryPath = path.join(contents, 'MacOS', productName);
    log.step(SCOPE, 'assembling .app bundle');
    if (!DRY_RUN) {
      fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
      fs.mkdirSync(resourcesDir, { recursive: true });
      const templateResources = path.join(electronDist, 'Electron.app', 'Contents', 'Resources');
      fs.cpSync(templateResources, resourcesDir, { recursive: true });
      const templateFrameworks = path.join(electronDist, 'Electron.app', 'Contents', 'Frameworks');
      // `cp -a` preserves the framework symlink layout (Versions/Current
      // etc.) exactly; dereferenced copies break codesign sealing.
      execFileSync('/bin/cp', ['-a', templateFrameworks, path.join(contents, 'Frameworks')], { stdio: 'inherit' });
      fs.copyFileSync(
        path.join(electronDist, 'Electron.app', 'Contents', 'MacOS', 'Electron'),
        binaryPath
      );
      if (!exists('build/icons/macos/icon.icns')) {
        throw new Error('Required macOS app icon missing: build/icons/macos/icon.icns');
      }
      fs.copyFileSync(fromRoot('build/icons/macos/icon.icns'), path.join(resourcesDir, 'icon.icns'));
      fs.writeFileSync(
        path.join(contents, 'Info.plist'),
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<plist version="1.0">',
          '<dict>',
          '  <key>CFBundleName</key>',
          `  <string>${productName}</string>`,
          '  <key>CFBundleDisplayName</key>',
          `  <string>${productName}</string>`,
          '  <key>CFBundleExecutable</key>',
          `  <string>${productName}</string>`,
          '  <key>CFBundleIdentifier</key>',
          '  <string>com.helixorigin.lz-launcher</string>',
          '  <key>CFBundleIconFile</key>',
          '  <string>icon.icns</string>',
          '  <key>CFBundleVersion</key>',
          `  <string>${appVersion}</string>`,
          '  <key>CFBundleShortVersionString</key>',
          `  <string>${appVersion}</string>`,
          '  <key>CFBundlePackageType</key>',
          '  <string>APPL</string>',
          '  <key>NSHighResolutionCapable</key>',
          '  <true/>',
          '</dict>',
          '</plist>',
          '',
        ].join('\n')
      );
      fs.chmodSync(binaryPath, 0o755);
    }
  } else {
    resourcesDir = path.join(outDir, 'resources');
    const exeName = platform === 'win' ? `${productName}.exe` : 'lz-launcher';
    binaryPath = path.join(outDir, exeName);
    log.step(SCOPE, 'copying Electron runtime');
    if (!DRY_RUN) {
      fs.cpSync(electronDist, outDir, { recursive: true });
      fs.mkdirSync(resourcesDir, { recursive: true });
      const stockExe = path.join(outDir, platform === 'win' ? 'electron.exe' : 'electron');
      fs.renameSync(stockExe, binaryPath);
      if (platform !== 'win') fs.chmodSync(binaryPath, 0o755);
      if (platform === 'win') {
        if (!exists('build/icons/windows/icon.ico')) {
          throw new Error('Required Windows app icon missing: build/icons/windows/icon.ico');
        }
        // Stamp the branding-kit icon + version metadata onto the exe
        // (Explorer/taskbar icon, file Properties). Windows-only step;
        // packaging already refuses cross-platform targets.
        log.step(SCOPE, 'stamping exe icon + version metadata (resedit)');
        stampWindowsExe(binaryPath, {
          iconPath: fromRoot('build', 'icons', 'windows', 'icon.ico'),
          version: appVersion,
          productName,
          companyName: manifest.author ?? '',
          exeName,
        });
      }
    }
  }

  if (!DRY_RUN) await stageBundledSevenZip(path.join(resourcesDir, 'bin'), platform);

  const asarPath = path.join(resourcesDir, 'app.asar');
  log.step(SCOPE, `asar → ${path.relative(ROOT_DIR, asarPath)}`);
  if (!DRY_RUN) {
    // Native addons must ship unpacked: the OS loader cannot dlopen from
    // inside an asar archive, so unpacking *.node covers the native
    // surface (Electron redirects asar paths to the unpacked files at
    // require time).
    // (Pattern is basename-only: asar minimatches with matchBase, and
    // '**/*.node' does not match backslash Windows paths. Note:
    // createPackage() silently drops options — must use WithOptions.)
    await asar.createPackageWithOptions(stagingApp, asarPath, { unpack: '*.node' });
    if (!exists('build/icons')) {
      throw new Error('Required branding icons directory missing: build/icons');
    }
    const unpackedIcons = path.join(resourcesDir, 'app.asar.unpacked', 'build', 'icons');
    fs.mkdirSync(path.dirname(unpackedIcons), { recursive: true });
    copyTree('build/icons', unpackedIcons);
    removePath(path.join('build', 'app', '.staging'));
  }

  const skipFuses = parseFlag('no-fuses') === true;
  log.step(SCOPE, skipFuses ? 'skipping Electron fuses (--no-fuses)' : 'flipping Electron fuses (hardened defaults)');
  if (!DRY_RUN && !skipFuses) {
    await flipFuses(binaryPath, {
      version: FuseVersion.V1,
      // We ad-hoc sign ourselves afterwards (signMacAppAdHoc): the
      // fuses deep re-sign fails on current macOS codesign.
      resetAdHocDarwinSignature: false,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      // Embedded asar integrity needs the hash embedded at flip time; the
      // Phase 6 installer work owns that hardening step.
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: false,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
      // REQUIRED true: without the file protocol's extra privileges the
      // renderer's ES-module bundle is CORS-blocked over file:// (packaged
      // renderer loads as chrome-error). Verified by the packaged CDP lane.
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: true,
    });
  }

  if (platform === 'mac' && !DRY_RUN) signMacAppAdHoc(path.join(outDir, `${productName}.app`));
  if (platform === 'mac') buildMacDmg({ outDir, productName });
  if (platform === 'linux') {
    buildLinuxTarball({ outDir });
    buildLinuxDeb({ outDir, productName, appVersion });
    await buildLinuxAppImage({ outDir, productName, appVersion });
  }

  log.ok(SCOPE, `packaged app written to ${outDirRel}/`);
}

main().catch(fail(SCOPE));
