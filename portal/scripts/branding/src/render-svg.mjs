/**
 * SVG renderer — scene ops → an SVG document string.
 *
 * This is the primary art path: rasterized by an **installed ImageMagick**
 * (rsvg-quality text and gradients). The other renderers mirror this one
 * output-for-output; keep them in sync when adding op types.
 */

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const num = (n) => Math.round(n * 100) / 100;

function linearDef(defs, from, mid, to, angle) {
  const id = `g${defs.length}`;
  const rad = ((angle ?? 0) * Math.PI) / 180;
  const dx = Math.cos(rad) / 2;
  const dy = Math.sin(rad) / 2;
  const stops = mid
    ? `<stop offset="0" stop-color="${esc(from)}"/><stop offset="0.52" stop-color="${esc(mid)}"/><stop offset="1" stop-color="${esc(to)}"/>`
    : `<stop offset="0" stop-color="${esc(from)}"/><stop offset="1" stop-color="${esc(to)}"/>`;
  defs.push(
    `<linearGradient id="${id}" x1="${num(0.5 - dx)}" y1="${num(0.5 - dy)}" x2="${num(0.5 + dx)}" y2="${num(0.5 + dy)}">${stops}</linearGradient>`
  );
  return `url(#${id})`;
}

function fillPaint(op, defs) {
  if (op.fillGrad) return linearDef(defs, op.fillGrad.from, null, op.fillGrad.to, op.fillGrad.angle);
  if (op.fillFrom) return linearDef(defs, op.fillFrom, op.fillMid ?? null, op.fillTo, op.fillAngle);
  return esc(op.fill ?? '#000000');
}

function pointsAttr(points) {
  return points.map(([x, y]) => `${num(x)},${num(y)}`).join(' ');
}

const ALIGN = { start: 'start', middle: 'middle', end: 'end' };

function opSvg(op, defs, w, h) {
  switch (op.op) {
    case 'bg': {
      const paint = linearDef(defs, op.from, null, op.to, op.angle);
      return `<rect width="${w}" height="${h}" fill="${paint}"/>`;
    }
    case 'glow': {
      const id = `g${defs.length}`;
      defs.push(
        `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${esc(op.color)}" stop-opacity="${op.alpha}"/><stop offset="1" stop-color="${esc(op.color)}" stop-opacity="0"/></radialGradient>`
      );
      return `<circle cx="${num(op.cx)}" cy="${num(op.cy)}" r="${num(op.r)}" fill="url(#${id})"/>`;
    }
    case 'dots': {
      const parts = [];
      for (let x = op.spacing / 2; x < w; x += op.spacing) {
        for (let y = op.spacing / 2; y < h; y += op.spacing) {
          parts.push(
            `<rect x="${num(x)}" y="${num(y)}" width="${num(op.size)}" height="${num(op.size)}" fill="${esc(op.color)}" fill-opacity="${op.alpha}"/>`
          );
        }
      }
      return parts.join('');
    }
    case 'bar': {
      const paint = linearDef(defs, op.from, null, op.to, 0);
      return `<rect x="0" y="0" width="${w}" height="${num(op.height)}" fill="${paint}"/>`;
    }
    case 'rect': {
      const paint = fillPaint(op, defs);
      return `<rect x="${num(op.x)}" y="${num(op.y)}" width="${num(op.w)}" height="${num(op.h)}" fill="${paint}"${op.alpha !== undefined ? ` fill-opacity="${op.alpha}"` : ''}/>`;
    }
    case 'tile': {
      const paint = fillPaint(op, defs);
      let strokeAttrs = '';
      if (op.strokeFrom) {
        const sp = linearDef(defs, op.strokeFrom, op.strokeMid ?? null, op.strokeTo, 45);
        strokeAttrs = ` stroke="${sp}" stroke-width="${num(op.sw ?? 1)}"`;
      } else if (op.stroke) {
        strokeAttrs = ` stroke="${esc(op.stroke)}" stroke-width="${num(op.sw ?? 1)}"${op.strokeAlpha !== undefined ? ` stroke-opacity="${op.strokeAlpha}"` : ''}`;
      }
      return `<rect x="${num(op.x)}" y="${num(op.y)}" width="${num(op.w)}" height="${num(op.h)}" rx="${num(op.radius)}" fill="${paint}"${op.alpha !== undefined ? ` fill-opacity="${op.alpha}"` : ''}${strokeAttrs}/>`;
    }
    case 'disc': {
      const paint = fillPaint(op, defs);
      return `<circle cx="${num(op.cx)}" cy="${num(op.cy)}" r="${num(op.r)}" fill="${paint}"/>`;
    }
    case 'ellipse':
      return `<ellipse cx="${num(op.cx)}" cy="${num(op.cy)}" rx="${num(op.rx)}" ry="${num(op.ry)}" fill="${esc(op.fill)}"${op.alpha !== undefined ? ` fill-opacity="${op.alpha}"` : ''}/>`;
    case 'ring':
      return `<circle cx="${num(op.cx)}" cy="${num(op.cy)}" r="${num(op.r)}" fill="none" stroke="${esc(op.stroke)}" stroke-width="${num(op.w)}"/>`;
    case 'arc': {
      const pt = (a) => [op.cx + op.r * Math.cos((a * Math.PI) / 180), op.cy + op.r * Math.sin((a * Math.PI) / 180)];
      const [x0, y0] = pt(op.a0);
      const [x1, y1] = pt(op.a1);
      const large = Math.abs(op.a1 - op.a0) > 180 ? 1 : 0;
      const sweep = op.a1 >= op.a0 ? 1 : 0;
      return `<path d="M ${num(x0)} ${num(y0)} A ${num(op.r)} ${num(op.r)} 0 ${large} ${sweep} ${num(x1)} ${num(y1)}" fill="none" stroke="${esc(op.stroke)}" stroke-width="${num(op.w)}" stroke-linecap="round"/>`;
    }
    case 'dot':
      return `<circle cx="${num(op.cx)}" cy="${num(op.cy)}" r="${num(op.r)}" fill="${esc(op.fill)}"${op.alpha !== undefined ? ` fill-opacity="${op.alpha}"` : ''}/>`;
    case 'poly': {
      const paint = fillPaint(op, defs);
      const strokeAttrs = op.stroke ? ` stroke="${esc(op.stroke)}" stroke-width="${num(op.sw ?? 1)}" stroke-linejoin="round"` : '';
      return `<polygon points="${pointsAttr(op.points)}" fill="${paint}"${op.alpha !== undefined ? ` fill-opacity="${op.alpha}"` : ''}${strokeAttrs}/>`;
    }
    case 'polyline':
      return `<polyline points="${pointsAttr(op.points)}" fill="none" stroke="${esc(op.stroke)}" stroke-width="${num(op.sw ?? op.w ?? 1)}" stroke-linecap="round" stroke-linejoin="round"${op.alpha !== undefined ? ` stroke-opacity="${op.alpha}"` : ''}/>`;
    case 'line':
      return `<line x1="${num(op.x1)}" y1="${num(op.y1)}" x2="${num(op.x2)}" y2="${num(op.y2)}" stroke="${esc(op.stroke)}" stroke-width="${num(op.sw ?? op.w ?? 1)}" stroke-linecap="round"${op.alpha !== undefined ? ` stroke-opacity="${op.alpha}"` : ''}/>`;
    case 'text': {
      const lines = op.lines ?? [op.content];
      const lh = op.lineHeight ?? op.size * 1.3;
      const body = op.parts
        ? op.parts.map((p) => `<tspan fill="${esc(p.color)}">${esc(p.text)}</tspan>`).join('')
        : lines
        .map((line, i) => (i === 0 ? esc(line) : `<tspan x="${num(op.x)}" dy="${num(lh)}">${esc(line)}</tspan>`))
        .join('');
      const ls = op.letterSpacing ? ` letter-spacing="${num(op.letterSpacing)}"` : '';
      return `<text x="${num(op.x)}" y="${num(op.y)}" font-family="${esc(op.fontFamily ?? 'Segoe UI')}, sans-serif" font-size="${num(op.size)}" font-weight="${op.weight === 'bold' ? 700 : 400}" fill="${esc(op.color)}" text-anchor="${ALIGN[op.align] ?? 'start'}"${ls}>${body}</text>`;
    }
    case 'image': {
      // Raster logo op (official artwork that has no vector form).
      // `dataUri` is resolved from `src` at spec load (generate.mjs).
      if (!op.dataUri) throw new Error('image op requires dataUri (resolved from src at spec load)');
      return `<image x="${num(op.x)}" y="${num(op.y)}" width="${num(op.w)}" height="${num(op.h)}" href="${op.dataUri}" preserveAspectRatio="xMidYMid slice"/>`;
    }
    default:
      throw new Error(`unknown scene op: ${op.op}`);
  }
}

/** @returns {string} a complete SVG document for the scene. */
export function sceneToSvg(scene) {
  const defs = [];
  const body = scene.ops.map((op) => opSvg(op, defs, scene.w, scene.h)).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.w}" height="${scene.h}" viewBox="0 0 ${scene.w} ${scene.h}">
  <defs>
    ${defs.join('\n    ')}
  </defs>
  ${body}
</svg>
`;
}
