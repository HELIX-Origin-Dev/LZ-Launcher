/**
 * Brand scene model — the shared art description every renderer consumes.
 *
 * A scene is `{ w, h, ops: [...] }`. Ops are plain data, so the same design
 * renders through any engine:
 *
 *   render-svg.mjs   → SVG, rasterized by an installed ImageMagick (primary)
 *   render-wasm.mjs  → Drawables primitives via @imagemagick/magick-wasm
 *   render-gdi.mjs   → System.Drawing script (final fallback)
 *
 * Design lives here (org house style) and in the per-repo brand spec
 * (mark ops, copy, features) — nobody hand-rolls drawing code per engine.
 *
 * Design systems are **per-project profiles**, not a global stylesheet:
 * every brand spec selects a named profile (plus optional overrides) and
 * carries its own mark, copy, palette and features. The toolkit ships
 * profile presets — `helix-origin` (the org's own detailed style: gradient
 * frame, feature-panel social cards) and `minimal` (centered, quiet) —
 * but a spec without a profile is an error: there is no implicit global
 * style that would make every project look the same.
 *
 * Op types (tag + params):
 *   bg      { from, to, angle }                 full-bleed linear gradient
 *   glow    { cx, cy, r, color, alpha }         soft radial glow
 *   dots    { spacing, color, alpha, size }     faint dot grid
 *   bar     { from, to, height }                top accent hairline
 *   rect    { x, y, w, h, fill|fillFrom/fillTo/fillAngle, alpha? }
 *   tile    { x, y, w, h, radius, fill|fillFrom.., alpha?, stroke?, sw?,
 *             strokeFrom/strokeMid/strokeTo }   rounded rect (frame/panel/pill)
 *   disc    { cx, cy, r, fill|fillFrom/fillTo/fillAngle }  filled circle
 *   ellipse { cx, cy, rx, ry, fill, alpha? }
 *   ring    { cx, cy, r, stroke, w }            circle outline
 *   arc     { cx, cy, r, a0, a1, stroke, w }    arc outline (deg, y-down)
 *   dot     { cx, cy, r, fill }
 *   poly    { points:[[x,y]..], fill|fillGrad:{from,to,angle}, alpha?,
 *             stroke?, sw? }                    filled polygon (faceted art)
 *   polyline{ points:[[x,y]..], stroke, sw, alpha? }
 *   line    { x1, y1, x2, y2, stroke, sw, alpha? }
 *   text    { x, y, size, weight, color, align, content|lines, letterSpacing? }
 *                                               (y = baseline)
 *
 * Logo marks are authored in a 128×128 design space; `logoOps` in a brand
 * spec is `[tileFrame, ...glyphOps]` so platform variants (full-bleed,
 * adaptive-icon foreground, monochrome) can reuse the glyph alone.
 */

export const PALETTES = {
  dark: {
    bgFrom: '#0A0B12',
    bgTo: '#140D18',
    tileFrom: '#131627',
    tileTo: '#090B12',
    accent: '#38BDF8',
    accent2: '#818CF8',
    accent3: '#F43F5E',
    text: '#F8FAFC',
    muted: '#B6BECE',
    footer: '#F43F5E',
    mint: '#86EFAC',
    roseSoft: '#FDA4AF',
    slate: '#94A3B8',
  },
  light: {
    bgFrom: '#F8FAFC',
    bgTo: '#E2E8F0',
    tileFrom: '#FFFFFF',
    tileTo: '#E2E8F0',
    accent: '#38BDF8',
    accent2: '#818CF8',
    accent3: '#E11D48',
    text: '#090B12',
    muted: '#475569',
    footer: '#E11D48',
    mint: '#16A34A',
    roseSoft: '#E11D48',
    slate: '#64748B',
  },
};

export const VARIANTS = ['dark', 'light'];

/** The org frame gradient (master border standard), as tile stroke stops. */
export const FRAME_STROKE = { strokeFrom: '#38BDF8', strokeMid: '#818CF8', strokeTo: '#F43F5E', sw: 3.5 };

export function paletteOf(spec, variant) {
  return { ...PALETTES[variant], ...(spec?.palettes?.[variant] ?? {}) };
}

// ── per-project design profiles ──────────────────────────────────────────
// A spec selects one by name (`"profile": "helix-origin"` or
// `"profile": { "name": "helix-origin", ...overrides }`). Profiles are
// presets shipped with the toolkit; `helix-origin` is the org's own style,
// not a global default — a spec with no (or an unknown) profile fails.

export const PROFILES = {
  'helix-origin': {
    fontFamily: 'Segoe UI',
    bannerLayout: 'stacked',
    socialLayout: 'split-panel',
    backdrop: { glows: true, dots: true, bar: true },
    showOrgPill: true,
    showStrip: true,
  },
  minimal: {
    fontFamily: 'Segoe UI',
    bannerLayout: 'stacked',
    socialLayout: 'centered',
    backdrop: { glows: false, dots: false, bar: false },
    showOrgPill: false,
    showStrip: false,
  },
};

export function profileOf(spec) {
  const raw = spec?.profile;
  const name = typeof raw === 'string' ? raw : raw?.name;
  if (!name || !(name in PROFILES)) {
    throw new Error(
      `brand spec: "profile" must name a toolkit profile (${Object.keys(PROFILES).join(', ')}); got ${JSON.stringify(raw ?? null)}`
    );
  }
  const overrides = typeof raw === 'object' ? raw : {};
  const base = PROFILES[name];
  return {
    ...base,
    ...overrides,
    backdrop: { ...base.backdrop, ...(overrides.backdrop ?? {}) },
  };
}

/** Stamp the profile font family onto text ops that don't carry their own. */
function withFont(ops, prof) {
  return ops.map((o) => (o.op === 'text' ? { fontFamily: prof.fontFamily, ...o } : o));
}

function logoOpsOf(spec, variant) {
  return spec?.logoOps?.[variant] ?? spec?.logoOps?.dark ?? LOGO_OPS;
}

/** Glyph ops only (everything after the tile frame op). */
export function glyphOpsOf(spec, variant) {
  const ops = logoOpsOf(spec, variant);
  return ops.length && ops[0].op === 'tile' ? ops.slice(1) : ops;
}

function glyphBoxOf(spec) {
  return spec?.glyphBox ?? { x: 16, y: 24, w: 96, h: 76 };
}

/** Scale ops: numeric geometry keys scale, point lists scale + translate. */
export function scaleOps(ops, scale, ox = 0, oy = 0) {
  const KEYS = ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'w', 'h', 'size', 'radius', 'cx', 'cy', 'r', 'rx', 'ry', 'sw', 'height', 'letterSpacing'];
  return ops.map((o) => {
    const n = { ...o };
    for (const k of KEYS) {
      if (typeof n[k] === 'number') n[k] = n[k] * scale;
    }
    if (typeof n.x === 'number') n.x += ox;
    if (typeof n.y === 'number') n.y += oy;
    if (typeof n.cx === 'number') n.cx += ox;
    if (typeof n.cy === 'number') n.cy += oy;
    if (typeof n.x1 === 'number') n.x1 += ox;
    if (typeof n.y1 === 'number') n.y1 += oy;
    if (typeof n.x2 === 'number') n.x2 += ox;
    if (typeof n.y2 === 'number') n.y2 += oy;
    if (Array.isArray(n.points)) {
      n.points = n.points.map(([px, py]) => [px * scale + ox, py * scale + oy]);
    }
    return n;
  });
}

/**
 * Fit ops authored against `srcBox` into `dstBox` (contain, centered).
 * Used to place the glyph in platform icon canvases (safe zones etc.).
 */
export function fitOpsToBox(ops, srcBox, dstBox) {
  const s = Math.min(dstBox.w / srcBox.w, dstBox.h / srcBox.h);
  const dx = dstBox.x + (dstBox.w - srcBox.w * s) / 2 - srcBox.x * s;
  const dy = dstBox.y + (dstBox.h - srcBox.h * s) / 2 - srcBox.y * s;
  return scaleOps(ops, s, dx, dy);
}

/** The repo's mark (frame + glyph) inside a square of `size` at (x, y). */
export function logoAt(size, x = 0, y = 0, ops = LOGO_OPS) {
  return scaleOps(ops, size / 128, x, y);
}

// ── reference mark (dark): faceted isometric VM cube with orbit ──────────
// Detailed, not minimal — gradient facets, terminal/check details, orbit
// swoosh with satellite. Real repos carry their own ops in brand.json.
export const LOGO_OPS = [
  { op: 'tile', x: 5, y: 5, w: 118, h: 118, radius: 27.5, fillFrom: '#131627', fillTo: '#090B12', fillAngle: 45, ...FRAME_STROKE },
  { op: 'polyline', points: [[16, 64], [22.4, 51], [40, 41.5], [64, 38], [88, 41.5], [105.6, 51], [112, 64]], stroke: '#38BDF8', sw: 3, alpha: 0.85 },
  { op: 'polyline', points: [[112, 64], [109.1, 72.9], [94.9, 83.9], [64, 90], [33.1, 83.9], [18.9, 72.9], [16, 64]], stroke: '#38BDF8', sw: 3, alpha: 0.55 },
  { op: 'ellipse', cx: 64, cy: 100, rx: 30, ry: 6, fill: '#000000', alpha: 0.22 },
  { op: 'poly', points: [[64, 26], [94, 43], [64, 60], [34, 43]], fillGrad: { from: '#38BDF8', to: '#818CF8', angle: 45 } },
  { op: 'poly', points: [[34, 43], [64, 60], [64, 96], [34, 79]], fillGrad: { from: '#818CF8', to: '#6366F1', angle: 90 } },
  { op: 'poly', points: [[64, 60], [94, 43], [94, 79], [64, 96]], fillGrad: { from: '#818CF8', to: '#F43F5E', angle: 90 } },
  { op: 'poly', points: [[64, 60], [94, 79], [64, 96]], fill: '#FFFFFF', alpha: 0.06 },
  { op: 'poly', points: [[34, 43], [64, 96], [34, 79]], fill: '#FFFFFF', alpha: 0.05 },
  { op: 'dot', cx: 52, cy: 40, r: 2.2, fill: '#FFFFFF' },
  { op: 'dot', cx: 64, cy: 46, r: 2.2, fill: '#FFFFFF' },
  { op: 'dot', cx: 76, cy: 40, r: 2.2, fill: '#FFFFFF' },
  { op: 'line', x1: 64, y1: 60, x2: 64, y2: 96, stroke: '#FFFFFF', sw: 1.5, alpha: 0.28 },
  { op: 'polyline', points: [[34, 43], [64, 26], [94, 43]], stroke: '#FFFFFF', sw: 2, alpha: 0.8 },
  { op: 'polyline', points: [[44, 68], [52, 75], [44, 82]], stroke: '#FFFFFF', sw: 3, alpha: 0.95 },
  { op: 'line', x1: 56, y1: 82, x2: 60, y2: 82, stroke: '#FFFFFF', sw: 3, alpha: 0.95 },
  { op: 'polyline', points: [[72, 68], [79, 76], [90, 62]], stroke: '#FFFFFF', sw: 3, alpha: 0.95 },
  { op: 'dot', cx: 105.6, cy: 51, r: 4, fill: '#F43F5E' },
  { op: 'dot', cx: 105.6, cy: 51, r: 1.8, fill: '#FFFFFF' },
];

// ── backdrop (house banner/card atmosphere) ──────────────────────────────

function backdrop(w, _h, spec, variant, u, oy = 0) {
  const p = paletteOf(spec, variant);
  const prof = profileOf(spec);
  const dark = variant === 'dark';
  const ops = [{ op: 'bg', from: p.bgFrom, to: p.bgTo, angle: 25 }];
  if (prof.backdrop.glows) {
    ops.push(
      { op: 'glow', cx: 220 * u, cy: oy + 240 * u, r: 340 * u, color: p.accent3, alpha: dark ? 0.2 : 0.3 },
      { op: 'glow', cx: w - 220 * u, cy: oy + 170 * u, r: 325 * u, color: p.accent, alpha: dark ? 0.12 : 0.2 }
    );
  }
  if (prof.backdrop.dots) {
    ops.push({
      op: 'dots', spacing: 32 * u, color: dark ? '#FFFFFF' : '#090B12',
      alpha: dark ? 0.07 : 0.06, size: Math.max(1, 1.5 * u),
    });
  }
  return ops;
}

function topBar(spec, variant, u) {
  if (!profileOf(spec).backdrop.bar) return [];
  const p = paletteOf(spec, variant);
  return [{ op: 'bar', from: p.accent3, to: '#FB7185', height: Math.max(2, 5 * u) }];
}

/**
 * Banner (README header, X, LinkedIn, Discord, YouTube). Layouts come from
 * the project profile: `stacked` (centered mark/name/tagline/footer) or
 * `left` (mark left, text block beside it).
 */
export function bannerScene(w, h, spec, variant = 'dark') {
  const u = h / 320;
  const p = paletteOf(spec, variant);
  const prof = profileOf(spec);
  const ops = [...backdrop(w, h, spec, variant, u), ...topBar(spec, variant, u)];
  const title = spec.bannerTitle ?? spec.name;

  if (prof.bannerLayout === 'left') {
    const logoSize = 84 * u;
    const lx = 48 * u;
    const tx = lx + logoSize + 32 * u;
    ops.push(
      ...logoAt(logoSize, lx, (h - logoSize) / 2, logoOpsOf(spec, variant)),
      {
        op: 'text', x: tx, y: h / 2 - 2 * u, size: 34 * u, weight: 'bold',
        color: p.text, align: 'start', content: title,
      },
      {
        op: 'text', x: tx, y: h / 2 + 30 * u, size: 14.5 * u, weight: 'normal',
        color: p.muted, align: 'start', content: spec.tagline,
      },
      {
        op: 'text', x: tx, y: h / 2 + 62 * u, size: 10.5 * u, weight: 'bold',
        color: p.footer, align: 'start', content: spec.footer,
      }
    );
  } else {
    ops.push(
      ...logoAt(84 * u, (w - 84 * u) / 2, 40 * u, logoOpsOf(spec, variant)),
      {
        op: 'text', x: w / 2, y: 172 * u, size: 34 * u, weight: 'bold',
        color: p.text, align: 'middle', content: title,
      },
      {
        op: 'text', x: w / 2, y: 211 * u, size: 14.5 * u, weight: 'normal',
        color: p.muted, align: 'middle', content: spec.tagline,
      },
      {
        op: 'text', x: w / 2, y: 250 * u, size: 10.5 * u, weight: 'bold',
        color: p.footer, align: 'middle', content: spec.footer,
      }
    );
  }
  return { w, h, ops: withFont(ops, prof) };
}

/**
 * macOS DMG background (540×380, the Finder window size the packager
 * uses): top accent bar, centered app name + drag instruction, the
 * drag arrow pointing at the Applications alias spot, and the
 * `HELIX Origin • <domain>` footer. Layout mirrors the reference
 * backgrounds the Electron apps already ship, parameterised per spec
 * (title from `bannerTitle`, footer domain from `domain`).
 */
export function dmgScene(w, h, spec, variant = 'dark') {
  const u = h / 380;
  const p = paletteOf(spec, variant);
  const prof = profileOf(spec);
  const ops = [...backdrop(w, h, spec, variant, u), ...topBar(spec, variant, u)];
  const title = spec.bannerTitle ?? spec.name;
  const footer = spec.domain ? `HELIX Origin • ${spec.domain}` : spec.footer;
  ops.push(
    {
      op: 'text', x: w / 2, y: 70 * u, size: 30 * u, weight: 'bold',
      color: p.text, align: 'middle', content: title,
    },
    {
      op: 'text', x: w / 2, y: 100 * u, size: 15 * u, weight: 'normal',
      color: p.muted, align: 'middle', content: `Drag ${title} into Applications to install`,
    },
    // drag arrow: shaft + chevron head, centered where the alias sits
    { op: 'line', x1: 214 * u, y1: 192 * u, x2: 306 * u, y2: 192 * u, stroke: p.accent3, sw: 5 * u },
    {
      op: 'polyline',
      points: [[306 * u, 181 * u], [323 * u, 192 * u], [306 * u, 203 * u]],
      stroke: p.accent3, sw: 5 * u,
    },
    {
      op: 'text', x: w / 2, y: 350 * u, size: 11.5 * u, weight: 'normal',
      color: p.slate, align: 'middle', content: footer,
    }
  );
  return { w, h, ops: withFont(ops, prof) };
}

function socialColors(variant) {
  return variant === 'dark'
    ? {
        orgFill: '#F43F5E', orgFillAlpha: 0.13, orgStrokeAlpha: 0.47, orgText: '#FDA4AF',
        title1: '#F8FAFC', title2: '#F43F5E', sub: '#B6BECE',
        pillBg: '#161926', pillBgAlpha: 1, pillStroke: '#94A3B8', pillStrokeAlpha: 0.31, pillText: '#E2E8F0',
        domain: '#94A3B8', panelFill: '#111420', panelFillAlpha: 0.92, panelStroke: '#F43F5E', panelStrokeAlpha: 0.39,
        head: '#FDA4AF', chipFill: '#FFFFFF', chipFillAlpha: 0.047, chipStroke: '#94A3B8', chipStrokeAlpha: 0.18,
        chipTitle: '#F8FAFC', chipSub: '#94A3B8', dot: '#F43F5E', strip: '#86EFAC', shadowAlpha: 0.1,
      }
    : {
        orgFill: '#FFFFFF', orgFillAlpha: 0.75, orgStrokeAlpha: 0.45, orgText: '#E11D48',
        title1: '#090B12', title2: '#E11D48', sub: '#475569',
        pillBg: '#FFFFFF', pillBgAlpha: 0.9, pillStroke: '#94A3B8', pillStrokeAlpha: 0.6, pillText: '#0F172A',
        domain: '#64748B', panelFill: '#FFFFFF', panelFillAlpha: 0.92, panelStroke: '#E11D48', panelStrokeAlpha: 0.4,
        head: '#E11D48', chipFill: '#0F172A', chipFillAlpha: 0.045, chipStroke: '#94A3B8', chipStrokeAlpha: 0.35,
        chipTitle: '#090B12', chipSub: '#64748B', dot: '#E11D48', strip: '#16A34A', shadowAlpha: 0.08,
      };
}

/**
 * Social card (GitHub preview, OpenGraph, X card) at the house 1280×640
 * reference layout, letterboxed into other aspect ratios. Brand-only —
 * no UI screenshots, by design (they go stale every UI iteration).
 */
export function socialScene(w, h, spec, variant = 'dark') {
  const u = w / 1280;
  const oy = (h - 640 * u) / 2;
  const X = (v) => v * u;
  const Y = (v) => oy + v * u;
  const S = (v) => v * u;
  const C = socialColors(variant);
  const prof = profileOf(spec);
  const ops = [...backdrop(w, h, spec, variant, u, oy), ...topBar(spec, variant, u)];

  if (prof.socialLayout === 'centered') {
    const logoSize = S(96);
    ops.push(...logoAt(logoSize, (w - logoSize) / 2, Y(84), logoOpsOf(spec, variant)));
    (spec.titleLines ?? [spec.name]).forEach((line, i) => {
      ops.push({
        op: 'text', x: w / 2, y: Y(244 + i * 62), size: S(42), weight: 'bold',
        color: i === 0 ? C.title1 : C.title2, align: 'middle', content: line,
      });
    });
    ops.push({
      op: 'text', x: w / 2, y: Y(340), size: S(15.5), weight: 'normal',
      color: C.sub, align: 'middle', lines: spec.socialLines ?? [spec.tagline], lineHeight: S(21),
    });
    ops.push({
      op: 'text', x: w / 2, y: Y(500), size: S(11.5), weight: 'bold',
      color: C.domain, align: 'middle', content: spec.domain ?? '',
    });
    if (prof.showStrip && spec.strip) {
      ops.push({
        op: 'text', x: w / 2, y: Y(540), size: S(10.5), weight: 'bold',
        color: C.strip, align: 'middle', content: spec.strip,
      });
    }
    return { w, h, ops: withFont(ops, prof) };
  }

  // top-left: small mark + HELIX ORIGIN pill
  ops.push(...logoAt(S(64), X(68), Y(72), logoOpsOf(spec, variant)));
  if (prof.showOrgPill !== false) {
    ops.push({
      op: 'tile', x: X(148), y: Y(86), w: S(154), h: S(34), radius: S(17),
      fill: C.orgFill, alpha: C.orgFillAlpha, stroke: C.orgFill, strokeAlpha: C.orgStrokeAlpha, sw: Math.max(0.6, S(1.2)),
    });
    ops.push({
      op: 'text', x: X(225), y: Y(86) + S(21), size: S(11), weight: 'bold',
      color: C.orgText, align: 'middle', content: 'HELIX ORIGIN',
    });
  }

  // two-tone title (first line ink, remaining lines accent). Short names
  // stay on one line (spec.titleOneLine) with the tone split at the
  // titleLines boundary instead of a line break.
  const titleLines = spec.titleLines ?? [spec.name];
  if (spec.titleOneLine && titleLines.length > 1) {
    ops.push({
      op: 'text', x: X(64), y: Y(194), size: S(42), weight: 'bold',
      align: 'start',
      parts: [
        { text: `${titleLines[0]} `, color: C.title1 },
        { text: titleLines.slice(1).join(' '), color: C.title2 },
      ],
    });
  } else {
    titleLines.forEach((line, i) => {
      ops.push({
        op: 'text', x: X(64), y: Y(194 + i * 62), size: S(42), weight: 'bold',
        color: i === 0 ? C.title1 : C.title2, align: 'start', content: line,
      });
    });
  }

  // wrapped description (pre-wrapped in the spec so every engine agrees)
  const lines = spec.socialLines ?? [spec.tagline];
  ops.push({
    op: 'text', x: X(68), y: Y(319), size: S(15.5), weight: 'normal',
    color: C.sub, align: 'start', lines, lineHeight: S(21),
  });

  // platform pills
  let px = 68;
  for (const label of spec.platforms ?? []) {
    const pw = label.length >= 7 ? 102 : 86;
    ops.push({
      op: 'tile', x: X(px), y: Y(440), w: S(pw), h: S(34), radius: S(10),
      fill: C.pillBg, alpha: C.pillBgAlpha, stroke: C.pillStroke, strokeAlpha: C.pillStrokeAlpha, sw: Math.max(0.6, S(1.1)),
    });
    ops.push({
      op: 'text', x: X(px + pw / 2), y: Y(440) + S(21), size: S(10.5), weight: 'bold',
      color: C.pillText, align: 'middle', content: label,
    });
    px += pw + 12;
  }

  // domain footer
  ops.push({
    op: 'text', x: X(68), y: Y(544), size: S(11.5), weight: 'bold',
    color: C.domain, align: 'start', content: spec.domain ?? '',
  });

  // right feature panel (split-panel layout only)
  const cardX = 592, cardY = 148, cardW = 620, cardH = 344;
  if (prof.socialLayout === 'split-panel') {
  for (let sIdx = 3; sIdx >= 1; sIdx -= 1) {
    ops.push({
      op: 'tile', x: X(cardX - sIdx * 3), y: Y(cardY + sIdx * 6), w: S(cardW + sIdx * 6), h: S(cardH + sIdx * 4),
      radius: S(20), fill: '#000000', alpha: C.shadowAlpha * (4 - sIdx) / 3,
    });
  }
  ops.push({
    op: 'tile', x: X(cardX), y: Y(cardY), w: S(cardW), h: S(cardH), radius: S(20),
    fill: C.panelFill, alpha: C.panelFillAlpha, stroke: C.panelStroke, strokeAlpha: C.panelStrokeAlpha, sw: Math.max(0.8, S(1.6)),
  });
  ops.push({
    op: 'text', x: X(cardX + 28), y: Y(cardY) + S(34), size: S(12), weight: 'bold',
    color: C.head, align: 'start', content: spec.panelTitle ?? '',
  });

  const features = spec.features ?? [];
  const chipW = 276, chipH = 76;
  features.forEach((f, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = cardX + 28 + col * (chipW + 16);
    const cy = cardY + 62 + row * (chipH + 14);
    ops.push({
      op: 'tile', x: X(cx), y: Y(cy), w: S(chipW), h: S(chipH), radius: S(12),
      fill: C.chipFill, alpha: C.chipFillAlpha, stroke: C.chipStroke, strokeAlpha: C.chipStrokeAlpha, sw: Math.max(0.6, S(1)),
    });
    ops.push({ op: 'dot', cx: X(cx + 23), cy: Y(cy) + S(27), r: S(5), fill: C.dot });
    ops.push({
      op: 'text', x: X(cx + 40), y: Y(cy) + S(24), size: S(15), weight: 'bold',
      color: C.chipTitle, align: 'start', content: f.title,
    });
    ops.push({
      op: 'text', x: X(cx + 40), y: Y(cy) + S(51), size: S(11), weight: 'normal',
      color: C.chipSub, align: 'start', content: f.sub,
    });
  });
  }

  if (prof.showStrip !== false && spec.strip) {
    ops.push({
      op: 'text', x: X(cardX + cardW / 2), y: Y(cardY + cardH + 36), size: S(10.5), weight: 'bold',
      color: C.strip, align: 'middle', content: spec.strip,
    });
  }

  return { w, h, ops: withFont(ops, prof) };
}

/** Avatar / master logo: frame + glyph filling the canvas (transparent corners). */
export function avatarScene(size, spec, variant = 'dark') {
  return { w: size, h: size, ops: [...logoAt(size, 0, 0, logoOpsOf(spec, variant))] };
}

export const iconScene = avatarScene;

function recolorMonochrome(ops) {
  // Themed icons are single-color silhouettes: keep structural shapes
  // (gradient faces, orbit strokes, satellite) in white and drop the
  // white detail overlays (they would merge into the silhouette).
  const out = [];
  for (const o of ops) {
    if (o.fill === '#FFFFFF' || o.stroke === '#FFFFFF') continue;
    if (o.op === 'ellipse') continue; // ground shadows have no mono form
    const n = { ...o };
    if (n.fillGrad) n.fillGrad = { from: '#FFFFFF', to: '#FFFFFF', angle: 0 };
    else if (n.fill) n.fill = '#FFFFFF';
    if (n.strokeFrom) { n.strokeFrom = '#FFFFFF'; delete n.strokeMid; delete n.strokeTo; }
    else if (n.stroke) n.stroke = '#FFFFFF';
    if (n.alpha !== undefined) n.alpha = 1;
    out.push(n);
  }
  return out;
}

/**
 * Glyph-only scene (transparent background unless `bg`): the mark fitted
 * into the central `fit` fraction of the canvas. Android adaptive-icon
 * foreground (fit ≈ 66/108), monochrome themed icons, maskable PWA tiles.
 */
export function glyphScene(size, spec, variant = 'dark', { fit = 0.62, monochrome = false, bg = false } = {}) {
  const p = paletteOf(spec, variant);
  let ops = glyphOpsOf(spec, variant);
  if (monochrome) ops = recolorMonochrome(ops);
  const box = glyphBoxOf(spec);
  const q = 128 * fit;
  const fitted = fitOpsToBox(ops, box, { x: (128 - q) / 2, y: (128 - q) / 2, w: q, h: q });
  const all = bg
    ? [{ op: 'rect', x: 0, y: 0, w: 128, h: 128, fillFrom: p.tileFrom, fillTo: p.tileTo, fillAngle: 45 }, ...fitted]
    : fitted;
  return { w: size, h: size, ops: scaleOps(all, size / 128) };
}

/**
 * Full-bleed icon scene: brand gradient fills the whole square (what
 * macOS/iOS/Android legacy launchers expect — the OS applies its own
 * masking), glyph centered. `fit` is the glyph fraction of the canvas.
 */
export function fullBleedScene(size, spec, variant = 'dark', fit = 0.72) {
  const p = paletteOf(spec, variant);
  const box = glyphBoxOf(spec);
  const q = 128 * fit;
  const fitted = fitOpsToBox(glyphOpsOf(spec, variant), box, { x: (128 - q) / 2, y: (128 - q) / 2, w: q, h: q });
  const ops = [
    { op: 'rect', x: 0, y: 0, w: 128, h: 128, fillFrom: p.tileFrom, fillTo: p.tileTo, fillAngle: 45 },
    ...fitted,
  ];
  return { w: size, h: size, ops: scaleOps(ops, size / 128) };
}

/** Round icon scene (Android legacy round): gradient disc + glyph. */
export function discScene(size, spec, variant = 'dark') {
  const p = paletteOf(spec, variant);
  const box = glyphBoxOf(spec);
  const q = 128 * 0.7;
  const fitted = fitOpsToBox(glyphOpsOf(spec, variant), box, { x: (128 - q) / 2, y: (128 - q) / 2, w: q, h: q });
  const ops = [
    { op: 'disc', cx: 64, cy: 64, r: 64, fillFrom: p.tileFrom, fillTo: p.tileTo, fillAngle: 45 },
    ...fitted,
  ];
  return { w: size, h: size, ops: scaleOps(ops, size / 128) };
}

/** Plain brand-gradient background (Android adaptive-icon background layer). */
export function backgroundScene(size, spec, variant = 'dark') {
  const p = paletteOf(spec, variant);
  return {
    w: size,
    h: size,
    ops: [{ op: 'rect', x: 0, y: 0, w: size, h: size, fillFrom: p.tileFrom, fillTo: p.tileTo, fillAngle: 45 }],
  };
}
