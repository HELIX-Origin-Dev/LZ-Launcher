#!/usr/bin/env node
/**
 * Branding kit verifier — checks a generated kit's structure without
 * depending on any image engine.
 *
 * Usage: node verify.mjs <repoName|repoDir> [--spec path] [--staged]
 *
 * With --staged, verifies the generator's staging output
 * (out/<repo>/.github/branding) instead of the installed repo kit.
 *
 * Resolves the spec exactly like generate.mjs (toolkit specs/<repo>.json,
 * optional brandingDir guard) and asserts:
 *   - spec brandingDir (if declared) matches the resolved repo
 *   - logo/banner/social files exist in both variants
 *   - .ico frames parse and carry PNG payloads at the declared sizes
 *   - .icns header/entries parse (OSTypes + PNG IHDR dimensions)
 *   - Android res tree complete per density + adaptive-icon XML present
 *   - iOS AppIcon.appiconset Contents.json matches files on disk
 *   - Linux hicolor + web icon sets present
 * Exits non-zero with a failure list if anything is missing/mismatched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const toolkitDir = path.dirname(fileURLToPath(import.meta.url));
const args = [...process.argv.slice(2)];
const stagedIdx = args.indexOf('--staged');
const staged = stagedIdx !== -1;
if (staged) args.splice(stagedIdx, 1);
const specIdx = args.indexOf('--spec');
const specOverride = specIdx === -1 ? null : args.splice(specIdx, 2)[1];
const target = args[0];
if (!target) {
  process.stderr.write('usage: node verify.mjs <repoName|repoDir> [--spec path]\n');
  process.exit(2);
}
const specPath = specOverride
  ? path.resolve(specOverride)
  : path.join(toolkitDir, 'specs', `${path.basename(target)}.json`);
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const targetIsPath = fs.existsSync(target) && fs.statSync(target).isDirectory();
const targetRepoDir = targetIsPath
  ? path.resolve(target)
  : [
      path.resolve(toolkitDir, '..', '..', 'repos', target),
      // Hub-copy layout: portal/scripts/branding inside the hub repo,
      // which itself lives under the org repos/ tree (4 levels up).
      path.resolve(toolkitDir, '..', '..', '..', '..', '..', 'repos', target),
    ].find((p) => fs.existsSync(p)) ?? path.resolve(toolkitDir, '..', '..', 'repos', target);

const failures = [];
const check = (ok, msg) => {
  if (!ok) failures.push(msg);
};

let kit;
if (staged) {
  kit = path.join(toolkitDir, 'out', spec.name, '.github', 'branding');
} else if (spec.brandingDir) {
  kit = path.resolve(toolkitDir, spec.brandingDir);
  const derivedRepoDir = path.resolve(kit, '..', '..');
  check(
    path.resolve(targetRepoDir) === derivedRepoDir,
    `brandingDir mismatch: spec targets ${derivedRepoDir}, argument resolved to ${targetRepoDir}`
  );
} else {
  kit = path.join(targetRepoDir, '.github', 'branding');
}
check(fs.existsSync(kit), `branding kit not found: ${kit}`);

const exists = (p, label) => check(fs.existsSync(path.join(kit, p)), `missing ${label ?? p}`);
const name = spec.name;

// variant assets (banners/socials always both variants; the logo set is
// single-variant when spec.logoVariant === 'single' — suffix-less names,
// no light/dark pair for the mark)
if (spec.logoVariant === 'single') {
  exists(`logo/${name}-logo.svg`);
  exists(`logo/${name}-master.png`);
  exists(`logo/${name}.ico`);
} else {
  for (const v of ['dark', 'light']) {
    exists(`logo/${name}-logo-${v}.svg`);
    exists(`logo/${name}-master-${v}.png`);
    exists(`logo/${name}-${v}.ico`);
  }
}
for (const v of ['dark', 'light']) {
  exists(`banners/readme-banner-1280x320-${v}.png`);
  exists(`social/github-social-preview-1280x640-${v}.png`);
  exists(`social/avatar-512x512-${v}.png`);
  // DMG backgrounds are opt-in (spec `"dmg": true`).
  if (spec.dmg === true) exists(`dmg/dmg-background-${v}.png`);
}
exists(`../social-preview.png`);

// DMG backgrounds are 540x380 PNGs.
for (const v of ['dark', 'light']) {
  const p = path.join(kit, `dmg/dmg-background-${v}.png`);
  if (fs.existsSync(p)) {
    const dims = pngSize(fs.readFileSync(p), 0);
    check(dims !== null && dims[0] === 540 && dims[1] === 380, `dmg/dmg-background-${v}.png: expected 540x380 PNG, got ${dims}`);
  }
}

// ICO structure: frames are PNGs at declared sizes (IHDR width/height).
function pngSize(buf, offset) {
  if (buf.toString('ascii', offset + 1, offset + 4) !== 'PNG') return null;
  return [buf.readUInt32BE(offset + 16), buf.readUInt32BE(offset + 20)];
}
function verifyIco(file, expectedSizes) {
  const p = path.join(kit, file);
  if (!fs.existsSync(p)) return;
  const buf = fs.readFileSync(p);
  const count = buf.readUInt16LE(4);
  check(count === expectedSizes.length, `${file}: ${count} frames, expected ${expectedSizes.length}`);
  for (let i = 0; i < count; i += 1) {
    const dir = 6 + i * 16;
    const size = buf.readUInt8(dir) || 256;
    const len = buf.readUInt32LE(dir + 8);
    const off = buf.readUInt32LE(dir + 12);
    const dims = pngSize(buf, off);
    check(dims !== null, `${file} frame ${i}: payload is not PNG`);
    if (dims) check(dims[0] === size && dims[1] === size, `${file} frame ${i}: PNG ${dims} != dir ${size}`);
    check(off + len <= buf.length, `${file} frame ${i}: overruns file`);
  }
}
verifyIco(spec.logoVariant === 'single' ? `logo/${name}.ico` : `logo/${name}-dark.ico`, [16, 24, 32, 48, 64, 128, 256]);
verifyIco('icons/windows/icon.ico', [16, 24, 32, 48, 64, 128, 256]);

// ICNS structure.
{
  const p = path.join(kit, 'icons/macos/icon.icns');
  if (fs.existsSync(p)) {
    const buf = fs.readFileSync(p);
    check(buf.toString('ascii', 0, 4) === 'icns', 'icon.icns: bad magic');
    check(buf.readUInt32BE(4) === buf.length, 'icon.icns: header length != file length');
    const expected = { icp4: 16, icp5: 32, icp6: 64, icp7: 128, ic08: 256, ic09: 512, ic10: 1024 };
    let off = 8;
    const seen = new Set();
    while (off < buf.length) {
      const type = buf.toString('ascii', off, off + 4);
      const len = buf.readUInt32BE(off + 4);
      const dims = pngSize(buf, off + 8);
      check(type in expected, `icon.icns: unknown OSType ${type}`);
      if (dims) check(dims[0] === expected[type], `icon.icns ${type}: PNG ${dims[0]} != ${expected[type]}`);
      seen.add(type);
      off += len;
    }
    for (const t of Object.keys(expected)) check(seen.has(t), `icon.icns: missing ${t}`);
  }
}

// Platform icon bundles: packaged (Electron) apps only — specs opt in
// with `"iconBundles": true`; script repos skip these checks entirely.
if (spec.iconBundles === true) {

// Android tree.
for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
  for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png', 'ic_launcher_background.png', 'ic_launcher_monochrome.png']) {
    exists(`icons/android/res/mipmap-${d}/${f}`);
  }
}
exists('icons/android/res/mipmap-anydpi-v26/ic_launcher.xml');
exists('icons/android/res/mipmap-anydpi-v26/ic_launcher_round.xml');
exists('icons/android/res/values/ic_launcher_background.xml');
exists('icons/android/play-store-512x512.png');

// iOS appiconset Contents.json matches disk.
{
  const dir = path.join(kit, 'icons/ios/AppIcon.appiconset');
  const contentsPath = path.join(dir, 'Contents.json');
  if (fs.existsSync(contentsPath)) {
    const contents = JSON.parse(fs.readFileSync(contentsPath, 'utf8'));
    for (const img of contents.images ?? []) {
      check(fs.existsSync(path.join(dir, img.filename)), `AppIcon.appiconset: missing ${img.filename}`);
    }
  } else {
    failures.push('missing icons/ios/AppIcon.appiconset/Contents.json');
  }
}

// Linux + web.
for (const s of [16, 32, 48, 128, 256, 512]) {
  exists(`icons/linux/hicolor/${s}x${s}/apps/${name}.png`);
}
exists(`icons/linux/scalable/${name}.svg`);
for (const f of ['favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png', 'maskable-icon-512x512.png']) {
  exists(`icons/web/${f}`);
}
exists('icons/fullbleed-master-1024.png');

} // end iconBundles

if (failures.length) {
  process.stderr.write(`[verify] ${spec.name} kit FAILED (${failures.length}):\n`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
process.stdout.write(`[verify] ${spec.name} kit OK → ${kit}\n`);
