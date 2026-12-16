/**
 * Archive extraction behind one request shape (project HANDOFF §4.1/§4.2).
 *
 * The bundled official 7-Zip set (staged into `resources/bin/` at
 * packaging time, SHA-256-pinned in scripts/build/package.mjs) is the
 * extractor — full format coverage including RAR, guaranteed present,
 * nothing probed on the user's machine and nothing downloaded at
 * runtime. Installed third-party archivers are deliberately NOT probed:
 * the bundled set exists precisely so support never depends on them.
 *
 * Order: bundled 7-Zip (`7z.exe`/`7zz` + `7z.dll`, driven through the
 * official console front-end; DLL-direct linkage stays deferred) →
 * OS `tar` floor (bsdtar on Windows/macOS, GNU tar on Linux) only if
 * the bundled binary is somehow missing from a broken install.
 * Selection is format-aware; the tool used is reported to the caller.
 */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { computeDirectoryStats, postProcessExtract } from './fsTasks';
import { getPlatform } from '../platform';
import type { ExtractorTier } from '../../shared/types';

export type { ExtractorTier };

/** Pinned bundled 7-Zip version staged by the packager (keep in sync with scripts/build/package.mjs). */
export const BUNDLED_SEVENZIP_VERSION = '26.06';

const ALL_FORMATS = [
  '7z', 'zip', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'lzma', 'cab', 'iso', 'dmg',
  'wim', 'chm', 'deb', 'rpm', 'vhd', 'arj', 'lzh', 'ace', 'zoo', 'arc', '001',
];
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

let candidatesPromise: Promise<ToolCandidate[]> | null = null;

async function resolveCandidates(): Promise<ToolCandidate[]> {
  if (!candidatesPromise) {
    candidatesPromise = (async () => {
      const candidates: ToolCandidate[] = [];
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
      ' Reinstall the app so its bundled extractor is present.'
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
 * bundled 7-Zip set (OS tar floor if it is missing), live progress
 * where the tool reports it, and post-extract Zip-Slip verification.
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
