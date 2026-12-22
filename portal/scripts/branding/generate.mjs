#!/usr/bin/env node
/**
 * HELIX Origin complete branding kit generator.
 *
 * Usage:
 *   node generate.mjs <repoName|repoDir> [--engine auto|magick|wasm|gdi] [--spec path]
 *       [--only logo,banners,social,avatars,dmg,icons,dropins,readme]
 *       [--variant dark|light|both]
 *
 * Targeted generation: --only restricts the run to the named sections
 * (default: all). Dependencies are auto-included with a log note
 * (dropins needs logo+social; icons needs the dark logo), so a targeted
 * run never crashes on a missing intermediate. --variant restricts the
 * per-variant asset loop (default: both). The spec opt-ins still govern:
 * dmg requires spec.dmg, icon bundles require spec.iconBundles.
 *
 * Brand specs live with the toolkit — `specs/<repoName>.json` next to this
 * script — never inside the target repo, so the toolkit stays a single
 * portable tool for every project. A bare name resolves the repo as
 * `<org>/repos/<repoName>` relative to this file (org root = two levels
 * up); an existing directory path is used directly. `--spec` overrides
 * the spec location explicitly. Each spec also declares `brandingDir`
 * (the repo's `.github/branding` folder, relative to this toolkit); the
 * generator derives the target repo from it and refuses any CLI target
 * that resolves elsewhere, so kits cannot land in the wrong repo.
 *
 * Writes the **complete** kit into the toolkit's own staging area
 * (`out/<repoName>/.github/branding/`); only on successful completion is
 * the finished kit copied into the repo's branding folder — a failed or
 * interrupted run never touches external repos. `--no-copy` stops after
 * staging. Kit contents:
 *
 *   - logos/banners/social cards/avatars/dmg backgrounds in both variants (-dark/-light)
 *   - canonical drop-ins (.github/social-preview.png, logo/favicon.ico)
 *   - platform icon bundles under icons/:
 *       windows/  icon.ico (+ PNG)          — single dark variant; OS
 *                                            light/dark switching is the
 *                                            host app's resource layer
 *                                            (e.g. a Windows resource DLL),
 *                                            not the ICO's problem
 *       macos/    icon.icns + .iconset PNGs (full-bleed master)
 *       linux/    png/ set + scalable SVG + hicolor theme layout
 *       ios/      AppIcon.appiconset (full-bleed, opaque)
 *       android/  legacy + round launchers, adaptive-icon foreground /
 *                 background / monochrome layers per density, Play icon
 *       web/      favicon PNGs, apple-touch-icon, PWA + maskable icons
 *
 * Engine policy: an installed ImageMagick first, then @imagemagick/magick-wasm,
 * then System.Drawing (final fallback). No system paths are hardcoded —
 * everything derives from this file's location, the repo argument, or PATH.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VARIANTS, bannerScene, socialScene, avatarScene, dmgScene,
  fullBleedScene, discScene, glyphScene, backgroundScene,
  logoAt, paletteOf,
} from './src/scene.mjs';
import { sceneToSvg } from './src/render-svg.mjs';
import { rasterize, resizePngSquare, buildIcoBuffer, buildIcnsBuffer } from './src/engines.mjs';

const log = (msg) => process.stdout.write(`[branding] ${msg}\n`);

const PNG_SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];

const BANNERS = [
  { file: 'readme-banner-1280x320', width: 1280, height: 320 },
  { file: 'twitter-x-header-1500x500', width: 1500, height: 500 },
  { file: 'linkedin-banner-1584x396', width: 1584, height: 396 },
  { file: 'discord-banner-960x540', width: 960, height: 540 },
  { file: 'youtube-banner-2560x1440', width: 2560, height: 1440 },
];

const SOCIALS = [
  { file: 'github-social-preview-1280x640', width: 1280, height: 640 },
  { file: 'og-card-1200x630', width: 1200, height: 630 },
  { file: 'twitter-card-1200x675', width: 1200, height: 675 },
];

// macOS .iconset slots: [pixel size, file name]
const MACOS_ICONSET = [
  [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'],
  [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
  [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'],
  [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
  [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
];

// iOS AppIcon.appiconset slots: [file name, pixel size]
const IOS_SLOTS = [
  ['Icon-App-20x20@1x.png', 20], ['Icon-App-20x20@2x.png', 40], ['Icon-App-20x20@3x.png', 60],
  ['Icon-App-29x29@1x.png', 29], ['Icon-App-29x29@2x.png', 58], ['Icon-App-29x29@3x.png', 87],
  ['Icon-App-40x40@1x.png', 40], ['Icon-App-40x40@2x.png', 80], ['Icon-App-40x40@3x.png', 120],
  ['Icon-App-60x60@2x.png', 120], ['Icon-App-60x60@3x.png', 180],
  ['Icon-App-1024x1024@1x.png', 1024],
];

// Android densities: legacy launcher 48dp, adaptive canvas 108dp.
const ANDROID_LEGACY = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const ANDROID_ADAPTIVE = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

function parseArgs(argv) {
  const args = [...argv];
  const noCopyIdx = args.indexOf('--no-copy');
  const noCopy = noCopyIdx !== -1;
  if (noCopy) args.splice(noCopyIdx, 1);
  const take = (flag) => {
    const i = args.indexOf(flag);
    return i === -1 ? null : args.splice(i, 2)[1];
  };
  const engine = take('--engine') ?? 'auto';
  const specOverride = take('--spec');
  const onlyRaw = take('--only');
  const variantRaw = take('--variant') ?? 'both';
  const target = args[0] ?? null;
  if (!target) {
    process.stderr.write('usage: node generate.mjs <repoName|repoDir> [--engine auto|magick|wasm|gdi] [--spec path] [--only section,...] [--variant dark|light|both]\n');
    process.exit(2);
  }

  const ALL_SECTIONS = ['logo', 'banners', 'social', 'avatars', 'dmg', 'icons', 'dropins', 'readme'];
  const SECTION_ALIASES = { logos: 'logo', banner: 'banners', socials: 'social', avatar: 'avatars', icon: 'icons' };
  let sections;
  if (onlyRaw) {
    sections = new Set();
    for (const part of onlyRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      const name = SECTION_ALIASES[part] ?? part;
      if (!ALL_SECTIONS.includes(name)) {
        process.stderr.write(`[branding] ERROR: unknown --only section "${part}" (valid: ${ALL_SECTIONS.join(', ')})\n`);
        process.exit(2);
      }
      sections.add(name);
      if (part === 'socials') sections.add('avatars');
    }
  } else {
    sections = new Set(ALL_SECTIONS);
  }
  if (!['dark', 'light', 'both'].includes(variantRaw)) {
    process.stderr.write(`[branding] ERROR: --variant must be dark, light, or both (got "${variantRaw}")\n`);
    process.exit(2);
  }
  const variants = variantRaw === 'both' ? [...VARIANTS] : [variantRaw];

  // Dependency resolution: targeted sections pull in what they consume.
  const need = (section, why) => {
    if (!sections.has(section)) {
      sections.add(section);
      process.stdout.write(`[branding] note: --only auto-includes "${section}" (${why})\n`);
    }
  };
  if (sections.has('dropins')) {
    need('logo', 'drop-ins copy the dark favicon.ico');
    need('social', 'drop-ins copy the dark GitHub social preview');
  }
  if (sections.has('icons')) need('logo', 'icon bundles copy the dark logo PNG/SVG set');
  if ((sections.has('dropins') || sections.has('icons')) && !variants.includes('dark')) {
    variants.push('dark');
    process.stdout.write('[branding] note: --variant auto-includes "dark" (drop-ins/icon bundles are dark-canonical)\n');
  }
  const toolkitDir = path.dirname(fileURLToPath(import.meta.url));
  // Abbreviation fetch: a bare target matching a spec's `abbreviation`
  // (case-insensitive) resolves that spec, so projects can be fetched by
  // shorthand (e.g. DDCM, LZL, R34VP) instead of full name or slug.
  const defaultSpecPath = path.join(toolkitDir, 'specs', `${path.basename(target)}.json`);
  let specByAbbreviation = false;
  let specPath = specOverride ? path.resolve(specOverride) : defaultSpecPath;
  if (!specOverride && !fs.existsSync(defaultSpecPath)) {
    const specsDir = path.join(toolkitDir, 'specs');
    if (fs.existsSync(specsDir)) {
      const wanted = path.basename(target).toLowerCase();
      for (const f of fs.readdirSync(specsDir).filter((f) => f.endsWith('.json'))) {
        try {
          const s = JSON.parse(fs.readFileSync(path.join(specsDir, f), 'utf8'));
          if (s.abbreviation && s.abbreviation.toLowerCase() === wanted) {
            specPath = path.join(specsDir, f);
            specByAbbreviation = true;
            break;
          }
        } catch { /* skip unreadable spec */ }
      }
    }
  }
  return { target, toolkitDir, specPath, engine, noCopy, sections, variants, specByAbbreviation };
}

function loadSpec(specPath) {
  if (!fs.existsSync(specPath)) {
    throw new Error(`missing brand spec: ${specPath} (specs live in the toolkit's specs/ folder, or pass --spec)`);
  }
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  for (const key of ['name', 'tagline', 'footer', 'logoOps']) {
    if (!spec[key]) throw new Error(`brand spec: "${key}" is required`);
  }
  for (const variant of VARIANTS) {
    if (!spec.logoOps[variant]) throw new Error(`brand spec: logoOps.${variant} is required`);
  }
  // Raster `image` ops (official artwork with no vector form): resolve
  // `src` (relative to the spec file) to an embedded data URI so every
  // scene renderer sees a self-contained op.
  for (const variant of VARIANTS) {
    for (const op of spec.logoOps[variant]) {
      if (op.op === 'image' && op.src && !op.dataUri) {
        const file = path.resolve(path.dirname(specPath), op.src);
        if (!fs.existsSync(file)) throw new Error(`brand spec: image op src not found: ${file}`);
        op.file = file;
        op.dataUri = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
      }
    }
  }
  return spec;
}

const mkdirp = (p) => fs.mkdirSync(p, { recursive: true });
const copy = (src, dst) => {
  mkdirp(path.dirname(dst));
  fs.copyFileSync(src, dst);
};

async function main() {
  const { target, toolkitDir, specPath, engine, noCopy, sections, variants, specByAbbreviation } = parseArgs(process.argv.slice(2));
  const spec = loadSpec(specPath);

  // brandingDir guard: each spec declares its repo's branding folder as a
  // path relative to this toolkit. The repo derives from it, and the CLI
  // target must resolve to that same repo — otherwise we refuse to run,
  // so a kit can never be generated into the wrong project.
  const specBrandingDir = spec.brandingDir ? path.resolve(toolkitDir, spec.brandingDir) : null;
  const derivedRepoDir = specBrandingDir ? path.resolve(specBrandingDir, '..', '..') : null;
  const targetIsPath = fs.existsSync(target) && fs.statSync(target).isDirectory();
  const targetRepoDir = targetIsPath
    ? path.resolve(target)
    : [
        path.resolve(toolkitDir, '..', '..', 'repos', target),
        // Hub-copy layout: portal/scripts/branding inside the hub repo,
        // which itself lives under the org repos/ tree (4 levels up).
        path.resolve(toolkitDir, '..', '..', '..', '..', '..', 'repos', target),
      ].find((p) => fs.existsSync(p)) ?? path.resolve(toolkitDir, '..', '..', 'repos', target);
  let repoDir;
  if (derivedRepoDir) {
    if (specByAbbreviation) {
      log(`note: target "${target}" resolved by abbreviation via spec "${spec.name}"`);
    } else if (path.resolve(targetRepoDir) !== path.resolve(derivedRepoDir)) {
      throw new Error(
        `brandingDir mismatch: spec "${spec.name}" targets ${derivedRepoDir} but the argument resolved to ${targetRepoDir} — refusing to generate into the wrong repo`
      );
    }
    repoDir = derivedRepoDir;
  } else {
    repoDir = targetRepoDir;
    log(`note: spec "${spec.name}" has no brandingDir — deriving repo from the argument`);
  }
  if (!fs.existsSync(repoDir)) throw new Error(`repo not found: ${repoDir}`);
  const repoName = path.basename(repoDir);
  if (spec.name !== repoName) {
    log(`note: spec name "${spec.name}" != repo folder "${repoName}"`);
  }
  const finalKit = specBrandingDir ?? path.join(repoDir, '.github', 'branding');
  // Stage everything inside the toolkit first; the repo is only touched
  // by the copy at the end, after a fully successful generation.
  const stageRoot = path.join(toolkitDir, 'out', repoName);
  fs.rmSync(stageRoot, { recursive: true, force: true });
  const kit = path.join(stageRoot, '.github', 'branding');
  const logoDir = path.join(kit, 'logo');
  const pngDir = path.join(logoDir, 'png');
  const bannerDir = path.join(kit, 'banners');
  const socialDir = path.join(kit, 'social');
  const iconsDir = path.join(kit, 'icons');
  const dmgDir = path.join(kit, 'dmg');
  for (const d of [pngDir, bannerDir, socialDir, dmgDir]) mkdirp(d);

  // Single-variant logos (spec.logoVariant === 'single') carry no
  // variant suffix at all — there is no light/dark pair for the mark.
  const logoDarkSuffix = spec.logoVariant === 'single' ? '' : '-dark';
  const darkPng = (size) => path.join(pngDir, `${spec.name}-${size}x${size}${logoDarkSuffix}.png`);

  log(`targeted sections: ${[...sections].join(', ')} | variants: ${variants.join(', ')}`);

  // ── 1. variant assets: logo, banners, social cards, avatars ───────────
  for (const variant of variants) {
    const suffix = `-${variant}`;
    log(`── ${variant} variant ──`);

    if (sections.has('logo') && !(spec.logoVariant === 'single' && variant === 'light')) {
    const logoSuffix = spec.logoVariant === 'single' ? '' : suffix;
    fs.writeFileSync(
      path.join(logoDir, `${spec.name}-logo${logoSuffix}.svg`),
      sceneToSvg({ w: 512, h: 512, ops: logoAt(512, 0, 0, spec.logoOps[variant]) })
    );
    const master = path.join(logoDir, `${spec.name}-master${logoSuffix}.png`);
    await rasterize(avatarScene(1024, spec, variant), master, engine);
    for (const size of PNG_SIZES) {
      await resizePngSquare(master, path.join(pngDir, `${spec.name}-${size}x${size}${logoSuffix}.png`), size, engine);
    }
    const frames = ICO_SIZES.map((size) => ({
      size,
      data: fs.readFileSync(path.join(pngDir, `${spec.name}-${size}x${size}${logoSuffix}.png`)),
    }));
    const ico = buildIcoBuffer(frames);
    fs.writeFileSync(path.join(logoDir, `${spec.name}${logoSuffix}.ico`), ico);
    fs.writeFileSync(path.join(logoDir, `favicon${logoSuffix}.ico`), ico);
    }
    if (sections.has('logo') && spec.logoVariant === 'single' && variant === 'light') {
      log('⊘ light logo skipped (spec.logoVariant: single — no light/dark pair for the raster mark)');
    }

    if (sections.has('banners')) for (const t of BANNERS) {
      await rasterize(bannerScene(t.width, t.height, spec, variant), path.join(bannerDir, `${t.file}${suffix}.png`), engine);
    }
    if (sections.has('social')) for (const t of SOCIALS) {
      await rasterize(socialScene(t.width, t.height, spec, variant), path.join(socialDir, `${t.file}${suffix}.png`), engine);
    }
    if (sections.has('avatars')) for (const size of [512, 1024]) {
      await rasterize(avatarScene(size, spec, variant), path.join(socialDir, `avatar-${size}x${size}${suffix}.png`), engine);
    }
    // macOS DMG background (540×380 Finder window art; consumed by the
    // packager, wired in per app at packaging time). Electron apps only:
    // specs opt in with `"dmg": true` — other projects don't ship DMGs.
    if (sections.has('dmg') && spec.dmg === true) {
      await rasterize(dmgScene(540, 380, spec, variant), path.join(dmgDir, `dmg-background${suffix}.png`), engine);
    } else if (sections.has('dmg') && spec.dmg !== true) {
      log(`⊘ ${variant} dmg skipped (spec.dmg not true)`);
    }
  }
  log('✓ logo / banner / social / dmg variants');

  // ── 2. canonical dark drop-ins ─────────────────────────────────────────
  if (sections.has('dropins')) {
    copy(path.join(socialDir, 'github-social-preview-1280x640-dark.png'), path.join(stageRoot, '.github', 'social-preview.png'));
    if (logoDarkSuffix !== '') copy(path.join(logoDir, `favicon${logoDarkSuffix}.ico`), path.join(logoDir, 'favicon.ico'));
    log('✓ drop-ins (.github/social-preview.png, logo/favicon.ico)');
  } else {
    log('⊘ drop-ins skipped (not in --only sections)');
  }

  // ── 3. platform icon bundles (canonical dark; see header note on ICO) ──
  // Packaged apps only (Electron installers consume these): specs opt in
  // with `"iconBundles": true`. Script repos ship no installers and do
  // not need OS icon bundles — logos/banners/socials above still ship.
  if (!sections.has('icons')) {
    log('⊘ platform icon bundles skipped (not in --only sections)');
  } else if (spec.iconBundles !== true) {
    log('⊘ platform icon bundles skipped (spec.iconBundles not true)');
  } else {
  const fullMaster = path.join(iconsDir, 'fullbleed-master-1024.png');
  mkdirp(path.dirname(fullMaster));
  await rasterize(fullBleedScene(1024, spec, 'dark'), fullMaster, engine);

  // Windows: .ico + 256 PNG (drop into build/icons/ for Electron/NSIS).
  copy(path.join(logoDir, `favicon${logoDarkSuffix}.ico`), path.join(iconsDir, 'windows', 'icon.ico'));
  copy(darkPng(256), path.join(iconsDir, 'windows', 'icon.png'));
  log('✓ icons/windows');

  // macOS: .iconset PNGs (from the full-bleed master) + assembled .icns.
  const iconsetDir = path.join(iconsDir, 'macos', 'icon.iconset');
  mkdirp(iconsetDir);
  for (const [size, file] of MACOS_ICONSET) {
    await resizePngSquare(fullMaster, path.join(iconsetDir, file), size, engine);
  }
  const icnsEntries = [16, 32, 64, 128, 256, 512, 1024].map((size) => ({
    size,
    data: fs.readFileSync(path.join(iconsetDir, MACOS_ICONSET.find(([s]) => s === size)[1])),
  }));
  fs.writeFileSync(path.join(iconsDir, 'macos', 'icon.icns'), buildIcnsBuffer(icnsEntries));
  log('✓ icons/macos (icon.icns + icon.iconset)');

  // Linux: electron-builder png/ layout + scalable SVG + hicolor theme.
  for (const size of LINUX_SIZES) {
    copy(darkPng(size), path.join(iconsDir, 'linux', 'png', `${size}x${size}.png`));
    copy(darkPng(size), path.join(iconsDir, 'linux', 'hicolor', `${size}x${size}`, 'apps', `${spec.name}.png`));
  }
  const darkSvg = path.join(logoDir, `${spec.name}-logo${logoDarkSuffix}.svg`);
  copy(darkSvg, path.join(iconsDir, 'linux', 'scalable', `${spec.name}.svg`));
  copy(darkSvg, path.join(iconsDir, 'linux', 'hicolor', 'scalable', 'apps', `${spec.name}.svg`));
  log('✓ icons/linux (png/ + scalable + hicolor)');

  // iOS: AppIcon.appiconset from the opaque full-bleed master + Contents.json.
  const appiconDir = path.join(iconsDir, 'ios', 'AppIcon.appiconset');
  mkdirp(appiconDir);
  const iosImages = [];
  for (const [file, px] of IOS_SLOTS) {
    await resizePngSquare(fullMaster, path.join(appiconDir, file), px, engine);
    const m = file.match(/^Icon-App-(\d+x\d+)@(\dx)\.png$/);
    iosImages.push({ filename: file, idiom: 'universal', platform: 'ios', size: m[1], scale: m[2] });
  }
  fs.writeFileSync(
    path.join(appiconDir, 'Contents.json'),
    JSON.stringify({ images: iosImages, info: { author: 'xcode', version: 1 } }, null, 2) + '\n'
  );
  log('✓ icons/ios (AppIcon.appiconset)');

  // Android: legacy/round launchers + adaptive layers (fg/bg/monochrome)
  // per density, adaptive-icon XML, background color fallback, Play icon.
  const androidRes = path.join(iconsDir, 'android', 'res');
  mkdirp(path.join(iconsDir, 'android'));
  const discMaster = path.join(iconsDir, 'android', '.disc-master-1024.png');
  const fgMaster = path.join(iconsDir, 'android', '.foreground-master-432.png');
  const monoMaster = path.join(iconsDir, 'android', '.monochrome-master-432.png');
  const bgMaster = path.join(iconsDir, 'android', '.background-master-432.png');
  await rasterize(discScene(1024, spec, 'dark'), discMaster, engine);
  await rasterize(glyphScene(432, spec, 'dark', { fit: 0.61 }), fgMaster, engine);
  await rasterize(glyphScene(432, spec, 'dark', { fit: 0.61, monochrome: true }), monoMaster, engine);
  await rasterize(backgroundScene(432, spec, 'dark'), bgMaster, engine);
  for (const [density, px] of Object.entries(ANDROID_LEGACY)) {
    const dir = path.join(androidRes, `mipmap-${density}`);
    await resizePngSquare(fullMaster, path.join(dir, 'ic_launcher.png'), px, engine);
    await resizePngSquare(discMaster, path.join(dir, 'ic_launcher_round.png'), px, engine);
  }
  for (const [density, px] of Object.entries(ANDROID_ADAPTIVE)) {
    const dir = path.join(androidRes, `mipmap-${density}`);
    await resizePngSquare(fgMaster, path.join(dir, 'ic_launcher_foreground.png'), px, engine);
    await resizePngSquare(monoMaster, path.join(dir, 'ic_launcher_monochrome.png'), px, engine);
    await resizePngSquare(bgMaster, path.join(dir, 'ic_launcher_background.png'), px, engine);
  }
  for (const f of [discMaster, fgMaster, monoMaster, bgMaster]) fs.rmSync(f, { force: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
`;
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    const p = path.join(androidRes, 'mipmap-anydpi-v26', name);
    mkdirp(path.dirname(p));
    fs.writeFileSync(p, adaptiveXml);
  }
  const bgColor = paletteOf(spec, 'dark').tileTo;
  const valuesDir = path.join(androidRes, 'values');
  mkdirp(valuesDir);
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${bgColor}</color>\n</resources>\n`
  );
  await resizePngSquare(fullMaster, path.join(iconsDir, 'android', 'play-store-512x512.png'), 512, engine);
  log('✓ icons/android (legacy/round/adaptive/monochrome + play-store)');

  // Web: favicons, apple-touch-icon, PWA any-purpose + maskable.
  const webDir = path.join(iconsDir, 'web');
  copy(darkPng(16), path.join(webDir, 'favicon-16x16.png'));
  copy(darkPng(32), path.join(webDir, 'favicon-32x32.png'));
  copy(darkPng(180), path.join(webDir, 'apple-touch-icon.png'));
  copy(darkPng(192), path.join(webDir, 'android-chrome-192x192.png'));
  copy(darkPng(512), path.join(webDir, 'android-chrome-512x512.png'));
  await rasterize(glyphScene(512, spec, 'dark', { fit: 0.72, bg: true }), path.join(webDir, 'maskable-icon-512x512.png'), engine);
  log('✓ icons/web (favicon/apple-touch/PWA/maskable)');
  } // end iconBundles

  // ── 4. generated kit README ────────────────────────────────────────────
  if (sections.has('readme')) {
    fs.writeFileSync(path.join(kit, 'README.md'), kitReadme(spec));
    if (!sections.has('banners')) log('note: kit README references banners/ assets that were not generated in this targeted run');
  } else {
    log('⊘ kit README skipped (not in --only sections)');
  }

  // ── 5. copy the finished kit into the repo (only now do we touch it) ──
  if (noCopy) {
    log(`staged only (--no-copy) → ${stageRoot}`);
  } else {
    mkdirp(path.dirname(finalKit));
    fs.cpSync(kit, finalKit, { recursive: true });
    const stagedSocial = path.join(stageRoot, '.github', 'social-preview.png');
    if (fs.existsSync(stagedSocial)) {
      fs.copyFileSync(stagedSocial, path.join(path.dirname(finalKit), 'social-preview.png'));
    } else {
      log('note: no drop-in social preview generated in this targeted run — existing repo social-preview.png untouched');
    }
    log(`copied → ${finalKit}`);
  }
  log(`done → staging ${stageRoot}`);
}

function kitReadme(spec) {
  const paletteTable = (variant, rows) => {
    const p = paletteOf(spec, variant);
    const body = rows
      .map(([name, key, role]) => `| ${name} | \`${p[key]}\` | ${role} |`)
      .join('\n');
    return `### ${variant} variant\n\n| Name | Hex | Role |\n| --- | --- | --- |\n${body}`;
  };
  const paletteGuide = [
    paletteTable('dark', [
      ['Deep Space', 'tileTo', 'Dark tile background & badge label color'],
      ['Elevated Card', 'tileFrom', 'Tile gradient start & card surface'],
      ['Backdrop Start', 'bgFrom', 'Banner/card backdrop gradient start'],
      ['Backdrop End', 'bgTo', 'Banner/card backdrop gradient end'],
      ['Helix Sky', 'accent', 'Primary accent'],
      ['Helix Indigo', 'accent2', 'Secondary accent'],
      ['Helix Crimson', 'accent3', 'Flagship accent & footer'],
      ['Passing Mint', 'mint', 'Feature strip & passing indicators'],
      ['Light Ink', 'text', 'Headings & primary text'],
      ['Muted Slate', 'muted', 'Secondary text'],
    ]),
    paletteTable('light', [
      ['Paper', 'bgFrom', 'Light backdrop gradient start'],
      ['Mist', 'bgTo', 'Light backdrop gradient end'],
      ['White Tile', 'tileFrom', 'Tile gradient start'],
      ['Fog', 'tileTo', 'Tile gradient end'],
      ['Helix Sky', 'accent', 'Primary accent'],
      ['Helix Indigo', 'accent2', 'Secondary accent'],
      ['Crimson Deep', 'accent3', 'Flagship accent (deepened for light surfaces)'],
      ['Mint Deep', 'mint', 'Feature strip (deepened for light surfaces)'],
      ['Ink', 'text', 'Headings & primary text'],
      ['Slate', 'muted', 'Secondary text'],
    ]),
  ].join('\n\n');

  const iconBundlesSection = spec.iconBundles === true ? `### 4. Platform Icon Bundles (\`icons/\`)

Canonical **dark** bundle set (plus \`icons/fullbleed-master-1024.png\`, the opaque full-bleed source for macOS/iOS/Android). \`.ico\` files are dark-only by design: an ICO cannot reliably follow the OS light/dark setting, so system-aware switching belongs to the host app's resource layer (Windows resource DLL, macOS asset catalogs, Android values-night, …) — projects wire the matching generated variant in at packaging time. When the spec's logo is a raster \`image\` op, bundle icons are stamped from the raster at each icon's geometry (never vectorized) and logo/icon files are single-variant with no light/dark pair (spec \`logoVariant: 'single'\`); banner/social backdrops still ship true dark/light variants.

| Bundle | Contents | Wire into |
| --- | --- | --- |
| \`icons/windows/\` | \`icon.ico\` (16–256), \`icon.png\` (256) | Tauri bundle icons (\`src-tauri/icons/icon.ico\`), NSIS/MSI installer icons; Electron \`build/icons/\` for legacy apps |
| \`icons/macos/\` | \`icon.icns\` + \`icon.iconset/\` (16–1024) | Tauri bundle icons (\`src-tauri/icons/icon.icns\`); Electron \`build/icons/icon.icns\` for legacy apps |
| \`icons/linux/\` | \`png/{N}x{N}.png\` (16–512), \`scalable/${spec.name}.svg\`, \`hicolor/\` theme layout | Tauri bundle icons + Linux desktop entries; Electron \`build/icons/png\` for legacy apps |
| \`icons/ios/\` | \`AppIcon.appiconset/\` + \`Contents.json\` (20–1024, opaque) | Xcode asset catalogs (Tauri/Capacitor/Electron-mobile shells) |
| \`icons/android/\` | \`res/mipmap-{mdpi..xxxhdpi}/\`: legacy \`ic_launcher.png\`, \`ic_launcher_round.png\`, adaptive \`ic_launcher_foreground/background/monochrome.png\` (108dp canvases) + \`mipmap-anydpi-v26\` XML + \`values\` color; \`play-store-512x512.png\` | Tauri Android host (\`src-tauri/gen/android/app/src/main/res/\`) or \`android/app/src/main/res/\` |
| \`icons/web/\` | \`favicon-16/32\`, \`apple-touch-icon.png\` (180), \`android-chrome-192/512\`, \`maskable-icon-512x512.png\` | Portal \`theme/\` favicons, PWA manifests |

` : '';
const installerArtSection = spec.dmg === true ? `### 5. Installer Art (\`dmg/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Wire into |
| --- | --- | --- |
| \`dmg-background-{dark,light}.png\` | \`540 x 380\` | macOS DMG Finder window background (reference art; Tauri's stock DMG layout is the default) |` : '';

  return `# ${spec.name} — Brand Kit

Official branding assets for **${spec.name}** by **HELIX Origin**.

![${spec.name} Banner](banners/readme-banner-1280x320-dark.png)

${spec.logoVariant === 'single' ? 'Banners and social cards ship in **two variants** — \`-dark\` and \`-light\` — for dark and light surfaces. The logo/icon set is **single-variant**: the mark has no light/dark pair, so logo files carry no variant suffix. The drop-in files \`.github/social-preview.png\` and \`logo/favicon.ico\` are the dark variant.' : 'Every image ships in **two variants** — \`-dark\` and \`-light\` — for dark and light surfaces (the project portals select by theme). The drop-in files \`.github/social-preview.png\` and \`logo/favicon.ico\` are the dark variant.'}

Social cards are **brand-only** (mark + feature panel) — no UI screenshots,
version numbers, or account claims, so they never go stale.

## Color Palette

${paletteGuide}

## Asset Inventory

### 1. Logos & Icons (\`logo/\`)

| File | Format / Sizes | Best Used For |
| --- | --- | --- |
| \`logo/${spec.name}-logo${spec.logoVariant === 'single' ? '' : '-{dark,light}'}.svg\` | Scalable SVG (\`512x512\` viewBox) | Docs favicons, web headers, embeds |
| \`logo/${spec.name}-master${spec.logoVariant === 'single' ? '' : '-{dark,light}'}.png\` | Lossless PNG (\`1024x1024\`) | Print, high-DPI press assets |
| \`logo/${spec.name}${spec.logoVariant === 'single' ? '' : '-{dark,light}'}.ico\`, \`logo/favicon${spec.logoVariant === 'single' ? '' : '{,-light}'}.ico\` | Multi-frame ICO (\`16\`–\`256\` px) | Windows shortcuts, browser favicons |
| \`logo/png/${spec.name}-{N}x{N}${spec.logoVariant === 'single' ? '' : '-{dark,light}'}.png\` | \`16\`, \`24\`, \`32\`, \`48\`, \`64\`, \`128\`, \`180\`, \`192\`, \`256\`, \`512\`, \`1024\` px | App icons, Apple touch icon, web manifests |

### 2. Platform Banners (\`banners/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| \`readme-banner-1280x320\` | \`1280 x 320\` | \`4:1\` | GitHub README hero header |
| \`twitter-x-header-1500x500\` | \`1500 x 500\` | \`3:1\` | X / Twitter header |
| \`linkedin-banner-1584x396\` | \`1584 x 396\` | \`4:1\` | LinkedIn cover banner |
| \`discord-banner-960x540\` | \`960 x 540\` | \`16:9\` | Discord community banner |
| \`youtube-banner-2560x1440\` | \`2560 x 1440\` | \`16:9\` | YouTube channel / showcase art |

### 3. Social Previews & Avatars (\`social/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| \`github-social-preview-1280x640\` | \`1280 x 640\` | \`2:1\` | GitHub repository social preview *(dark copy also at \`.github/social-preview.png\`)* |
| \`og-card-1200x630\` | \`1200 x 630\` | \`1.91:1\` | OpenGraph (\`og:image\`), Discord embeds, LinkedIn |
| \`twitter-card-1200x675\` | \`1200 x 675\` | \`16:9\` | X / Twitter \`summary_large_image\` share card |
| \`avatar-512x512\` & \`avatar-1024x1024\` | \`512 x 512\`, \`1024 x 1024\` | \`1:1\` | Circular-safe social & press avatars |

${iconBundlesSection}${installerArtSection}
`;
}

main().catch((err) => {
  process.stderr.write(`[branding] ERROR: ${err?.message ?? err}\n`);
  process.exit(1);
});
