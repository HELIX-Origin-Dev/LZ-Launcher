/**
 * Build LZ Launcher via the local Taurifier dependency
 * (node_modules/@helix-origin-dev/taurifier, installed from GitHub
 * Packages — see .npmrc + NODE_AUTH_TOKEN). Args array only, no
 * shell quoting. Override output with LZ_BUILD_OUT.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// CLI resolution: TAURIFIER_CLI override → local devDependency →
// global install (the tokenless path: install the version-free
// taurifier.tgz release asset globally, no registry auth needed).
function resolveCli() {
  const candidates = [];
  if (process.env.TAURIFIER_CLI) candidates.push(process.env.TAURIFIER_CLI);
  candidates.push(path.join(root, 'node_modules', '@helix-origin-dev', 'taurifier', 'lib', 'cli.js'));
  try {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const globalRoot = execFileSync(npm, ['root', '-g'], { encoding: 'utf8' }).trim();
    if (globalRoot) candidates.push(path.join(globalRoot, '@helix-origin-dev', 'taurifier', 'lib', 'cli.js'));
  } catch { /* fall through to the error below */ }
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error(
    'Taurifier CLI not found. Authenticated path: set NODE_AUTH_TOKEN (read:packages) and run npm ci. ' +
    'Tokenless path: download taurifier.tgz from the Taurifier v53.0.0 GitHub Release, run `npm install -g ./taurifier.tgz`, or set TAURIFIER_CLI to a Taurifier lib/cli.js.'
  );
}
const CLI = resolveCli();
const OUT =
  process.env.LZ_BUILD_OUT ||
  path.join(root, '..', 'profile-test', 'LZLauncherApp');
const version = readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
// Identifier comes from the template conf (source of truth) — older
// builder versions derive a fresh id when --identifier is absent,
// which would fork app-data identity from standalone builds.
const identifier = JSON.parse(
  readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')
).identifier;

const INTERNAL_URLS =
  '.*?(lewdzone\\.com|google\\.com|discord\\.com|cloudflare\\.com|gofile\\.io|pixeldrain\\.com|fileknot\\.io|transfaze\\.com|anonzip\\.com|mega\\.nz|mega\\.co\\.nz|catbox\\.moe).*?';

// Platform/arch/bundle forwarding for release legs:
//   node scripts/build-app.mjs -p <platform> -a <arch> --bundle-targets <list>
// Defaults (no flags) = host platform/arch with Tauri default bundles
// for that OS. Desktop bundles land in OUT/bundle/<kind>/, Android
// APK/AAB and iOS .app bundles land directly in OUT.
function forwardFlag(flag, mapValue) {
  const i = process.argv.indexOf(flag);
  if (!(i >= 0 && process.argv[i + 1])) return [];
  const value = mapValue ? mapValue(process.argv[i + 1]) : process.argv[i + 1];
  return [flag, value];
}

// Release-leg matrix vocabulary -> builder vocabulary: the Taurifier
// CLI accepts darwin/mac/osx for macOS but not "macos" (arg-validation
// kill before any build work; hit via the lab Test Matrix macOS job).
const platformValue = (v) => (v === 'macos' ? 'darwin' : v);

const args = process.argv.includes('--help')
  ? ['--help']
  : [
      'https://lewdzone.com',
      OUT,
      '-n',
      'LZ Launcher',
      '--template',
      root,
      '--icon',
      path.join(root, 'src-tauri', 'icons', 'source.png'),
      '--adguard-enabled',
      '--internal-urls',
      INTERNAL_URLS,
      '--block-external-urls',
      '--tray',
      'true',
      '--app-version',
      version,
      '--identifier',
      identifier,
      '--overwrite',
      ...forwardFlag('-p', platformValue),
      ...forwardFlag('--platform', platformValue),
      ...forwardFlag('-a'),
      ...forwardFlag('--arch'),
      ...forwardFlag('--bundle-targets'),
    ];

const t0 = Date.now();
try {
  execFileSync(process.execPath, [CLI, ...args], {
    cwd: root,
    stdio: 'inherit',
    timeout: 3600000,
  });
  console.log(`LZ BUILD EXIT=0 elapsed=${Math.round((Date.now() - t0) / 1000)}s`);
} catch (e) {
  console.log(`LZ BUILD FAILED status=${e.status} elapsed=${Math.round((Date.now() - t0) / 1000)}s`);
  process.exit(1);
}
