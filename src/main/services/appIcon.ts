/**
 * Branding-kit app icon resolution shared by the window/taskbar icon,
 * tray, and desktop notifications. The per-OS file comes from the
 * platform adapter's `windowChrome().iconFile` under `build/icons/`
 * (repo layout in dev; `app.asar.unpacked` in packaged builds — the
 * packager ships build/icons unpacked alongside the asar).
 */
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { getPlatform } from '../platform';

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
