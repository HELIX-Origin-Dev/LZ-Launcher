/**
 * Archive extraction behind one request shape (project HANDOFF §4.1/§4.2).
 *
 * Tiers, best available wins — the app never downloads an archiver:
 *  1. **Installed tools** (preferred): whatever capable archiver the
 *     user already has — full 7-Zip > WinRAR/UnRAR > Bandizip >
 *     PeaZip — probed on PATH and known install locations (never via
 *     file associations, which Windows 11 protects). The narrow
 *     standalone `7za` (banner "7-Zip (a)") ranks below full tools
 *     because it lacks RAR and the format-plugin set.
 *  2. **Bundled 7-Zip set** (built-in baseline): the official
 *     `7z.exe`/`7zz` + `7z.dll` staged into `resources/bin/` at
 *     packaging time so capable extraction is guaranteed with no
 *     download. Driven through its console front-end adapter (the
 *     DLL-direct native-linkage route stays deferred).
 *  3. **OS handler floor**: system `tar` (bsdtar on Windows/macOS,
 *     GNU tar on Linux) for zip/tar-family formats.
 *
 * Selection is format-aware: the first candidate (in tier/rank order)
 * whose declared coverage includes the archive's format wins, so a
 * RAR never lands on the narrow `7za` or `tar` when a full tool
 * exists. The tool used is reported back to the caller.
 */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { computeDirectoryStats, postProcessExtract } from './fsTasks';
import { getPlatform } from '../platform';
import type { ExtractorStatus, ExtractorTier, ExtractorToolInfo } from '../../shared/types';

export type { ExtractorStatus, ExtractorTier, ExtractorToolInfo };

/** Pinned bundled 7-Zip version staged by the packager (keep in sync with scripts/build/package.mjs). */
export const BUNDLED_SEVENZIP_VERSION = '26.06';

const ALL_FORMATS = [
  '7z', 'zip', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'lzma', 'cab', 'iso', 'dmg',
  'wim', 'chm', 'deb', 'rpm', 'vhd', 'arj', 'lzh', 'ace', 'zoo', 'arc', '001',
];
const ALONE_FORMATS = ['7z', 'zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'lzma'];
const TAR_FORMATS = ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z'];

interface ToolCandidate {
  id: string;
  label: string;
  tier: ExtractorTier;
  binary: string;
  version: string | null;
  formats: string[];
  buildArgs: (archivePath: string, destDir: string) => string[];
}

function parseToolVersion(output: string): string | null {
  const match = output.match(/7-Zip(?:\s*\([^)]*\))?\s+(\d+(?:\.\d+)+)/i);
  return match ? match[1] : null;
}

function probeBinary(binary: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const proc = spawn(binary, args, { windowsHide: true, shell: false });
    let out = '';
    const timer = setTimeout(() => {
      proc.kill();
      resolve(out);
    }, 8_000);
    proc.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
    proc.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function bundledBinaryPath(): { dir: string; binary: string } | null {
  const platformId = getPlatform().id;
  const name = platformId === 'windows' ? '7z.exe' : '7zz';
  if (app.isPackaged) {
    return { dir: path.join(process.resourcesPath, 'bin'), binary: path.join(process.resourcesPath, 'bin', name) };
  }
  // Dev: reuse a packaged payload's staged bin when present.
  const devDir = path.resolve(__dirname, '..', '..', '..', 'build', 'app', 'payload', 'resources', 'bin');
  return { dir: devDir, binary: path.join(devDir, name) };
}

async function probeInstalledTools(): Promise<ToolCandidate[]> {
  const platformId = getPlatform().id;
  const candidates: ToolCandidate[] = [];

  const known7zPaths: string[] = ['7z', '7zz'];
  if (platformId === 'windows') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (!base) continue;
      known7zPaths.push(path.join(base, '7-Zip', '7z.exe'));
      known7zPaths.push(path.join(base, 'Programs', '7-Zip', '7z.exe'));
    }
  }
  for (const bin of known7zPaths) {
    const out = await probeBinary(bin, ['-h']);
    if (!/7-Zip/i.test(out)) continue;
    const alone = /7-Zip\s*\(a\)/i.test(out);
    candidates.push({
      id: alone ? '7za-installed' : '7z-installed',
      label: alone ? 'Installed 7za (standalone)' : 'Installed 7-Zip',
      tier: 'installed',
      binary: bin,
      version: parseToolVersion(out),
      formats: alone ? ALONE_FORMATS : ALL_FORMATS,
      buildArgs: (archive, dest) => ['x', archive, `-o${dest}`, '-y', '-bsp1'],
    });
    break;
  }

  // WinRAR / RAR / UnRAR (Windows-centric; harmless probes elsewhere).
  const winrarPaths: { bin: string; label: string; rarStyle: boolean }[] = [];
  if (platformId === 'windows') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (!base) continue;
      winrarPaths.push({ bin: path.join(base, 'WinRAR', 'WinRAR.exe'), label: 'Installed WinRAR', rarStyle: false });
      winrarPaths.push({ bin: path.join(base, 'WinRAR', 'Rar.exe'), label: 'Installed RAR', rarStyle: true });
      winrarPaths.push({ bin: path.join(base, 'WinRAR', 'UnRAR.exe'), label: 'Installed UnRAR', rarStyle: true });
    }
  }
  winrarPaths.push({ bin: 'rar', label: 'Installed RAR', rarStyle: true });
  winrarPaths.push({ bin: 'unrar', label: 'Installed UnRAR', rarStyle: true });
  for (const { bin, label, rarStyle } of winrarPaths) {
    const out = await probeBinary(bin, rarStyle ? ['--help'] : ['-h']);
    if (!/winrar|unrar|rar\s/i.test(out) && label !== 'Installed WinRAR') continue;
    if (!out) continue;
    candidates.push({
      id: label.toLowerCase().replace(/\s+/g, '-'),
      label,
      tier: 'installed',
      binary: bin,
      version: null,
      formats: ALL_FORMATS,
      buildArgs: rarStyle
        ? (archive, dest) => ['x', '-y', archive, dest.endsWith(path.sep) ? dest : dest + path.sep]
        : (archive, dest) => ['x', '-y', '-ibck', archive, dest.endsWith(path.sep) ? dest : dest + path.sep],
    });
    break;
  }

  // Bandizip.
  const bandizipPaths: string[] = ['bandizip', 'bandizip.exe'];
  if (platformId === 'windows') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
      if (!base) continue;
      bandizipPaths.push(path.join(base, 'Bandizip', 'Bandizip.exe'));
    }
  }
  for (const bin of bandizipPaths) {
    const out = await probeBinary(bin, ['-h']);
    if (!/bandizip/i.test(out)) continue;
    candidates.push({
      id: 'bandizip-installed',
      label: 'Installed Bandizip',
      tier: 'installed',
      binary: bin,
      version: null,
      formats: ALL_FORMATS,
      buildArgs: (archive, dest) => ['x', '-y', `-o:${dest}`, archive],
    });
    break;
  }

  // PeaZip.
  const peazipPaths: string[] = ['peazip'];
  if (platformId === 'windows') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (!base) continue;
      peazipPaths.push(path.join(base, 'PeaZip', 'peazip.exe'));
    }
  }
  for (const bin of peazipPaths) {
    const out = await probeBinary(bin, ['-h']);
    if (!/peazip/i.test(out)) continue;
    candidates.push({
      id: 'peazip-installed',
      label: 'Installed PeaZip',
      tier: 'installed',
      binary: bin,
      version: null,
      formats: ALL_FORMATS,
      buildArgs: (archive, dest) => ['-extto', dest, archive],
    });
    break;
  }

  return candidates;
}

let candidatesPromise: Promise<ToolCandidate[]> | null = null;

async function resolveCandidates(): Promise<ToolCandidate[]> {
  if (!candidatesPromise) {
    candidatesPromise = (async () => {
      const candidates: ToolCandidate[] = [];
      candidates.push(...(await probeInstalledTools()));

      const bundled = bundledBinaryPath();
      if (bundled && (await pathExists(bundled.binary))) {
        if (getPlatform().id !== 'windows') {
          await fsp.chmod(bundled.binary, 0o755).catch(() => undefined);
        }
        candidates.push({
          id: '7z-bundled',
          label: `Bundled 7-Zip ${BUNDLED_SEVENZIP_VERSION}`,
          tier: 'bundled',
          binary: bundled.binary,
          version: BUNDLED_SEVENZIP_VERSION,
          formats: ALL_FORMATS,
          buildArgs: (archive, dest) => ['x', archive, `-o${dest}`, '-y', '-bsp1'],
        });
      }

      candidates.push({
        id: 'tar-os',
        label: 'System tar (OS handler)',
        tier: 'os',
        binary: 'tar',
        version: null,
        formats: TAR_FORMATS,
        buildArgs: (archive, dest) => ['-xf', archive, '-C', dest],
      });
      return candidates;
    })();
  }
  return candidatesPromise;
}

/** Test/teardown hook: forget probed candidates (e.g. after PATH changes). */
export function resetExtractorProbeCache(): void {
  candidatesPromise = null;
}

export async function getExtractorStatus(): Promise<ExtractorStatus> {
  // Status reads always re-probe (Settings "Re-probe" button); extraction
  // itself uses the cached candidate list until the next status read.
  resetExtractorProbeCache();
  const candidates = await resolveCandidates();
  const bundled = candidates.find((c) => c.tier === 'bundled');
  return {
    tools: candidates.map((c) => ({
      id: c.id,
      label: c.label,
      tier: c.tier,
      binary: c.binary,
      version: c.version,
      formats: c.formats,
    })),
    bundledVersion: bundled ? BUNDLED_SEVENZIP_VERSION : null,
  };
}

function archiveFormatToken(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (/\.part0*1\.rar$/i.test(lower)) return 'rar';
  if (/\.(?:tar\.gz|tgz)$/i.test(lower)) return 'tar';
  const match = lower.match(/\.([a-z0-9]+)(?:\?.*)?$/i);
  return match ? match[1] : '';
}

async function selectTool(archivePath: string): Promise<ToolCandidate> {
  const candidates = await resolveCandidates();
  const token = archiveFormatToken(archivePath);
  const covering = candidates.filter((c) => c.formats.includes(token));
  if (covering.length > 0) return covering[0];
  const names = candidates.map((c) => c.label).join(', ');
  throw new Error(
    `No available archiver can extract ".${token || '?'}" archives (tried: ${names}).` +
      ' Install 7-Zip or WinRAR, or reinstall the app so its bundled extractor is present.'
  );
}

export function isSupportedArchive(filePath: string): boolean {
  // Never unzip Android APKs, macOS DMGs, or Linux AppImages — install them intact!
  if (/\.(?:apk|dmg|appimage)$/i.test(filePath)) return false;
  return /\.(?:zip|7z|rar|tar|gz|tgz|bz2|xz|001|part0*1\.rar)$/i.test(filePath);
}

export async function computeDirectorySize(dir: string): Promise<number> {
  const stats = await computeDirectoryStats(dir);
  return stats.totalBytes;
}

export interface ExtractArchiveResult {
  installDir: string;
  diskSizeBytes: number;
  toolLabel: string;
}

/**
 * Extracts `.zip`, `.7z`, `.rar`, or multi-part split archives with the
 * best available tool for the format (installed archiver → bundled
 * 7-Zip set → OS tar), live progress where the tool reports it, and
 * post-extract Zip-Slip verification.
 */
export async function extractArchive(
  archivePath: string,
  destDir: string,
  options?: {
    signal?: AbortSignal;
    onProgress?: (percent: number, detail: string) => void;
  }
): Promise<ExtractArchiveResult> {
  await fsp.mkdir(destDir, { recursive: true });
  const tool = await selectTool(archivePath);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(tool.binary, tool.buildArgs(archivePath, destDir), { windowsHide: true, shell: false });

    let stderrBuf = '';
    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('Extraction cancelled'));
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const matches = [...text.matchAll(/(\d{1,3})%/g)];
      if (matches.length > 0) {
        const pct = Math.min(98, parseInt(matches[matches.length - 1][1], 10));
        options?.onProgress?.(pct, `Extracting archive (${pct}%)...`);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      options?.signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${tool.label} extraction failed to start: ${err.message}`));
    });

    proc.on('close', (code) => {
      options?.signal?.removeEventListener('abort', onAbort);
      if (options?.signal?.aborted) return;
      if (code !== 0) {
        reject(
          new Error(
            `Archive extraction failed (${tool.label}, exit ${code}): ${stderrBuf.trim() || 'Corrupt or unsupported archive'}`
          )
        );
        return;
      }
      resolve();
    });
  });

  if (options?.signal?.aborted) {
    throw new Error('Extraction cancelled');
  }

  options?.onProgress?.(99, 'Verifying extracted files in background...');
  const { diskSizeBytes } = await postProcessExtract(destDir);
  options?.onProgress?.(100, 'Extraction complete');
  return { installDir: destDir, diskSizeBytes, toolLabel: tool.label };
}
