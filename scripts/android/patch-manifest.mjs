/**
 * Android manifest patcher (idempotent).
 *
 * Runs `tauri android init` when the generated project is absent, then
 * merges LZ Launcher's Android requirements into
 * gen/android/app/src/main/AndroidManifest.xml:
 *
 *   - INTERNET (present by default; ensured)
 *   - REQUEST_INSTALL_PACKAGES (in-app APK install prompt)
 *   - <queries> package visibility: MAIN/HOME + MAIN/LAUNCHER intents
 *     (active-launcher resolution + launchable-game visibility) and the
 *     known third-party home apps the hidden-apps menu targets
 *   - androidx FileProvider (${applicationId}.fileprovider) with
 *     res/xml/file_paths.xml covering app files/cache/external dirs,
 *     used by the APK install VIEW intent.
 *
 * Usage: node scripts/android/patch-manifest.mjs   (from repo root)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const manifestPath = path.join(repoRoot, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tauri', 'android', 'init'], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}
if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found after init: ${manifestPath}`);
}

let xml = fs.readFileSync(manifestPath, 'utf8');
const changed = [];

function ensure(anchorRegex, insertion, label) {
  if (anchorRegex.test(xml)) return;
  const m = xml.match(anchorRegex);
  if (!m) throw new Error(`manifest anchor not found for ${label}`);
  xml = xml.slice(0, m.index) + insertion + xml.slice(m.index);
  changed.push(label);
}

const manifestOpen = /<manifest[^>]*>/;
if (!manifestOpen.test(xml)) throw new Error('manifest element not found');
const afterManifest = () => {
  const m = xml.match(manifestOpen);
  return m.index + m[0].length;
};

// Permissions right after <manifest ...>.
{
  let insert = '';
  if (!xml.includes('android.permission.INTERNET')) {
    insert += '\n    <uses-permission android:name="android.permission.INTERNET" />';
  }
  if (!xml.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    insert += '\n    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />';
  }
  if (insert) {
    const at = afterManifest();
    xml = xml.slice(0, at) + insert + xml.slice(at);
    changed.push('uses-permission');
  }
}

// <queries> before <application>.
const KNOWN_LAUNCHER_PACKAGES = [
  'ginlemon.flowerfree',
  'ginlemon.flowerpro',
  'ginlemon.flower',
  'com.teslacoilsw.launcher',
  'app.lawnchair',
  'app.lawnchair.play',
  'app.lawnchair.nightly',
  'ch.deletescape.lawnchair.plah',
  'bitpit.launcher',
  'com.microsoft.launcher',
  'com.actionlauncher.playstore',
  'projekt.launcher',
  'com.mi.android.globallauncher',
  'com.ss.launcher2',
  'ru.execbit.aiolauncher',
  'de.mm20.launcher2.release',
  'com.sec.android.app.launcher',
  'com.oneplus.launcher',
  'net.oneplus.launcher',
  'com.oppo.launcher',
  'com.miui.home',
  'com.google.android.apps.nexuslauncher',
];
if (!/<queries[\s>]/.test(xml)) {
  const queries = [
    '    <queries>',
    '        <intent>',
    '            <action android:name="android.intent.action.MAIN" />',
    '            <category android:name="android.intent.category.HOME" />',
    '        </intent>',
    '        <intent>',
    '            <action android:name="android.intent.action.MAIN" />',
    '            <category android:name="android.intent.category.LAUNCHER" />',
    '        </intent>',
    ...KNOWN_LAUNCHER_PACKAGES.map((p) => `        <package android:name="${p}" />`),
    '    </queries>',
    '',
  ].join('\n');
  const at = xml.indexOf('<application');
  if (at < 0) throw new Error('<application> not found in manifest');
  xml = xml.slice(0, at) + queries + xml.slice(at);
  changed.push('queries');
}

// FileProvider inside <application> (before </application>).
if (!xml.includes('androidx.core.content.FileProvider')) {
  const provider = [
    '        <provider',
    '            android:name="androidx.core.content.FileProvider"',
    '            android:authorities="${applicationId}.fileprovider"',
    '            android:exported="false"',
    '            android:grantUriPermissions="true">',
    '            <meta-data',
    '                android:name="android.support.FILE_PROVIDER_PATHS"',
    '                android:resource="@xml/file_paths" />',
    '        </provider>',
    '',
  ].join('\n');
  const at = xml.indexOf('</application>');
  if (at < 0) throw new Error('</application> not found in manifest');
  xml = xml.slice(0, at) + provider + xml.slice(at);
  changed.push('fileprovider');
}

fs.writeFileSync(manifestPath, xml);

// res/xml/file_paths.xml (app files/cache/external coverage for APK installs).
const xmlDir = path.join(repoRoot, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const filePathsPath = path.join(xmlDir, 'file_paths.xml');
const filePaths = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="files" path="." />
    <cache-path name="cache" path="." />
    <external-files-path name="external_files" path="." />
    <external-cache-path name="external_cache" path="." />
</paths>
`;
if (!fs.existsSync(filePathsPath) || fs.readFileSync(filePathsPath, 'utf8') !== filePaths) {
  fs.writeFileSync(filePathsPath, filePaths);
  changed.push('file_paths.xml');
}

console.log(changed.length ? `manifest patched: ${changed.join(', ')}` : 'manifest already up to date');
