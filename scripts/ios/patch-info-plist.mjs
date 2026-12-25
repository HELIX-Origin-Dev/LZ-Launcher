/**
 * iOS alternate-icon patcher (idempotent).
 *
 * Runs `tauri ios init` when the generated project is absent, then:
 *   1. Creates AppIcon-Christmas / AppIcon-NewYear / AppIcon-Halloween
 *      asset-catalog icon sets from the pre-generated PNGs under
 *      src-tauri/icons/holiday/ios/.
 *   2. Declares them under CFBundleIcons/CFBundleAlternateIcons
 *      (and the CFBundleIcons~ipad duplicate Apple requires) in the
 *      generated Info.plist, so `UIApplication.setAlternateIconName`
 *      works for the runtime holiday switching in
 *      platform/mobile.rs `apply_alternate_icon`.
 *
 * Usage: node scripts/ios/patch-info-plist.mjs   (from repo root)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const appleRoot = path.join(repoRoot, 'src-tauri', 'gen', 'apple');

function findFile(root, name) {
  if (!fs.existsSync(root)) return null;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return p;
    }
  }
  return null;
}

if (!findFile(appleRoot, 'Info.plist')) {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tauri', 'ios', 'init'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}
const plistPath = findFile(appleRoot, 'Info.plist');
if (!plistPath) throw new Error(`Info.plist not found under ${appleRoot}`);
const assetsDir = path.join(path.dirname(plistPath), 'Assets.xcassets');
if (!fs.existsSync(assetsDir)) throw new Error(`Assets.xcassets not found next to ${plistPath}`);

const VARIANTS = [
  ['AppIcon-Christmas', 'christmas'],
  ['AppIcon-NewYear', 'new-year'],
  ['AppIcon-Halloween', 'halloween'],
];
// Standard full icon-set matrix (filename, idiom, size, scale).
const SIZES = [
  ['Icon-20.png', 'iphone', '20x20', '2x'],
  ['Icon-20@2x.png', 'iphone', '20x20', '2x'],
  ['Icon-20@3x.png', 'iphone', '20x20', '3x'],
  ['Icon-29.png', 'iphone', '29x29', '2x'],
  ['Icon-29@2x.png', 'iphone', '29x29', '2x'],
  ['Icon-29@3x.png', 'iphone', '29x29', '3x'],
  ['Icon-40.png', 'iphone', '40x40', '2x'],
  ['Icon-40@2x.png', 'iphone', '40x40', '2x'],
  ['Icon-40@3x.png', 'iphone', '40x40', '3x'],
  ['Icon-60@2x.png', 'iphone', '60x60', '2x'],
  ['Icon-60@3x.png', 'iphone', '60x60', '3x'],
  ['Icon-20.png', 'ipad', '20x20', '1x'],
  ['Icon-20@2x.png', 'ipad', '20x20', '2x'],
  ['Icon-29.png', 'ipad', '29x29', '1x'],
  ['Icon-29@2x.png', 'ipad', '29x29', '2x'],
  ['Icon-40.png', 'ipad', '40x40', '1x'],
  ['Icon-40@2x.png', 'ipad', '40x40', '2x'],
  ['Icon-76.png', 'ipad', '76x76', '1x'],
  ['Icon-76@2x.png', 'ipad', '76x76', '2x'],
  ['Icon-83.5@2x.png', 'ipad', '83.5x83.5', '2x'],
  ['Icon-1024.png', 'ios-marketing', '1024x1024', '1x'],
];
for (const [setName, variantDir] of VARIANTS) {
  const setDir = path.join(assetsDir, `${setName}.appiconset`);
  fs.mkdirSync(setDir, { recursive: true });
  const srcDir = path.join(repoRoot, 'src-tauri', 'icons', 'holiday', 'ios', variantDir);
  const copied = new Set();
  for (const f of fs.readdirSync(srcDir)) {
    fs.copyFileSync(path.join(srcDir, f), path.join(setDir, f));
    copied.add(f);
  }
  const images = SIZES.filter(([f]) => copied.has(f)).map(([filename, idiom, size, scale]) => ({
    filename, idiom, scale, size,
  }));
  if (!images.some((i) => i.idiom === 'ios-marketing')) {
    throw new Error(`ios-marketing 1024 icon missing in ${srcDir}`);
  }
  const contents = { images, info: { author: 'xcode', version: 1 } };
  fs.writeFileSync(path.join(setDir, 'Contents.json'), JSON.stringify(contents, null, 2) + '\n');
}
console.log('ios icons patched: alternate appiconsets created');

let plist = fs.readFileSync(plistPath, 'utf8');
if (!plist.includes('CFBundleAlternateIcons')) {
  const altEntry = (name) =>
    `            <key>${name}</key>\n` +
    `            <dict>\n` +
    `                <key>CFBundleIconName</key>\n` +
    `                <string>${name}</string>\n` +
    `                <key>CFBundleIconFiles</key>\n` +
    `                <array>\n` +
    `                    <string>${name}</string>\n` +
    `                </array>\n` +
    `            </dict>\n`;
  const iconsBlock = (key) =>
    `    <key>${key}</key>\n` +
    `    <dict>\n` +
    `        <key>CFBundleAlternateIcons</key>\n` +
    `        <dict>\n` +
    VARIANTS.map(([n]) => altEntry(n)).join('') +
    `        </dict>\n` +
    `    </dict>\n`;
  const at = plist.lastIndexOf('</dict>');
  if (at < 0) throw new Error('Info.plist root dict close not found');
  plist = plist.slice(0, at) + iconsBlock('CFBundleIcons') + iconsBlock('CFBundleIcons~ipad') + plist.slice(at);
  fs.writeFileSync(plistPath, plist);
  console.log('ios icons patched: CFBundleAlternateIcons declared (iphone + ipad)');
} else {
  console.log('ios icons already declared');
}
