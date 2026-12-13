import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IS_WIN = process.platform === 'win32';
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Branding assets live in the repo-root .github/ dir (the site tree
// moved under portal/, one level below the repo root).
const REPO_ROOT = path.resolve(ROOT_DIR, '..');
const log = { ok: (msg) => console.log('[ok] ' + msg) };
const isDirectRun = (url) => Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(url);
const runScript = (title, fn) => {
  console.log('\n== ' + title + ' ==');
  try {
    fn();
  } catch (err) {
    console.error(err && err.message ? err.message : err);
    process.exit(1);
  }
};

const LOGO_DIR = path.join(REPO_ROOT, '.github', 'branding', 'logo');
const PNG_OUT_DIR = path.join(LOGO_DIR, 'png');
const ALL_SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// Redraws the HELIX Origin logo from its vector spec at 1024px and resizes.
// Border geometry matches the org standard: rect inset 40, radius 220,
// gradient stroke 28 (SVG: x2.5 y2.5 w59 h59 rx13.75 stroke-width 1.75 @64).
export function generateIcons() {
  if (!IS_WIN) throw new Error('Icon generator requires Windows (.NET System.Drawing).');
  fs.mkdirSync(PNG_OUT_DIR, { recursive: true });

  const psScript = `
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

$W = 1024
$canvas = New-Object System.Drawing.Bitmap($W, $W, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($canvas)
try {
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

  $outer = New-RoundedRectPath 40 40 944 944 220
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Rectangle(0, 0, 1024, 1024)),
    [System.Drawing.Color]::FromArgb(19, 22, 39),
    [System.Drawing.Color]::FromArgb(11, 13, 23),
    45
  )
  $g.FillPath($bgBrush, $outer)
  $bgBrush.Dispose()

  $accent = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Rectangle(160, 160, 704, 704)),
    [System.Drawing.Color]::FromArgb(56, 189, 248),
    [System.Drawing.Color]::FromArgb(244, 63, 94),
    45
  )
  $blend = New-Object System.Drawing.Drawing2D.ColorBlend(3)
  $blend.Colors = @(
    [System.Drawing.Color]::FromArgb(56, 189, 248),
    [System.Drawing.Color]::FromArgb(129, 140, 248),
    [System.Drawing.Color]::FromArgb(244, 63, 94)
  )
  $blend.Positions = @(0.0, 0.5, 1.0)
  $accent.InterpolationColors = $blend
  $pen = New-Object System.Drawing.Pen($accent, 28)
  $g.DrawPath($pen, $outer)
  $pen.Dispose(); $accent.Dispose(); $outer.Dispose()

  $arcCyan = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(56, 189, 248), 72)
  $arcCyan.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $arcCyan.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $arcCyan.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $p1 = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p1.AddBezier(288, 256, 288, 448, 736, 576, 736, 768)
  $g.DrawPath($arcCyan, $p1)
  $arcCyan.Dispose(); $p1.Dispose()

  $arcRose = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(244, 63, 94), 72)
  $arcRose.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $arcRose.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $arcRose.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $p2 = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p2.AddBezier(736, 256, 736, 448, 288, 576, 288, 768)
  $g.DrawPath($arcRose, $p2)
  $arcRose.Dispose(); $p2.Dispose()

  $linePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(217, 226, 232, 240), 42)
  $linePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $linePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($linePen, 352, 352, 672, 352)
  $g.DrawLine($linePen, 352, 672, 672, 672)
  $linePen.Dispose()

  $midPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(129, 140, 248), 42)
  $midPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $midPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($midPen, 384, 512, 640, 512)
  $midPen.Dispose()

  foreach ($s in @(${ALL_SIZES.join(',')})) {
    $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $og = [System.Drawing.Graphics]::FromImage($bmp)
    $og.Clear([System.Drawing.Color]::Transparent)
    $og.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $og.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $og.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $og.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $og.DrawImage($canvas, 0, 0, $s, $s)
    $outFile = Join-Path '${PNG_OUT_DIR}' ("helix-origin-{0}x{0}.png" -f $s)
    $bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $og.Dispose()
    $bmp.Dispose()
  }
} finally {
  $g.Dispose()
  $canvas.Dispose()
}
`;

  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { stdio: 'inherit' });
  log.ok('Generated .github/branding/logo/png/helix-origin-*.png sizes');

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(ICO_SIZES.length, 4);
  let offset = 6 + ICO_SIZES.length * 16;
  const dirs = [];
  const datas = [];
  for (const size of ICO_SIZES) {
    const data = fs.readFileSync(path.join(PNG_OUT_DIR, `helix-origin-${size}x${size}.png`));
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    dirs.push(entry);
    datas.push(data);
  }
  const ico = Buffer.concat([header, ...dirs, ...datas]);
  fs.writeFileSync(path.join(LOGO_DIR, 'helix-origin.ico'), ico);
  log.ok('Wrote helix-origin.ico');
}

if (isDirectRun(import.meta.url)) {
  runScript('Assets :: HELIX Origin Icons', generateIcons);
}
