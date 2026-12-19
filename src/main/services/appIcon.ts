/**
 * Branding-kit app icon resolution shared by the window/taskbar icon,
 * tray, and desktop notifications. The per-OS file comes from the
 * platform adapter's `windowChrome().iconFile` under `build/icons/`
 * (repo layout in dev; `app.asar.unpacked` in packaged builds — the
 * packager ships build/icons unpacked alongside the asar).
 */
import { app, type BrowserWindow, nativeImage, type NativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatform } from '../platform';
import log from './appLogger';

export function resolveAppIconPath(): string | undefined {
  const rel = getPlatform().windowChrome().iconFile;
  if (!rel) return undefined;
  if (app.isPackaged) {
    const candidate = path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'icons', rel);
    return fs.existsSync(candidate) ? candidate : undefined;
  }
  // Walk up from this module: dev layouts differ between the tsc
  // watch output (dist-electron/main/services/) and the single-file
  // esbuild bundle (dist-electron/main/), so anchor on the first
  // ancestor that actually contains build/icons/.
  let dir = __dirname;
  for (let i = 0; i < 5; i++) {
    const candidate = path.join(dir, 'build', 'icons', rel);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/**
 * Decoded window/taskbar icon. Windows icon handling (MSDN/Electron
 * docs): every OS surface — exe resource, taskbar, Alt-Tab, tray,
 * notifications — uses the multi-resolution `.ico`; PNG is only for
 * the app's own in-window UI (titlebar brand image). Electron's
 * nativeImage loads `.ico` from path on Windows and lazy-loads the
 * right size per DPI context, so prefer the kit `.ico` here and fall
 * back to its PNG sibling only when the `.ico` is absent/undecodable.
 * The BrowserWindow `icon:` option alone is honoured inconsistently
 * across platforms/dev launches, so callers also apply the image via
 * `win.setIcon()`. Missing/undecodable icons warn loudly instead of
 * silently falling back to the stock Electron icon.
 */
export function getWindowIconImage(): NativeImage | undefined {
  const rel = getPlatform().windowChrome().iconFile;
  if (!rel) return undefined;
  const candidates: string[] = [];
  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'icons', rel));
  } else {
    let dir = __dirname;
    for (let i = 0; i < 5; i++) {
      candidates.push(path.join(dir, 'build', 'icons', rel));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  // Prefer the .ico itself on Windows; PNG sibling only as fallback if
  // absent or if .ico decodes empty.
  const pngCandidates = candidates.map((c) => c.replace(/\.ico$/i, '.png'));
  const seen = new Set<string>();
  const existing: string[] = [];
  for (const candidate of [...candidates, ...pngCandidates]) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (!fs.existsSync(candidate)) continue;
    existing.push(candidate);
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) return image;
  }
  if (existing.length === 0) {
    log.warn(`[main] no window icon found (${rel}) — falling back to the app executable icon`);
  } else {
    log.warn(
      `[main] window icon(s) decoded empty (${existing.join(', ')}) — falling back to the app executable icon`
    );
  }
  return undefined;
}

/**
 * Apply the resolved branding icon to a BrowserWindow. On Windows,
 * passing the verified `.ico` file path lets Electron load the true
 * multi-resolution Win32 HICON (16/24/32/48/256) directly via
 * `LoadImageW` for sharp taskbar/Alt-Tab rendering. When packaged and
 * no icon file is found under `build/icons/`, extract the embedded icon
 * from the packaged app executable (`process.execPath`, e.g.
 * `LZ Launcher.exe`) — never fall back to the stock Electron framework exe.
 */
export function applyWindowIcon(win: BrowserWindow, preloaded?: NativeImage): void {
  const iconPath = resolveAppIconPath();
  const img = preloaded ?? getWindowIconImage();
  if (iconPath && img && !img.isEmpty()) {
    win.setIcon(getPlatform().id === 'windows' && /\.ico$/i.test(iconPath) ? iconPath : img);
    return;
  }
  if (img && !img.isEmpty()) {
    win.setIcon(img);
    return;
  }
  const execBase = path.basename(process.execPath).toLowerCase();
  if (!app.isPackaged || execBase === 'electron.exe' || execBase === 'electron') {
    log.error('[main] window icon missing — refusing to fall back to framework electron binary');
    return;
  }
  void app
    .getFileIcon(process.execPath, { size: 'large' })
    .then((exeIcon) => {
      if (!exeIcon.isEmpty() && !win.isDestroyed()) {
        win.setIcon(exeIcon);
      }
    })
    .catch((err) => {
      log.warn(
        `[main] failed to extract app executable icon from ${process.execPath}: ${err instanceof Error ? err.message : String(err)}`
      );
    });
}
