/**
 * System.Drawing renderer — scene ops → a PowerShell script that draws the
 * scene with GDI+ and saves the PNG.
 *
 * The **final fallback**: used when neither an installed ImageMagick nor the
 * WASM tier is available (Windows hosts). GDI+ is genuinely better at some
 * things (native ClearType-adjacent text, angle-based gradient brushes), so
 * this tier is kept honest rather than vestigial. Runs via `powershell.exe`
 * on PATH — no system paths hardcoded here.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ARGB = (c) => {
  const hex = c.replace('#', '');
  return `[System.Drawing.Color]::FromArgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
};
const ARGBA = (c, alpha) => {
  const hex = c.replace('#', '');
  return `[System.Drawing.Color]::FromArgb(${Math.round(alpha * 255)}, ${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})`;
};

/** PS expression for a fill brush (gradient-aware), assigned to `$brush`. */
function fillBrushPs(op, x, y, w, h) {
  const grad = op.fillGrad ? { from: op.fillGrad.from, to: op.fillGrad.to, angle: op.fillGrad.angle ?? 0 }
    : op.fillFrom ? { from: op.fillFrom, to: op.fillTo, angle: op.fillAngle ?? 0 }
    : null;
  if (grad) {
    return `$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(${x}, ${y}, ${Math.max(1, w)}, ${Math.max(1, h)})), ${ARGB(grad.from)}, ${ARGB(grad.to)}, ${grad.angle})`;
  }
  const color = op.alpha !== undefined ? ARGBA(op.fill, op.alpha) : ARGB(op.fill);
  return `$brush = New-Object System.Drawing.SolidBrush(${color})`;
}

const pointsPs = (points) =>
  `@(${points.map(([x, y]) => `[System.Drawing.PointF]::new(${x}, ${y})`).join(', ')})`;

function opPs(op, w, h) {
  switch (op.op) {
    case 'bg':
      return `
      $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(0, 0, ${w}, ${h})), ${ARGB(op.from)}, ${ARGB(op.to)}, ${op.angle ?? 0})
      $g.FillRectangle($brush, 0, 0, ${w}, ${h}); $brush.Dispose()`;
    case 'glow':
      return `
      $path = New-Object System.Drawing.Drawing2D.GraphicsPath
      $path.AddEllipse(${op.cx - op.r}, ${op.cy - op.r}, ${op.r * 2}, ${op.r * 2})
      $brush = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
      $brush.CenterColor = ${ARGBA(op.color, op.alpha)}
      $brush.SurroundColors = @(${ARGBA(op.color, 0)})
      $g.FillPath($brush, $path); $brush.Dispose(); $path.Dispose()`;
    case 'dots':
      return `
      $dotBrush = New-Object System.Drawing.SolidBrush(${ARGBA(op.color, op.alpha)})
      for ($x = ${op.spacing / 2}; $x -lt ${w}; $x += ${op.spacing}) {
        for ($y = ${op.spacing / 2}; $y -lt ${h}; $y += ${op.spacing}) {
          $g.FillRectangle($dotBrush, $x, $y, ${op.size}, ${op.size})
        }
      }
      $dotBrush.Dispose()`;
    case 'bar':
      return `
      $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(0, 0, ${w}, ${op.height})), ${ARGB(op.from)}, ${ARGB(op.to)}, 0)
      $g.FillRectangle($brush, 0, 0, ${w}, ${op.height}); $brush.Dispose()`;
    case 'rect':
      return `
      ${fillBrushPs(op, op.x, op.y, op.w, op.h)}
      $g.FillRectangle($brush, ${op.x}, ${op.y}, ${op.w}, ${op.h}); $brush.Dispose()`;
    case 'tile': {
      const strokeFrom = op.strokeFrom ?? op.stroke;
      const strokePs = strokeFrom && op.sw
        ? `
      $sbrush = ${op.strokeFrom
          ? `New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.Rectangle(${op.x}, ${op.y}, ${op.w}, ${op.h})), ${ARGB(op.strokeFrom)}, ${ARGB(op.strokeTo)}, 45)`
          : `New-Object System.Drawing.SolidBrush(${op.strokeAlpha !== undefined ? ARGBA(op.stroke, op.strokeAlpha) : ARGB(op.stroke)})`}
      $pen = New-Object System.Drawing.Pen($sbrush, ${op.sw})
      $g.DrawPath($pen, $tilePath); $pen.Dispose(); $sbrush.Dispose()`
        : '';
      return `
      $tilePath = New-RoundedRectPath ${op.x} ${op.y} ${op.w} ${op.h} ${op.radius}
      ${fillBrushPs(op.alpha !== undefined && !op.fillFrom && !op.fillGrad ? { ...op, fillFrom: undefined } : op, op.x, op.y, op.w, op.h)}
      $g.FillPath($brush, $tilePath); $brush.Dispose()${strokePs}
      $tilePath.Dispose()`;
    }
    case 'disc':
      return `
      ${fillBrushPs(op, op.cx - op.r, op.cy - op.r, op.r * 2, op.r * 2)}
      $g.FillEllipse($brush, ${op.cx - op.r}, ${op.cy - op.r}, ${op.r * 2}, ${op.r * 2}); $brush.Dispose()`;
    case 'ellipse':
      return `
      $g.FillEllipse((New-Object System.Drawing.SolidBrush(${op.alpha !== undefined ? ARGBA(op.fill, op.alpha) : ARGB(op.fill)})), ${op.cx - op.rx}, ${op.cy - op.ry}, ${op.rx * 2}, ${op.ry * 2})`;
    case 'poly': {
      const strokePs = op.stroke && op.sw
        ? `
      $pen = New-Object System.Drawing.Pen(${ARGB(op.stroke)}, ${op.sw})
      $g.DrawPolygon($pen, ${pointsPs(op.points)}); $pen.Dispose()`
        : '';
      const xs = op.points.map((p) => p[0]);
      const ys = op.points.map((p) => p[1]);
      const bx = Math.min(...xs), by = Math.min(...ys);
      const bw = Math.max(1, Math.max(...xs) - bx), bh = Math.max(1, Math.max(...ys) - by);
      return `
      ${fillBrushPs(op, bx, by, bw, bh)}
      $g.FillPolygon($brush, ${pointsPs(op.points)}); $brush.Dispose()${strokePs}`;
    }
    case 'polyline':
      return `
      $pen = New-Object System.Drawing.Pen(${op.alpha !== undefined ? ARGBA(op.stroke, op.alpha) : ARGB(op.stroke)}, ${op.sw ?? op.w ?? 1})
      $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $g.DrawLines($pen, ${pointsPs(op.points)}); $pen.Dispose()`;
    case 'line':
      return `
      $pen = New-Object System.Drawing.Pen(${op.alpha !== undefined ? ARGBA(op.stroke, op.alpha) : ARGB(op.stroke)}, ${op.sw ?? op.w ?? 1})
      $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $g.DrawLine($pen, ${op.x1}, ${op.y1}, ${op.x2}, ${op.y2}); $pen.Dispose()`;
    case 'ring':
      return `
      $pen = New-Object System.Drawing.Pen(${ARGB(op.stroke)}, ${op.w})
      $g.DrawEllipse($pen, ${op.cx - op.r}, ${op.cy - op.r}, ${op.r * 2}, ${op.r * 2}); $pen.Dispose()`;
    case 'arc': {
      const sweep = op.a1 - op.a0;
      return `
      $pen = New-Object System.Drawing.Pen(${ARGB(op.stroke)}, ${op.w})
      $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
      $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
      $g.DrawArc($pen, ${op.cx - op.r}, ${op.cy - op.r}, ${op.r * 2}, ${op.r * 2}, ${op.a0}, ${sweep}); $pen.Dispose()`;
    }
    case 'dot':
      return `
      $g.FillEllipse((New-Object System.Drawing.SolidBrush(${ARGB(op.fill)})), ${op.cx - op.r}, ${op.cy - op.r}, ${op.r * 2}, ${op.r * 2})`;
    case 'text': {
      if (op.parts) {
        // Single-line multi-tone segments (align: 'start'): draw each part
        // at the measured advance of the previous parts.
        const pTop = op.y - op.size * 0.78;
        const pStyle = op.weight === 'bold' ? '[System.Drawing.FontStyle]::Bold' : '[System.Drawing.FontStyle]::Regular';
        const pFont = `'${String(op.fontFamily ?? 'Segoe UI').replace(/'/g, "''")}'`;
        const segs = op.parts.map((p) => {
          const txt = String(p.text).replace(/'/g, "''");
          return `
      $brush = New-Object System.Drawing.SolidBrush(${ARGB(p.color)})
      $g.DrawString('${txt}', $font, $brush, [float]$curX, [float]${pTop})
      $brush.Dispose()
      $curX += $g.MeasureString('${txt}', $font).Width`;
        }).join('\n');
        return `
      $font = New-Object System.Drawing.Font(${pFont}, ${op.size}, ${pStyle})
      $curX = [float]${op.x}${segs}
      $font.Dispose()`;
      }
      // Scene y is the baseline; GDI draws from a layout box top-left.
      const top = op.y - op.size * 0.78;
      const style = op.weight === 'bold' ? '[System.Drawing.FontStyle]::Bold' : '[System.Drawing.FontStyle]::Regular';
      const align = { start: 'Near', middle: 'Center', end: 'Far' }[op.align] ?? 'Near';
      const lines = op.lines ?? [op.content];
      const contentExpr = lines.map((l) => `'${String(l).replace(/'/g, "''")}'`).join(' + [Environment]::NewLine + ');
      const lh = op.lineHeight ?? op.size * 1.3;
      const boxH = lines.length * lh + op.size;
      return `
      $sf = New-Object System.Drawing.StringFormat
      $sf.Alignment = [System.Drawing.StringAlignment]::${align}
      $font = New-Object System.Drawing.Font('${String(op.fontFamily ?? 'Segoe UI').replace(/'/g, "''")}', ${op.size}, ${style})
      $g.DrawString(${contentExpr}, $font,
        (New-Object System.Drawing.SolidBrush(${ARGB(op.color)})),
        (New-Object System.Drawing.RectangleF(${op.x - (op.align === 'middle' ? 2000 : op.align === 'end' ? 4000 : 0)}, ${top}, 4000, ${boxH})), $sf)
      $font.Dispose(); $sf.Dispose()`;
    }
    case 'image':
      throw new Error('image op requires the magick (SVG) engine — raster artwork cannot be drawn at this tier');
    default:
      throw new Error(`unknown scene op: ${op.op}`);
  }
}

/** Render a scene to a PNG file via a one-shot PowerShell process. */
export function sceneToPngFile(scene, outPath) {
  const script = `
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}
$bmp = New-Object System.Drawing.Bitmap(${scene.w}, ${scene.h}, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  ${scene.ops.map((op) => opPs(op, scene.w, scene.h)).join('\n')}
  $bmp.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose(); $bmp.Dispose()
}
`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'inherit',
  });
}

/** Resize a PNG to an exact square size via GDI+. */
export function resizePngSquareFile(srcPath, outPath, size) {
  const script = `
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$src = [System.Drawing.Image]::FromFile('${srcPath.replace(/'/g, "''")}')
try {
  $bmp = New-Object System.Drawing.Bitmap(${size}, ${size}, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.DrawImage($src, 0, 0, ${size}, ${size})
  $bmp.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
} finally { $src.Dispose() }
`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: 'inherit',
  });
}
