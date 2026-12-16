import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { type Dirent } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Shared helpers for the optional managed FFmpeg download:
 * streaming download with optional SHA-256 verification, archive
 * extraction via the system tar, recursive binary lookup, and
 * shell-free command execution.
 */

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runCommand(
  command: string,
  args: string[],
  opts?: { timeoutMs?: number; signal?: AbortSignal; cwd?: string }
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      cwd: opts?.cwd,
      signal: opts?.signal,
    });
    let stdout = '';
    let stderr = '';
    const timer = opts?.timeoutMs
      ? setTimeout(() => child.kill(), opts.timeoutMs)
      : null;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function downloadToFile(
  url: string,
  destPath: string,
  opts?: {
    expectedSha256?: string | null;
    timeoutMs?: number;
    onProgress?: (receivedBytes: number, totalBytes: number | null) => void;
  }
): Promise<void> {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(opts?.timeoutMs ?? 30 * 60_000),
    headers: { 'User-Agent': 'LZ-Launcher managed tool downloader' },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status}) for ${url}`);
  }
  const totalHeader = Number.parseInt(res.headers.get('content-length') || '0', 10);
  const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;

  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const hash = opts?.expectedSha256 ? createHash('sha256') : null;
  const out = fs.createWriteStream(destPath, { flags: 'w' });
  let received = 0;
  try {
    const reader = (res.body as unknown as ReadableStream<Uint8Array>).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const buf = Buffer.from(value);
      hash?.update(buf);
      received += buf.byteLength;
      opts?.onProgress?.(received, totalBytes);
      if (!out.write(buf)) {
        await new Promise<void>((resolve) => out.once('drain', () => resolve()));
      }
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once('error', reject);
    });
  } catch (err) {
    out.destroy();
    await fsp.unlink(destPath).catch(() => {});
    throw err;
  }

  if (hash && opts?.expectedSha256) {
    const actual = hash.digest('hex').toLowerCase();
    const expected = opts.expectedSha256.toLowerCase();
    if (actual !== expected) {
      await fsp.unlink(destPath).catch(() => {});
      throw new Error(`SHA-256 mismatch for downloaded file (expected ${expected}, got ${actual})`);
    }
  }
}

/**
 * Extract an archive into destDir with the system tar. bsdtar (the
 * default tar on Windows 10+ and macOS) extracts zip archives as well
 * as tar.xz; GNU tar on Linux reads the tar.xz builds directly.
 */
export async function extractArchive(archivePath: string, destDir: string): Promise<void> {
  await fsp.mkdir(destDir, { recursive: true });
  try {
    const res = await runCommand('tar', ['-xf', archivePath, '-C', destDir], {
      timeoutMs: 10 * 60_000,
    });
    if (res.code === 0) return;
    throw new Error(`tar exited ${res.code}: ${(res.stderr || res.stdout).trim().slice(0, 300)}`);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('tar exited')) throw err;
    throw new Error(`Archive extraction failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
}

/** Recursively find the first file whose basename is in `names`. */
export async function findBinaryFile(rootDir: string, names: string[]): Promise<string | null> {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    // Files first within a directory so bin/ hits win over nested copies.
    const sorted = [...entries].sort((a, b) => Number(a.isDirectory) - Number(b.isDirectory));
    for (const entry of sorted) {
      const full = path.join(dir, entry.name);
      if (!entry.isDirectory() && wanted.has(entry.name.toLowerCase())) return full;
      if (entry.isDirectory()) stack.push(full);
    }
  }
  return null;
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}
