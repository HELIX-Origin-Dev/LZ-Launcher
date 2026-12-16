/**
 * Branding-kit app icon resolution shared by the window/taskbar icon,
 * tray, and desktop notifications. The per-OS file comes from the
 * platform adapter's `windowChrome().iconFile` under `build/icons/`
 * (repo layout in dev; `app.asar.unpacked` in packaged builds — the
 * packager ships build/icons unpacked alongside the asar).
 */
import { app, nativeImage, type NativeImage } from 'electron';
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
  // Prefer the .ico itself on Windows; PNG sibling only as fallback.
  const pngCandidates = candidates.map((c) => c.replace(/\.ico$/i, '.png'));
  const iconPath = [...candidates, ...pngCandidates].find((candidate) => fs.existsSync(candidate));
  if (!iconPath) {
    log.warn(`[main] no window icon found (${rel}) — falling back to the Electron default`);
    return undefined;
  }
  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    log.warn(`[main] window icon at ${iconPath} decoded empty — falling back to the Electron default`);
    return undefined;
  }
  return image;
}
