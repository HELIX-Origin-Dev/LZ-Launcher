/**
 * Engine selection — ImageMagick primary, WASM portable, GDI+ final.
 *
 *   1. `magick` — an installed ImageMagick CLI (best fidelity: rsvg SVG,
 *      pango/freetype text, real gradients)
 *   2. `wasm`   — @imagemagick/magick-wasm (no install, portable)
 *   3. `gdi`    — System.Drawing via PowerShell (Windows final fallback,
 *      kept because GDI+ genuinely renders some things better)
 *
 * Select explicitly with --engine, or let `detectEngine()` probe in that
 * order. Commands are spawned by name (PATH resolution) — no hardcoded
 * system paths anywhere in this toolkit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

import { sceneToSvg } from './render-svg.mjs';

const log = (msg) => process.stdout.write(`[branding] ${msg}\n`);

export function detectEngine(prefer = 'auto') {
  if (prefer !== 'auto') return prefer;
  const probe = spawnSync('magick', ['-version'], { stdio: 'ignore' });
  if (probe.status === 0) return 'magick';
  // WASM needs Node only — probe lazily at first use; assume availability
  // here and let the tier throw into the next fallback if it cannot load.
  return process.platform === 'win32' ? 'wasm-or-gdi' : 'wasm';
}

/** Force-resolve 'wasm-or-gdi' by actually trying the wasm tier once. */
async function resolveEngine(engine) {
  if (engine !== 'wasm-or-gdi') return engine;
  try {
    await import('./render-wasm.mjs').then((m) => m.sceneToPng({ w: 1, h: 1, ops: [] }));
    return 'wasm';
  } catch {
    log('wasm tier unavailable — falling back to System.Drawing');
    return 'gdi';
  }
}

/**
 * Rasterize a scene to a PNG file with the chosen engine (auto-falls
 * through the tiers on failure).
 */
export async function rasterize(scene, outPath, engine = 'auto') {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tiers = [];
  const chosen = await resolveEngine(detectEngine(engine));
  if (chosen === 'magick') tiers.push('magick');
  if (chosen === 'wasm') tiers.push('wasm');
  if (chosen === 'gdi') tiers.push('gdi');
  // Always allow the remaining tiers to backstop a hard failure.
  for (const extra of ['magick', 'wasm', 'gdi']) {
    if (engine === 'auto' && !tiers.includes(extra)) tiers.push(extra);
  }

  let lastErr = null;
  for (const tier of tiers) {
    try {
      if (tier === 'magick') {
        const svgPath = outPath.replace(/\.png$/, '.tmp.svg');
        fs.writeFileSync(svgPath, sceneToSvg(scene));
        try {
          execFileSync('magick', ['-background', 'none', svgPath, outPath], { stdio: 'inherit' });
        } finally {
          fs.rmSync(svgPath, { force: true });
        }
        // Raster `image` ops (official artwork with no vector form) are
        // stamped onto the rasterized scene at their final geometry —
        // SVG <image> embedding is not reliably rendered by every
        // ImageMagick SVG delegate, and the raster must never be
        // converted/vectorized. The stamped result is identical to
        // embedding for square sources.
        for (const op of scene.ops) {
          if (op.op !== 'image' || !op.file) continue;
          const w = Math.max(1, Math.round(op.w));
          const h = Math.max(1, Math.round(op.h));
          // Force truecolor first: scenes whose only color op is the
          // raster image rasterize to gray+alpha PNGs, and compositing
          // into a gray base downgrades the stamp to grayscale.
          const srgbPath = outPath.replace(/\.png$/, '.srgb.png');
          execFileSync('magick', [outPath, `PNG32:${srgbPath}`], { stdio: 'inherit' });
          execFileSync('magick', [
            srgbPath,
            '(', op.file, '-resize', `${w}x${h}!`, ')',
            '-geometry', `+${Math.round(op.x)}+${Math.round(op.y)}`,
            '-composite', `PNG32:${outPath}`,
          ], { stdio: 'inherit' });
          fs.rmSync(srgbPath, { force: true });
        }
      } else if (tier === 'wasm') {
        const wasm = await import('./render-wasm.mjs');
        fs.writeFileSync(outPath, await wasm.sceneToPng(scene));
      } else {
        const gdi = await import('./render-gdi.mjs');
        gdi.sceneToPngFile(scene, outPath);
      }
      log(`${tier} → ${path.basename(outPath)} (${scene.w}x${scene.h})`);
      return tier;
    } catch (err) {
      lastErr = err;
      log(`tier "${tier}" failed: ${err?.message ?? err}`);
    }
  }
  throw lastErr ?? new Error('no rendering engine available');
}

/** Resize a PNG to an exact square size (icon set generation). */
export async function resizePngSquare(srcPath, outPath, size, engine = 'auto') {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const chosen = await resolveEngine(detectEngine(engine));
  if (chosen === 'magick') {
    execFileSync('magick', [srcPath, '-resize', `${size}x${size}`, outPath], { stdio: 'inherit' });
    return;
  }
  if (chosen === 'wasm') {
    const wasm = await import('./render-wasm.mjs');
    fs.writeFileSync(outPath, await wasm.resizePngSquare(fs.readFileSync(srcPath), size));
    return;
  }
  const gdi = await import('./render-gdi.mjs');
  gdi.resizePngSquareFile(srcPath, outPath, size);
}

/** Assemble a multi-frame ICO from PNG buffers (pure Node, engine-free). */
export function buildIcoBuffer(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngEntries.length, 4);
  let offset = 6 + pngEntries.length * 16;
  const dirs = [];
  const datas = [];
  for (const { size, data } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    dirs.push(entry);
    datas.push(data);
  }
  return Buffer.concat([header, ...dirs, ...datas]);
}

/**
 * Assemble a macOS .icns from PNG entries (pure Node, engine-free).
 * Types follow the standard iconset slots:
 *   icp4 16×16 · icp5 32×32 · icp6 64×64 · icp7 128×128
 *   ic08 256×256 · ic09 512×512 · ic10 1024×1024
 */
const ICNS_TYPES = new Map([
  [16, 'icp4'], [32, 'icp5'], [64, 'icp6'], [128, 'icp7'],
  [256, 'ic08'], [512, 'ic09'], [1024, 'ic10'],
]);

export function buildIcnsBuffer(pngEntries) {
  const chunks = [];
  let total = 8;
  for (const { size, data } of pngEntries) {
    const type = ICNS_TYPES.get(size);
    if (!type) throw new Error(`no icns OSType for ${size}px`);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    chunks.push(head, data);
    total += 8 + data.length;
  }
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(total, 4);
  return Buffer.concat([header, ...chunks]);
}
