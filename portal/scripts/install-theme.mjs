#!/usr/bin/env node
/**
 * Obsidian theme installer.
 *
 * Copies the theme/engine (paths listed under `themePaths` in
 * theme.json) from this checkout into a target site's `portal/`
 * directory, and scaffolds starter content (paths under
 * `scaffoldPaths`) only where the target has none yet — your
 * existing content is never overwritten unless --force is given.
 * Re-running the installer is the supported update path for the
 * engine files.
 *
 * Usage:
 *   node portal/scripts/install-theme.mjs [targetPortalDir] [options]
 *
 *   targetPortalDir   destination portal/ dir (default: ./portal)
 *   --force           also overwrite scaffold/content files
 *   --dry-run         print what would be copied, change nothing
 *   --help            show this help
 *
 * Example (from a clone of this repo, installing into your site):
 *   node HELIX-Origin-Dev.github.io/portal/scripts/install-theme.mjs \
 *     /path/to/my-site/portal
 *   cd /path/to/my-site/portal && node scripts/build-pages.mjs _site
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const positional = args.filter((a) => !a.startsWith('--'));

if (flags.has('--help') || flags.has('-h')) {
  console.log('Usage: node install-theme.mjs [targetPortalDir] [--force] [--dry-run]');
  process.exit(0);
}

const dryRun = flags.has('--dry-run');
const force = flags.has('--force');
const target = path.resolve(positional[0] || path.join(process.cwd(), 'portal'));

if (target === SOURCE_ROOT || target.startsWith(SOURCE_ROOT + path.sep)) {
  console.error(`install-theme: refusing to install into the theme source itself (${target})`);
  process.exit(1);
}

const manifestPath = path.join(SOURCE_ROOT, 'theme.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
console.log(`Obsidian theme ${manifest.version} -> ${target}${dryRun ? ' (dry run)' : ''}`);

let copied = 0;
let skipped = 0;

function copyPath(relFrom, relTo, { overwrite }) {
  const src = path.join(SOURCE_ROOT, relFrom);
  const dest = path.join(target, relTo);
  if (!fs.existsSync(src)) {
    console.warn(`  ! missing in theme: ${relFrom} (skipped)`);
    skipped++;
    return;
  }
  if (!overwrite && fs.existsSync(dest)) {
    console.log(`  skip (exists): ${relTo}`);
    skipped++;
    return;
  }
  console.log(`  ${dryRun ? 'would copy' : 'copy'}: ${relFrom} -> ${relTo}`);
  copied++;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(src, dest, { recursive: true, force: true });
  }
}

console.log('Theme/engine files:');
for (const rel of manifest.themePaths || []) {
  copyPath(rel, rel, { overwrite: true });
}

console.log('Scaffold content (only where missing):');
for (const entry of manifest.scaffoldPaths || []) {
  copyPath(entry.from, entry.to, { overwrite: force });
}

console.log(`\nDone: ${copied} copied, ${skipped} skipped.`);
console.log(`
Next steps:
  1. Edit _config.yml — it is your single configuration source
     (title/domain/org, features, discussions host, catalog
     curation) — search for YOUR-ORG / example.com placeholders.
     assets/js/config.js holds only fallback defaults.
  2. Replace _pages/ (and collection folders) with your content.
  3. Replace assets/img/logo.svg + favicon.ico with your branding.
  4. Add a CNAME file with your domain (or delete it for *.github.io).
  5. Build:  node scripts/build-pages.mjs _site
     Serve:  node scripts/serve-local.mjs  (see THEME.md)
  6. In your Pages workflow use working-directory: portal and
     upload-pages-artifact path: portal/_site (see THEME.md).
`);
