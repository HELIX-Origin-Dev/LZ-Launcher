import fsp from 'fs/promises';
import path from 'path';
import sevenBin from '7zip-bin';
import type { SevenZipStatus, ToolDownloadProgress } from '../../shared/types';
import { downloadToFile, extractArchive, findBinaryFile, pathExists, runCommand } from './toolDownload';
import { getPlatform } from '../platform';

const DOWNLOAD_PAGE_URL = 'https://www.7-zip.org/download.html';
const DOWNLOAD_BASE_URL = 'https://www.7-zip.org/';

/**
 * Optional full 7-Zip CLI support. The bundled `7za` (via 7zip-bin)
 * covers zip/7z/tar/gz/xz but lacks RAR decoding; a full `7z` binary
 * (app-managed download or system install) handles the full format
 * range the extractor advertises. Detection order for extraction:
 * managed download > system `7z`/`7zz` > bundled `7za` fallback
 * (handled in extractor.ts). This service manages only the full-7z
 * side: detection, status, and the Settings-initiated download of the
 * current official portable build from 7-zip.org.
 */
export class SevenZipService {
  private readonly managedBinPath: string;
  private readonly toolDir: string;
  private readonly onProgress?: (progress: ToolDownloadProgress) => void;
  private statusCache: { at: number; status: SevenZipStatus } | null = null;
  private downloadPromise: Promise<SevenZipStatus> | null = null;

  constructor(cacheDir: string, onProgress?: (progress: ToolDownloadProgress) => void) {
    this.toolDir = path.join(cacheDir, '7zip');
    const binName = getPlatform().id === 'windows' ? '7z.exe' : '7z';
    this.managedBinPath = path.join(this.toolDir, 'bin', binName);
    this.onProgress = onProgress;
  }

  private emit(phase: ToolDownloadProgress['phase'], receivedBytes: number, totalBytes: number | null, message?: string): void {
    this.onProgress?.({ phase, receivedBytes, totalBytes, message });
  }

  static parseVersion(output: string): string | null {
    // Handles both "7-Zip 26.06 (x64)" (full) and "7-Zip (a) 26.06" (7za).
    const match = output.match(/7-Zip(?:\s*\([^)]*\))?\s+(\d+(?:\.\d+)+)/i);
    return match ? match[1] : null;
  }

  private async probeBinary(binary: string): Promise<string | null> {
    try {
      const res = await runCommand(binary, ['-h'], { timeoutMs: 8_000 });
      const combined = `${res.stdout}\n${res.stderr}`;
      if (/7-Zip/i.test(combined)) {
        return SevenZipService.parseVersion(combined);
      }
      return null;
    } catch {
      return null;
    }
  }

  /** Full 7-Zip binary (managed download or system), never the bundled 7za. */
  async resolveBinary(): Promise<string | null> {
    if (await pathExists(this.managedBinPath)) return this.managedBinPath;
    for (const candidate of ['7z', '7zz']) {
      const version = await this.probeBinary(candidate);
      if (version !== null) return candidate;
    }
    return null;
  }

  async getStatus(force = false): Promise<SevenZipStatus> {
    if (!force && this.statusCache && Date.now() - this.statusCache.at < 30_000) {
      return this.statusCache.status;
    }
    const binary = await this.resolveBinary();
    const status: SevenZipStatus = !binary
      ? { available: false, version: null, source: null, binaryPath: null }
      : {
          available: true,
          version: await this.probeBinary(binary),
          source: path.resolve(binary) === path.resolve(this.managedBinPath) ? 'managed' : 'system',
          binaryPath: binary,
        };
    this.statusCache = { at: Date.now(), status };
    return status;
  }

  /**
   * Resolve the current official archive URL for this platform from
   * 7-zip.org. The download page links release assets in two shapes:
   * absolute GitHub release URLs (current) and legacy `a/<file>`
   * relative paths — match on the file basename of every href and
   * take the first hit in document order (newest section first).
   */
  private async resolveDownloadUrl(): Promise<string> {
    const res = await fetch(DOWNLOAD_PAGE_URL, {
      signal: AbortSignal.timeout(30_000),
      headers: { 'User-Agent': 'LZ-Launcher managed tool downloader' },
    });
    if (!res.ok) throw new Error(`7-Zip download page request failed (HTTP ${res.status})`);
    const html = await res.text();
    const hrefs = [...html.matchAll(/href="([^"]+)"/gi)].map((m) => m[1]);
    const pick = (pattern: RegExp): string | undefined =>
      hrefs.find((h) => pattern.test(h.split('/').pop() || ''));

    let href: string | undefined;
    if (getPlatform().id === 'windows') {
      // The Windows extra archive ships only the limited 7za; the full
      // 7z.exe + 7z.dll (RAR decoding) live in the NSIS installer,
      // which the bundled 7za can unpack. Prefer the installer.
      href =
        process.arch === 'arm64'
          ? pick(/^7z\d+-arm64\.exe$/i)
          : pick(/^7z\d+-x64\.exe$/i);
      href ??= pick(/^7z\d+-extra\.7z$/i);
    } else if (getPlatform().id === 'macos') {
      href = pick(/^7z\d+-mac\.tar\.xz$/i) ?? pick(/^7z\d+-mac\.7z$/i);
    } else if (process.arch === 'arm64') {
      href = pick(/^7z\d+-linux-arm64\.tar\.xz$/i);
    } else {
      href = pick(/^7z\d+-linux-x64\.tar\.xz$/i);
    }
    if (!href) {
      throw new Error('No suitable official 7-Zip console archive found for this platform on 7-zip.org');
    }
    return href.startsWith('http') ? href : new URL(href, DOWNLOAD_BASE_URL).toString();
  }

  /**
   * Locate the FULL 7-Zip binary inside the extracted archive. The
   * Windows extra archive ships the limited `7za.exe` at its root
   * plus the full `7z.exe` under `x64/` (and `arm64/`) — prefer the
   * full binary by name before accepting any `7za` fallback.
   */
  private async findConsoleBinary(extractDir: string): Promise<string | null> {
    const full = await findBinaryFile(extractDir, ['7z.exe', '7zz', '7zz.exe', '7z']);
    if (full) return full;
    return findBinaryFile(extractDir, ['7za.exe', '7za']);
  }

  async downloadManaged(): Promise<SevenZipStatus> {
    const current = await this.getStatus();
    if (current.available && current.source === 'managed') return current;
    if (this.downloadPromise) return this.downloadPromise;

    this.downloadPromise = (async () => {
      try {
        const url = await this.resolveDownloadUrl();
        const stagingDir = path.join(this.toolDir, 'download');
        await fsp.rm(stagingDir, { recursive: true, force: true });
        await fsp.mkdir(stagingDir, { recursive: true });
        const archiveName = url.split('/').pop() || '7zip-archive';
        const archivePath = path.join(stagingDir, archiveName);
        const extractDir = path.join(stagingDir, 'extracted');

        this.emit('download', 0, null);
        await downloadToFile(url, archivePath, {
          onProgress: (received, total) => this.emit('download', received, total),
        });

        this.emit('extract', 0, null);
        if (getPlatform().id === 'windows' && archivePath.toLowerCase().endsWith('.exe')) {
          // NSIS installer: unpack with the bundled 7za (no extraction
          // recursion issue — the bundled binary is already present).
          await fsp.mkdir(extractDir, { recursive: true });
          const bundled7za = sevenBin.path7za.replace('app.asar', 'app.asar.unpacked');
          const res = await runCommand(bundled7za, ['x', archivePath, `-o${extractDir}`, '-y'], {
            timeoutMs: 300_000,
          });
          if (res.code !== 0) {
            throw new Error(
              `Bundled 7za failed to unpack the 7-Zip installer (exit ${res.code}): ${(res.stderr || res.stdout).trim().slice(0, 300)}`
            );
          }
        } else {
          // Bootstrap extraction uses system tar (bsdtar reads .7z);
          // the managed binary is preferred afterwards.
          await extractArchive(archivePath, extractDir);
        }

        const found = await this.findConsoleBinary(extractDir);
        if (!found) throw new Error('Downloaded 7-Zip archive did not contain a console binary');

        const destDir = path.dirname(this.managedBinPath);
        await fsp.mkdir(destDir, { recursive: true });
        await fsp.copyFile(found, this.managedBinPath);
        // The full Windows 7z.exe loads its codec DLLs from its own
        // directory — copy any companions shipped alongside it.
        for (const dll of ['7z.dll', '7zxa.dll']) {
          const sibling = path.join(path.dirname(found), dll);
          if (await pathExists(sibling)) {
            await fsp.copyFile(sibling, path.join(destDir, dll)).catch(() => {});
          }
        }
        if (getPlatform().id !== 'windows') {
          await fsp.chmod(this.managedBinPath, 0o755).catch(() => {});
        }

        await fsp.rm(stagingDir, { recursive: true, force: true });
        this.statusCache = null;
        const status = await this.getStatus(true);
        if (!status.available) throw new Error('Downloaded 7-Zip binary failed its self-check');
        this.emit('done', 0, null);
        return status;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.emit('error', 0, null, message);
        throw err;
      } finally {
        this.downloadPromise = null;
      }
    })();

    return this.downloadPromise;
  }
}
