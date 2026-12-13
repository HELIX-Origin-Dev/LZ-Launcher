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

const ICON_PNG = path.join(REPO_ROOT, '.github', 'branding', 'logo', 'png', 'helix-origin-mark-1024x1024.png');
const OUT_PNG = path.join(REPO_ROOT, '.github', 'social-preview.png');
const SOCIAL_DIR = path.join(REPO_ROOT, '.github', 'branding', 'social');

// Brand-only social cards. UI screenshots are intentionally NOT used anymore:
// they go stale every UI iteration. These cards are timeless brand assets.
const TARGETS = [
  { file: path.join(SOCIAL_DIR, 'github-social-preview-1280x640.png'), width: 1280, height: 640 },
  { file: path.join(SOCIAL_DIR, 'og-card-1200x630.png'), width: 1200, height: 630 },
];

export function generateSocialPreview() {
  if (!IS_WIN) {
    throw new Error('Social preview generator requires Windows (.NET System.Drawing).');
  }
  if (!fs.existsSync(ICON_PNG)) {
    throw new Error(`Missing icon at ${ICON_PNG}`);
  }

  fs.mkdirSync(path.dirname(OUT_PNG), { recursive: true });
  fs.mkdirSync(SOCIAL_DIR, { recursive: true });

  const resizeTargets = TARGETS.map(
    (t) => `@{ File = '${t.file.replace(/'/g, "''")}'; Width = ${t.width}; Height = ${t.height} }`
  ).join(', ');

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

$W = 1280
$H = 640
$bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

$icon = [System.Drawing.Image]::FromFile('${ICON_PNG.replace(/'/g, "''")}')

try {
  # Deep dark storefront gradient backdrop
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Rectangle(0, 0, $W, $H)),
    [System.Drawing.Color]::FromArgb(10, 11, 18),
    [System.Drawing.Color]::FromArgb(20, 13, 24),
    25
  )
  $g.FillRectangle($bgBrush, 0, 0, $W, $H)
  $bgBrush.Dispose()

  # Subtle radial ambient glows (crimson left, cyan top-right)
  $glowPath1 = New-Object System.Drawing.Drawing2D.GraphicsPath
  $glowPath1.AddEllipse(-120, -100, 680, 680)
  $pgb1 = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath1)
  $pgb1.CenterColor = [System.Drawing.Color]::FromArgb(52, 244, 63, 94)
  $pgb1.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 244, 63, 94))
  $g.FillPath($pgb1, $glowPath1)
  $pgb1.Dispose(); $glowPath1.Dispose()

  $glowPath2 = New-Object System.Drawing.Drawing2D.GraphicsPath
  $glowPath2.AddEllipse(720, -140, 680, 620)
  $pgb2 = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath2)
  $pgb2.CenterColor = [System.Drawing.Color]::FromArgb(30, 56, 189, 248)
  $pgb2.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 56, 189, 248))
  $g.FillPath($pgb2, $glowPath2)
  $pgb2.Dispose(); $glowPath2.Dispose()

  # Subtle dot grid texture
  $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(18, 255, 255, 255))
  for ($gx = 36; $gx -lt $W; $gx += 32) {
    for ($gy = 36; $gy -lt $H; $gy += 32) {
      $g.FillRectangle($dotBrush, $gx, $gy, 1.5, 1.5)
    }
  }
  $dotBrush.Dispose()

  # Top crimson accent hairline
  $topLine = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Rectangle(0, 0, $W, 5)),
    [System.Drawing.Color]::FromArgb(244, 63, 94),
    [System.Drawing.Color]::FromArgb(251, 113, 133),
    0
  )
  $g.FillRectangle($topLine, 0, 0, $W, 5)
  $topLine.Dispose()

  # Left column content (safe margin x=68)
  $g.DrawImage($icon, 68, 72, 64, 64)

  $orgPillPath = New-RoundedRectPath 148 86 154 34 17
  $orgPillFill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(34, 244, 63, 94))
  $orgPillPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(120, 244, 63, 94), 1.2)
  $g.FillPath($orgPillFill, $orgPillPath)
  $g.DrawPath($orgPillPen, $orgPillPath)
  $orgPillFill.Dispose(); $orgPillPen.Dispose(); $orgPillPath.Dispose()

  $orgFont = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Bold)
  $roseBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(253, 164, 175))
  $sfCenter = New-Object System.Drawing.StringFormat
  $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
  $sfCenter.LineAlignment = [System.Drawing.StringAlignment]::Center
  $g.DrawString('HELIX ORIGIN', $orgFont, $roseBrush, (New-Object System.Drawing.RectangleF(148, 86, 154, 34)), $sfCenter)

  # Main Title
  $titleFont = New-Object System.Drawing.Font('Segoe UI', 42, [System.Drawing.FontStyle]::Bold)
  $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(248, 250, 252))
  $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244, 63, 94))
  $g.DrawString('HELIX', $titleFont, $whiteBrush, 64, 162)
  $g.DrawString('Origin', $titleFont, $accentBrush, 64, 224)

  # Subtitle
  $subFont = New-Object System.Drawing.Font('Segoe UI', 15.5, [System.Drawing.FontStyle]::Regular)
  $mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(182, 190, 206))
  $nl = [Environment]::NewLine
  $subText = "One portal for every HELIX Origin" + $nl + "project — releases, docs, CI" + $nl + "status & community."
  $g.DrawString($subText, $subFont, $mutedBrush, (New-Object System.Drawing.RectangleF(68, 306, 470, 110)))

  # Platform pills row
  $platforms = @('Web', 'Windows', 'macOS', 'Linux')
  $pillFont = New-Object System.Drawing.Font('Segoe UI', 10.5, [System.Drawing.FontStyle]::Bold)
  $pillBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 22, 25, 38))
  $pillBorder = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(80, 148, 163, 184), 1.1)
  $pillText = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(226, 232, 240))

  $px = 68
  foreach ($label in $platforms) {
    $pw = if ($label.Length -ge 7) { 102 } else { 86 }
    $pp = New-RoundedRectPath $px 440 $pw 34 10
    $g.FillPath($pillBg, $pp)
    $g.DrawPath($pillBorder, $pp)
    $g.DrawString($label, $pillFont, $pillText, (New-Object System.Drawing.RectangleF($px, 440, $pw, 34)), $sfCenter)
    $pp.Dispose()
    $px += ($pw + 12)
  }

  # Bottom domain footer
  $footFont = New-Object System.Drawing.Font('Segoe UI', 11.5, [System.Drawing.FontStyle]::Bold)
  $footBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(148, 163, 184))
  $g.DrawString('www.helix-origin.club', $footFont, $footBrush, 68, 534)

  # Right column: brand feature panel (no UI screenshots by design)
  $cardX = 592
  $cardY = 148
  $cardW = 620
  $cardH = 344

  for ($s = 3; $s -ge 1; $s--) {
    $sp = New-RoundedRectPath ($cardX - $s * 3) ($cardY + $s * 6) ($cardW + $s * 6) ($cardH + $s * 4) 20
    $sb = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb((26 * (4 - $s)), 0, 0, 0))
    $g.FillPath($sb, $sp)
    $sb.Dispose(); $sp.Dispose()
  }

  $cardPath = New-RoundedRectPath $cardX $cardY $cardW $cardH 20
  $cardFill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 17, 20, 32))
  $cardPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(100, 244, 63, 94), 1.6)
  $g.FillPath($cardFill, $cardPath)
  $g.DrawPath($cardPen, $cardPath)
  $cardFill.Dispose(); $cardPen.Dispose(); $cardPath.Dispose()

  $panelHeadFont = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
  $g.DrawString('EVERY PROJECT, ONE PORTAL', $panelHeadFont, $roseBrush, ($cardX + 28), ($cardY + 24))

  $chipTitleFont = New-Object System.Drawing.Font('Segoe UI', 15, [System.Drawing.FontStyle]::Bold)
  $chipSubFont = New-Object System.Drawing.Font('Segoe UI', 11, [System.Drawing.FontStyle]::Regular)
  $chipBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(12, 255, 255, 255))
  $chipPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(45, 148, 163, 184), 1.0)
  $chipDot = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244, 63, 94))
  $chipSubBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(148, 163, 184))

  $features = @(
    @{ Title = 'Repos'; Sub = 'Auto discovery' },
    @{ Title = 'CI Status'; Sub = 'Live matrix' },
    @{ Title = 'Releases'; Sub = 'Asset picker' },
    @{ Title = 'Docs'; Sub = 'Project sites' },
    @{ Title = 'Community'; Sub = 'Giscus guestbook' },
    @{ Title = 'Themes'; Sub = 'Dark & light' }
  )

  $chipW = 276
  $chipH = 76
  for ($i = 0; $i -lt $features.Count; $i++) {
    $col = $i % 2
    $row = [Math]::Floor($i / 2)
    $cx = $cardX + 28 + ($col * ($chipW + 16))
    $cy = $cardY + 62 + ($row * ($chipH + 14))

    $chipPath = New-RoundedRectPath $cx $cy $chipW $chipH 12
    $g.FillPath($chipBg, $chipPath)
    $g.DrawPath($chipPen, $chipPath)
    $chipPath.Dispose()

    $g.FillEllipse($chipDot, ($cx + 18), ($cy + 22), 10, 10)
    $g.DrawString($features[$i].Title, $chipTitleFont, $whiteBrush, ($cx + 40), ($cy + 10))
    $g.DrawString($features[$i].Sub, $chipSubFont, $chipSubBrush, ($cx + 40), ($cy + 42))
  }
  $chipBg.Dispose(); $chipPen.Dispose(); $chipDot.Dispose(); $chipSubBrush.Dispose()

  # Feature strip under the panel
  $featFont = New-Object System.Drawing.Font('Segoe UI', 10.5, [System.Drawing.FontStyle]::Bold)
  $greenBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(134, 239, 172))
  $g.DrawString('Open Source   •   Live CI Status   •   Release Assets   •   Community', $featFont, $greenBrush, (New-Object System.Drawing.RectangleF($cardX, ($cardY + $cardH + 26), $cardW, 30)), $sfCenter)

  $bmp.Save('${OUT_PNG.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)

  # Resized social variants, fit to width and centered on the brand backdrop
  $targets = @(${resizeTargets})
  foreach ($t in $targets) {
    $tw = [int]$t.Width
    $th = [int]$t.Height
    $out = New-Object System.Drawing.Bitmap($tw, $th, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $og = [System.Drawing.Graphics]::FromImage($out)
    try {
      $og.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $og.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $og.Clear([System.Drawing.Color]::FromArgb(12, 12, 21))
      $drawH = [int][Math]::Round($H * ($tw / [double]$W))
      $offsetY = [int][Math]::Round(($th - $drawH) / 2.0)
      $og.DrawImage($bmp, 0, $offsetY, $tw, $drawH)
      $out.Save($t.File, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $og.Dispose()
      $out.Dispose()
    }
  }

  $orgFont.Dispose(); $titleFont.Dispose(); $subFont.Dispose(); $pillFont.Dispose(); $footFont.Dispose(); $featFont.Dispose()
  $panelHeadFont.Dispose(); $chipTitleFont.Dispose(); $chipSubFont.Dispose()
  $roseBrush.Dispose(); $whiteBrush.Dispose(); $accentBrush.Dispose(); $mutedBrush.Dispose()
  $pillBg.Dispose(); $pillBorder.Dispose(); $pillText.Dispose(); $footBrush.Dispose(); $greenBrush.Dispose(); $sfCenter.Dispose()
} finally {
  $icon.Dispose()
  $g.Dispose()
  $bmp.Dispose()
}
`;

  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: 'inherit',
  });

  log.ok(`Generated .github/social-preview.png (1280x640, ${fs.statSync(OUT_PNG).size} bytes)`);
  for (const t of TARGETS) {
    log.ok(`Generated ${path.relative(REPO_ROOT, t.file)} (${t.width}x${t.height})`);
  }
}

if (isDirectRun(import.meta.url)) {
  runScript('Assets :: HELIX Origin Social Cards (brand-only)', generateSocialPreview);
}
