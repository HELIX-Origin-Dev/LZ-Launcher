/**
 * Filesystem tasks for hashing, directory statistics, and post-
 * extraction processing (Zip-Slip guard, single-wrapper flattening,
 * Unix exec permissions).
 *
 * The backup app ran these in a `worker_threads` fsWorker. The org
 * build bundles main/preload into single files with esbuild, which
 * makes a separately-addressable worker entry awkward, so these run
 * in-process for now: hashing streams (never whole-file in memory)
 * and the walks are plain async recursion. Revisit if profiling
 * shows main-process jank on very large installs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getPlatform } from '../platform';

export async function hashFile(filePath: string, algorithm: 'sha256' | 'md5'): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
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

export async function computeDirectoryStats(dirPath: string): Promise<{ fileCount: number; totalBytes: number }> {
  let fileCount = 0;
  let totalBytes = 0;
  const stack = [dirPath];

  while (stack.length > 0) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          const st = await fsp.stat(full);
          fileCount++;
          totalBytes += st.size;
        } catch {
          // ignore unreadable entries
        }
      }
    }
  }
  return { fileCount, totalBytes };
}

async function assertSafeSubtree(rootDir: string): Promise<void> {
  const resolvedRoot = path.resolve(rootDir);
  const stack = [resolvedRoot];

  while (stack.length > 0) {
    const dir = stack.pop() as string;
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.resolve(dir, entry.name);
      if (!full.startsWith(resolvedRoot + path.sep) && full !== resolvedRoot) {
        throw new Error(`Unsafe archive path detected (Zip-Slip): ${entry.name}`);
      }
      if (entry.isSymbolicLink()) {
        await fsp.unlink(full);
      } else if (entry.isDirectory()) {
        stack.push(full);
      }
    }
  }
}

async function flattenSingleWrapperDir(destDir: string): Promise<void> {
  const entries = (await fsp.readdir(destDir, { withFileTypes: true })).filter(
    (e) => !e.name.startsWith('__MACOSX')
  );
  if (entries.length !== 1 || !entries[0].isDirectory()) return;

  const wrapperPath = path.join(destDir, entries[0].name);
  const innerEntries = await fsp.readdir(wrapperPath);
  if (innerEntries.length === 0) return;

  const tempWrapper = path.join(destDir, `__lz_flatten_${Date.now()}`);
  await fsp.rename(wrapperPath, tempWrapper);
  for (const name of await fsp.readdir(tempWrapper)) {
    const src = path.join(tempWrapper, name);
    const dst = path.join(destDir, name);
    if (await pathExists(dst)) {
      await fsp.rm(dst, { recursive: true, force: true });
    }
    await fsp.rename(src, dst);
  }
  await fsp.rm(tempWrapper, { recursive: true, force: true });
}

async function ensureUnixPermissions(rootDir: string): Promise<void> {
  if (getPlatform().id === 'windows') return;
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        const inMacOsBin = full.includes(`${path.sep}Contents${path.sep}MacOS${path.sep}`);
        if (
          inMacOsBin ||
          lower.endsWith('.sh') ||
          lower.endsWith('.appimage') ||
          lower.endsWith('.x86_64') ||
          lower.endsWith('.x86') ||
          lower.endsWith('.bin')
        ) {
          try {
            await fsp.chmod(full, 0o755);
          } catch {
            // ignore permission errors
          }
        }
      }
    }
  }
}

/**
 * Post-extraction safety + tidy-up, then size accounting:
 * Zip-Slip/symlink guard, single-wrapper flatten, Unix exec bits.
 */
export async function postProcessExtract(destDir: string): Promise<{ diskSizeBytes: number }> {
  await assertSafeSubtree(destDir);
  await flattenSingleWrapperDir(destDir);
  await ensureUnixPermissions(destDir);
  const stats = await computeDirectoryStats(destDir);
  return { diskSizeBytes: stats.totalBytes };
}
