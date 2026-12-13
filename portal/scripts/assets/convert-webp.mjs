/**
 * Converts repo PNGs (assets/img/repos/*.png — icons + *-preview.png
 * cards) to WebP (~80% smaller at quality 80-85, same dimensions).
 * Manual tool — not run in CI. Requires the `sharp` package locally:
 *
 *   npm install --no-save --cache ./.npm-cache sharp   (from portal/)
 *   node scripts/assets/convert-webp.mjs            # write .webp alongside
 *   node scripts/assets/convert-webp.mjs --replace  # also delete the .png sources
 *
 * After --replace, update catalog.repos.*.icon / *.preview_image
 * paths in _config.yml to the .webp files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let sharp;
try {
  sharp = require('sharp');
} catch {
  console.error('sharp is not installed. Run: npm install --no-save --cache ./.npm-cache sharp   (in the portal/ directory)');
  process.exit(1);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const IMG_DIR = path.join(ROOT, 'assets', 'img', 'repos');
const replace = process.argv.includes('--replace');

const files = fs.readdirSync(IMG_DIR).filter((f) => f.endsWith('.png'));
if (!files.length) {
  console.log('No PNG files found in assets/img/repos/.');
  process.exit(0);
}

for (const file of files) {
  const src = path.join(IMG_DIR, file);
  const dest = src.replace(/\.png$/, '.webp');
  await sharp(src).webp({ quality: 80 }).toFile(dest);
  const beforeKb = Math.round(fs.statSync(src).size / 1024);
  const afterKb = Math.round(fs.statSync(dest).size / 1024);
  console.log(`${file}: ${beforeKb}KB -> ${path.basename(dest)} ${afterKb}KB`);
  if (replace) fs.unlinkSync(src);
}
if (!replace) console.log('\nRe-run with --replace to delete the PNG sources after updating _config.yml preview_image paths.');
