/**
 * WASM renderer — scene ops → PNG bytes via @imagemagick/magick-wasm.
 *
 * The portable middle tier: no ImageMagick install, no OS APIs. The wasm
 * build has no SVG delegate, so scenes are drawn with `Drawables`
 * primitives. Circles/arcs become dense polygons, gradients become
 * interpolated bands and glows become stacked translucent rings — same art,
 * plainer plumbing. Everything resolves relative to this file or the
 * installed package: no system paths, fully relocatable.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fetchGoogleFont } from './fonts.mjs';

let runtime = null;
let fontBytes = null;

/** Conventional per-OS font directories (platform conventions, not machine paths). */
function fontDirs() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return [process.env.WINDIR ? path.join(process.env.WINDIR, 'Fonts') : null].filter(Boolean);
  }
  if (process.platform === 'darwin') {
    return ['/System/Library/Fonts', '/Library/Fonts', path.join(home, 'Library', 'Fonts')];
  }
  return [
    process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, 'fonts') : null,
    path.join(home, '.local', 'share', 'fonts'),
    path.join(home, '.fonts'),
    '/usr/share/fonts',
    '/usr/local/share/fonts',
  ].filter(Boolean);
}

function findFontFile() {
  const preferred = ['segoeui', 'dejavu sans', 'liberation sans', 'arial', 'helvetica', 'noto sans'];
  const found = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(ttf|otf)$/i.test(e.name)) found.push(p);
    }
  };
  for (const d of fontDirs()) walk(d, 0);
  return (
    preferred.map((name) => found.find((f) => path.basename(f).toLowerCase().includes(name))).find(Boolean) ??
    found[0] ??
    null
  );
}

async function init() {
  if (runtime) return runtime;
  const magick = await import('@imagemagick/magick-wasm');
  const require = createRequire(import.meta.url);
  // Resolve via the package entry point (dist/index.js) — the exports map
  // blocks require.resolve('<pkg>/package.json').
  const entry = require.resolve('@imagemagick/magick-wasm');
  const arch = process.arch === 'ia32' ? 'x86' : 'x64';
  const wasm = fs.readFileSync(path.join(path.dirname(entry), arch, 'magick.wasm'));
  // The generic initializer binds the wrong Emscripten runtime on x64 —
  // always use the arch-specific entry.
  await magick.initializeImageMagickx64(wasm);
  // The wasm build ships no fonts; register the host's UI font (Segoe UI on
  // Windows, a sans fallback elsewhere) so text ops render at this tier.
  // With no system font available, fetch one from Google Fonts in-memory
  // (no files stored) and register it under the same family name.
  try {
    const fontFile = findFontFile();
    fontBytes = fontFile ? fs.readFileSync(fontFile) : await fetchGoogleFont('Inter', 400);
    magick.Magick.addFont('Segoe UI', fontBytes);
  } catch {
    fontBytes = null;
    // No font available — text ops will throw and the engine selector will
    // fall through to the next tier.
  }
  runtime = magick;
  return magick;
}

function circlePath(magick, cx, cy, r, a0, a1, close = true) {
  const { PathMoveToAbs, PathLineToAbs } = magick;
  const steps = Math.max(24, Math.round((128 * Math.abs(a1 - a0)) / 360));
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return [
    new PathMoveToAbs(pts[0][0], pts[0][1]),
    ...pts.slice(1).map(([x, y]) => new PathLineToAbs(x, y)),
    ...(close && a1 - a0 < 360 ? [new PathLineToAbs(pts[0][0], pts[0][1])] : []),
  ];
}

function mix(from, to, t) {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [r1, g1, b1] = p(from);
  const [r2, g2, b2] = p(to);
  const h = (n) => Math.round(n).toString(16).padStart(2, '0');
  return `#${h(r1 + (r2 - r1) * t)}${h(g1 + (g2 - g1) * t)}${h(b1 + (b2 - b1) * t)}`;
}

function pointsPath(magick, points, close = true) {
  const { PathMoveToAbs, PathLineToAbs } = magick;
  return [
    new PathMoveToAbs(points[0][0], points[0][1]),
    ...points.slice(1).map(([x, y]) => new PathLineToAbs(x, y)),
    ...(close ? [new PathLineToAbs(points[0][0], points[0][1])] : []),
  ];
}

function ellipsePath(magick, cx, cy, rx, ry, a0 = 0, a1 = 360) {
  const pts = [];
  const steps = Math.max(24, Math.round((128 * Math.abs(a1 - a0)) / 360));
  for (let i = 0; i <= steps; i += 1) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pointsPath(magick, pts, a1 - a0 >= 360);
}

function roundedRectPoints(x, y, w, h, r) {
  const pts = [];
  const corners = [
    [x + w - r, y + r, -90, 0],
    [x + w - r, y + h - r, 0, 90],
    [x + r, y + h - r, 90, 180],
    [x + r, y + r, 180, 270],
  ];
  for (const [ccx, ccy, a0, a1] of corners) {
    for (let i = 0; i <= 8; i += 1) {
      const a = ((a0 + ((a1 - a0) * i) / 8) * Math.PI) / 180;
      pts.push([ccx + r * Math.cos(a), ccy + r * Math.sin(a)]);
    }
  }
  return pts;
}

/** Solid best-approximation color for a possibly-gradient fill. */
function solidOf(op) {
  if (op.fillGrad) return op.fillGrad.from;
  if (op.fillFrom) return op.fillFrom;
  return op.fill ?? '#000000';
}

function applyOp(D, op, magick) {
  const { MagickColor, Percentage, PathMoveToAbs, PathLineToAbs } = magick;
  const col = (c) => new MagickColor(c);
  switch (op.op) {
    case 'bg': {
      // 192 interpolated bands left→right (brand gradients are shallow
      // sweeps; the angle is cosmetic at this tier).
      const bands = 192;
      for (let i = 0; i < bands; i += 1) {
        const x0 = (op.sceneW * i) / bands;
        const x1 = (op.sceneW * (i + 1)) / bands + 1;
        const c = mix(op.from, op.to, i / (bands - 1));
        // Mirror fill into stroke: Drawables state can leak a default
        // stroke into fills, which would outline every band.
        D.fillColor(col(c)).strokeColor(col('none')).rectangle(x0, 0, x1, op.sceneH);
      }
      return;
    }
    case 'glow': {
      const rings = 18;
      for (let i = rings; i >= 1; i -= 1) {
        const r = (op.r * i) / rings;
        D.fillColor(col(op.color))
          .strokeColor(col('none'))
          .fillOpacity(new Percentage(op.alpha * 100 / rings * 2.2))
          .path(circlePath(magick, op.cx, op.cy, r, 0, 360));
      }
      D.fillOpacity(new Percentage(100));
      return;
    }
    case 'dots': {
      D.fillColor(col(op.color)).strokeColor(col('none')).fillOpacity(new Percentage(op.alpha * 100));
      for (let x = op.spacing / 2; x < op.sceneW; x += op.spacing) {
        for (let y = op.spacing / 2; y < op.sceneH; y += op.spacing) {
          D.rectangle(x, y, x + op.size, y + op.size);
        }
      }
      D.fillOpacity(new Percentage(100));
      return;
    }
    case 'bar': {
      const bands = 64;
      for (let i = 0; i < bands; i += 1) {
        const x0 = (op.sceneW * i) / bands;
        const x1 = (op.sceneW * (i + 1)) / bands + 1;
        const c = mix(op.from, op.to ?? op.from, i / (bands - 1));
        D.fillColor(col(c)).strokeColor(col('none')).rectangle(x0, 0, x1, op.height);
      }
      return;
    }
    case 'rect': {
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(op.alpha * 100));
      D.fillColor(col(solidOf(op))).strokeColor(col('none')).rectangle(op.x, op.y, op.x + op.w, op.y + op.h);
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(100));
      return;
    }
    case 'tile': {
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(op.alpha * 100));
      D.fillColor(col(solidOf(op))).strokeColor(col('none')).roundRectangle(op.x, op.y, op.x + op.w, op.y + op.h, op.radius, op.radius);
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(100));
      const strokeColor = op.strokeFrom ?? op.stroke;
      if (strokeColor && op.sw) {
        // (no strokeOpacity in Drawables — strokes render opaque at this tier)
        D.fillOpacity(new Percentage(0)).strokeColor(col(strokeColor)).strokeWidth(op.sw)
          .path(pointsPath(magick, roundedRectPoints(op.x, op.y, op.w, op.h, op.radius), true))
          .strokeColor(col('none')).fillOpacity(new Percentage(100));
      }
      return;
    }
    case 'disc':
      D.fillColor(col(solidOf(op))).strokeColor(col('none')).path(ellipsePath(magick, op.cx, op.cy, op.r, op.r));
      return;
    case 'ellipse':
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(op.alpha * 100));
      D.fillColor(col(op.fill)).strokeColor(col('none')).path(ellipsePath(magick, op.cx, op.cy, op.rx, op.ry));
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(100));
      return;
    case 'poly': {
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(op.alpha * 100));
      D.fillColor(col(solidOf(op))).strokeColor(col('none')).path(pointsPath(magick, op.points, true));
      if (op.alpha !== undefined) D.fillOpacity(new Percentage(100));
      if (op.stroke && op.sw) {
        D.fillOpacity(new Percentage(0)).strokeColor(col(op.stroke)).strokeWidth(op.sw)
          .path(pointsPath(magick, op.points, true)).strokeColor(col('none')).fillOpacity(new Percentage(100));
      }
      return;
    }
    case 'polyline': {
      // (stroke alpha approximated as opaque at this tier)
      D.fillOpacity(new Percentage(0)).strokeColor(col(op.stroke)).strokeWidth(op.sw ?? op.w ?? 1);
      for (let i = 1; i < op.points.length; i += 1) {
        D.line(op.points[i - 1][0], op.points[i - 1][1], op.points[i][0], op.points[i][1]);
      }
      D.strokeColor(col('none')).fillOpacity(new Percentage(100));
      return;
    }
    case 'line':
      // (stroke alpha approximated as opaque at this tier)
      D.fillOpacity(new Percentage(0)).strokeColor(col(op.stroke)).strokeWidth(op.sw ?? op.w ?? 1)
        .line(op.x1, op.y1, op.x2, op.y2).strokeColor(col('none')).fillOpacity(new Percentage(100));
      return;
    case 'ring':
    case 'arc': {
      const a0 = op.op === 'ring' ? 0 : op.a0;
      const a1 = op.op === 'ring' ? 360 : op.a1;
      D.fillOpacity(new Percentage(0))
        .strokeColor(col(op.stroke))
        .strokeWidth(op.w)
        .path(circlePath(magick, op.cx, op.cy, op.r, a0, a1, false))
        .strokeColor(col('none'))
        .fillOpacity(new Percentage(100));
      return;
    }
    case 'dot':
      D.fillColor(col(op.fill)).strokeColor(col('none')).path(circlePath(magick, op.cx, op.cy, op.r, 0, 360));
      return;
    case 'text': {
      const lines = op.lines ?? [op.content];
      const lh = op.lineHeight ?? op.size * 1.3;
      D.font(op.fontFamily ?? 'Segoe UI').fontPointSize(op.size).fillColor(col(op.color));
      if (op.parts) {
        // Single-line multi-tone segments (align: 'start'): advance by the
        // same per-char estimate used for centered alignment below.
        let px = op.x;
        for (const part of op.parts) {
          D.fillColor(col(part.color)).text(px, op.y, part.text);
          px += part.text.length * op.size * 0.52;
        }
        D.fillColor(col(op.color));
        return;
      }
      lines.forEach((line, i) => {
        let x = op.x;
        if (op.align === 'middle' || op.align === 'end') {
          const est = line.length * op.size * 0.52;
          x = op.align === 'middle' ? op.x - est / 2 : op.x - est;
        }
        D.text(x, op.y + i * lh, line);
      });
      return;
    }
    case 'image':
      throw new Error('image op requires the magick (SVG) engine — raster artwork cannot be drawn at this tier');
    default:
      throw new Error(`unknown scene op: ${op.op}`);
  }
}

/** Render a scene to PNG bytes (best-effort tier — errors bubble to the engine selector). */
export async function sceneToPng(scene) {
  const magick = await init();
  // Register any non-default profile families with the same font bytes.
  if (fontBytes) {
    const families = new Set(
      scene.ops.filter((o) => o.op === 'text').map((o) => o.fontFamily).filter(Boolean)
    );
    for (const fam of families) {
      if (fam !== 'Segoe UI') {
        try { magick.Magick.addFont(fam, fontBytes); } catch { /* best effort */ }
      }
    }
  }
  const { MagickImage, MagickColor, MagickFormat, Drawables } = magick;
  const img = MagickImage.create(new MagickColor('#00000000'), scene.w, scene.h);
  try {
    const D = new Drawables();
    D.strokeColor(new MagickColor('none')); // paths must fill only — no default outline strokes
    for (const op of scene.ops) {
      applyOp(D, { sceneW: scene.w, sceneH: scene.h, ...op }, magick);
    }
    D.draw(img);
    let bytes = null;
    img.write(MagickFormat.Png, (data) => {
      bytes = Buffer.from(data);
    });
    return bytes;
  } finally {
    img.dispose();
  }
}

/** Resize a PNG to an exact square size (icon set). */
export async function resizePngSquare(srcBytes, size) {
  const magick = await init();
  const { MagickImage, MagickFormat, FilterType } = magick;
  let out = null;
  magick.ImageMagick.read(srcBytes, (img) => {
    try {
      img.filterType = FilterType.Lanczos;
      img.resize(size, size);
      img.write(MagickFormat.Png, (data) => {
        out = Buffer.from(data);
      });
    } finally {
      img.dispose();
    }
  });
  return out;
}
