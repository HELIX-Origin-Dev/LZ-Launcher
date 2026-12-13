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
const BANNER_DIR = path.join(REPO_ROOT, '.github', 'branding', 'banners');

// Brand-only banners: LZ mark, current product name, and a timeless tagline.
// No UI screenshots, no version numbers, no "account-free" claims.
const TARGETS = [
  { file: 'github-profile-banner-1280x320.png', width: 1280, height: 320 },
  { file: 'twitter-x-header-1500x500.png', width: 1500, height: 500 },
  { file: 'discord-banner-960x540.png', width: 960, height: 540 },
  { file: 'youtube-banner-2560x1440.png', width: 2560, height: 1440 },
];

export function generateBanners() {
  if (!IS_WIN) {
    throw new Error('Banner generator requires Windows (.NET System.Drawing).');
  }
  if (!fs.existsSync(ICON_PNG)) {
    throw new Error(`Missing icon at ${ICON_PNG}`);
  }
  fs.mkdirSync(BANNER_DIR, { recursive: true });

  const resizeTargets = TARGETS.map(
    (t) => `@{ File = '${path.join(BANNER_DIR, t.file).replace(/'/g, "''")}'; Width = ${t.width}; Height = ${t.height} }`
  ).join(', ');

  const psScript = `
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$icon = [System.Drawing.Image]::FromFile('${ICON_PNG.replace(/'/g, "''")}')

try {
  $targets = @(${resizeTargets})
  foreach ($t in $targets) {
    $W = [int]$t.Width
    $H = [int]$t.Height
    $u = $H / 320.0

    $bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

      $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(0, 0, $W, $H)),
        [System.Drawing.Color]::FromArgb(10, 11, 18),
        [System.Drawing.Color]::FromArgb(20, 13, 24),
        25
      )
      $g.FillRectangle($bgBrush, 0, 0, $W, $H)
      $bgBrush.Dispose()

      $glowPath1 = New-Object System.Drawing.Drawing2D.GraphicsPath
      $glowPath1.AddEllipse(-120 * $u, -100 * $u, 680 * $u, 680 * $u)
      $pgb1 = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath1)
      $pgb1.CenterColor = [System.Drawing.Color]::FromArgb(52, 244, 63, 94)
      $pgb1.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 244, 63, 94))
      $g.FillPath($pgb1, $glowPath1)
      $pgb1.Dispose(); $glowPath1.Dispose()

      $glowPath2 = New-Object System.Drawing.Drawing2D.GraphicsPath
      $glowPath2.AddEllipse(($W - 560 * $u), -140 * $u, 680 * $u, 620 * $u)
      $pgb2 = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath2)
      $pgb2.CenterColor = [System.Drawing.Color]::FromArgb(30, 56, 189, 248)
      $pgb2.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 56, 189, 248))
      $g.FillPath($pgb2, $glowPath2)
      $pgb2.Dispose(); $glowPath2.Dispose()

      $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(18, 255, 255, 255))
      for ($gx = 36 * $u; $gx -lt $W; $gx += 32 * $u) {
        for ($gy = 36 * $u; $gy -lt $H; $gy += 32 * $u) {
          $g.FillRectangle($dotBrush, $gx, $gy, 1.5, 1.5)
        }
      }
      $dotBrush.Dispose()

      $topLine = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.Rectangle(0, 0, $W, [Math]::Max(2, 5 * $u))),
        [System.Drawing.Color]::FromArgb(244, 63, 94),
        [System.Drawing.Color]::FromArgb(251, 113, 133),
        0
      )
      $g.FillRectangle($topLine, 0, 0, $W, [Math]::Max(2, 5 * $u))
      $topLine.Dispose()

      $sfCenter = New-Object System.Drawing.StringFormat
      $sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
      $sfCenter.LineAlignment = [System.Drawing.StringAlignment]::Center

      $logoSize = 84 * $u
      $g.DrawImage($icon, (($W - $logoSize) / 2), (40 * $u), $logoSize, $logoSize)

      $titleFont = New-Object System.Drawing.Font('Segoe UI', (34 * $u), [System.Drawing.FontStyle]::Bold)
      $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(248, 250, 252))
      $g.DrawString('HELIX Origin', $titleFont, $whiteBrush, (New-Object System.Drawing.RectangleF(0, (134 * $u), $W, (52 * $u))), $sfCenter)
      $titleFont.Dispose(); $whiteBrush.Dispose()

      $tagFont = New-Object System.Drawing.Font('Segoe UI', (14.5 * $u), [System.Drawing.FontStyle]::Regular)
      $mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(182, 190, 206))
      $g.DrawString('Every HELIX Origin Project — Releases, Docs, CI & Community', $tagFont, $mutedBrush, (New-Object System.Drawing.RectangleF(0, (196 * $u), $W, (30 * $u))), $sfCenter)
      $tagFont.Dispose(); $mutedBrush.Dispose()

      $footFont = New-Object System.Drawing.Font('Segoe UI', (10.5 * $u), [System.Drawing.FontStyle]::Bold)
      $footBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(244, 63, 94))
      $g.DrawString('HELIX Origin   |   www.helix-origin.club', $footFont, $footBrush, (New-Object System.Drawing.RectangleF(0, (238 * $u), $W, (26 * $u))), $sfCenter)
      $footFont.Dispose(); $footBrush.Dispose(); $sfCenter.Dispose()

      $bmp.Save($t.File, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $g.Dispose()
      $bmp.Dispose()
    }
  }
} finally {
  $icon.Dispose()
}
`;

  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    stdio: 'inherit',
  });

  for (const t of TARGETS) {
    log.ok(`Generated .github/branding/banners/${t.file} (${t.width}x${t.height})`);
  }
}

if (isDirectRun(import.meta.url)) {
  runScript('Assets :: HELIX Origin Banners (brand-only)', generateBanners);
}
