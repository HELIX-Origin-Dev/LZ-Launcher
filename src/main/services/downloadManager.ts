import { BrowserWindow, Notification } from 'electron';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'node:stream/promises';
import { File as MegaFile } from 'megajs';
import { hashFile } from './fsTasks';
import type {
  DownloadTask,
  GameDetail,
  MirrorLink,
  MirrorPlatform,
} from '../../shared/types';
import { getHostMeta } from '../../shared/hosts';
import { resolveTransferToken } from './transferResolver';
import { rankMirrorsForSmartInstall, resolveHostDownload, ResolvedStreamTarget } from './hostResolvers';
import { runInteractiveDownload } from './interactiveDownload';
import { extractArchive, isSupportedArchive, computeDirectorySize } from './extractor';
import { discoverLaunchTarget } from './gameLauncher';
import { fetchSidecarImage, sidecarCoverUrl, writeGameMetadata } from './libraryScan';
import { resolveAppIconPath } from './appIcon';
import { buildZip, readZipEntry } from './sidecarZip';
import { backupGameSaves, stashLocalSavesForInPlaceUpdate } from './saveManager';
import { BandwidthThrottleStream } from './throttle';
import { classifyMirrorError, recordMirrorHealth } from './mirrorHealth';
import { getLibraryGame, getSettings, patchLibraryGame, upsertLibraryGame, waitForStoreReady } from './store';
import { getAppDirectories } from './appDirectories';
import { userAgent } from './authService';
import {
  assertSafeDownloadArtifact,
  parseContentDispositionFilename,
  sanitizeFileName,
} from './httpUtils';

interface ResumeJobSpec {
  mode: 'smart' | 'mirror' | 'split';
  game: GameDetail;
  platform: MirrorPlatform;
  variant?: string;
  mirror?: MirrorLink;
  mirrors?: MirrorLink[];
  /** Last resolved direct HTTP stream (allows instant Range resume without re-waiting on transfer API!) */
  lastHttpTarget?: ResolvedStreamTarget;
  destDir: string;
}

interface ActiveTaskState {
  task: DownloadTask;
  abortController: AbortController;
  pauseRequested: boolean;
  resumeSpec?: ResumeJobSpec;
}

interface PersistedDownloadEntry {
  task: DownloadTask;
  resumeSpec?: ResumeJobSpec;
}

const tasks = new Map<string, ActiveTaskState>();
const queueOrder: string[] = [];
const runningTaskIds = new Set<string>();
const listeners = new Set<(all: DownloadTask[]) => void>();
let mainWindowRef: BrowserWindow | null = null;
let loadedPersisted = false;
let initQueuePromise: Promise<void> | null = null;
let queueWritePromise: Promise<void> = Promise.resolve();

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function persistedQueuePath(): string {
  return path.join(getAppDirectories().cacheDir, 'downloads-state.json');
}

/**
 * Per-task sidecar in the configured downloads folder
 * (`<downloadsDir>/<slug>/lz-download.json`). This — not the cache-dir
 * legacy file — is the queue's persistence across launches: it follows
 * the downloads folder the user configured, is restored at startup by
 * scanning that folder, and is deleted when the task leaves the queue
 * (remove/clear/uninstall). Cancelled tasks get no sidecar.
 */
export const DOWNLOAD_METADATA_FILE = 'lz-download.json';
const DOWNLOAD_SIDECAR_ZIP = 'lz-download.zip';
const DOWNLOAD_ENTRY = 'download.json';
const downloadCoverCache = new Map<string, { ext: string; data: Buffer } | null>();

interface DownloadSidecar {
  app: 'lz-launcher';
  kind: 'download-task';
  task: DownloadTask;
  resumeSpec?: ResumeJobSpec;
  savedAt: number;
}

function downloadSidecarPath(slug: string): string {
  return path.join(getSettings().downloadsDir, slug, DOWNLOAD_SIDECAR_ZIP);
}

const knownSidecarPaths = new Set<string>();

function syncDownloadSidecars(): void {
  const desired = new Map<string, PersistedDownloadEntry>();
  for (const entry of tasks.values()) {
    if (entry.task.stage === 'cancelled') continue;
    desired.set(downloadSidecarPath(entry.task.gameSlug), {
      task: entry.task,
      resumeSpec:
        entry.task.stage === 'completed' ? undefined : entry.resumeSpec,
    });
  }
  const job = async () => {
    for (const [sidecarPath, item] of desired) {
      try {
        await fsp.mkdir(path.dirname(sidecarPath), { recursive: true });
        const payload: DownloadSidecar = {
          app: 'lz-launcher',
          kind: 'download-task',
          task: item.task,
          resumeSpec: item.resumeSpec,
          savedAt: Date.now(),
        };
        const entries: { name: string; data: Buffer }[] = [
          { name: DOWNLOAD_ENTRY, data: Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8') },
        ];
        const coverUrl = payload.task.gameCover || '';
        if (coverUrl) {
          if (!downloadCoverCache.has(coverUrl)) {
            downloadCoverCache.set(coverUrl, await fetchSidecarImage(coverUrl));
          }
          const cover = downloadCoverCache.get(coverUrl);
          if (cover) entries.push({ name: `images/cover.${cover.ext}`, data: cover.data });
        }
        const tmp = `${sidecarPath}.tmp`;
        await fsp.writeFile(tmp, buildZip(entries));
        await fsp.rename(tmp, sidecarPath);
        knownSidecarPaths.add(sidecarPath);
      } catch {
        // sidecar is persistence, never worth failing a download over
      }
    }
    for (const stale of [...knownSidecarPaths]) {
      if (!desired.has(stale)) {
        await fsp.rm(stale, { force: true }).catch(() => undefined);
        knownSidecarPaths.delete(stale);
      }
    }
  };
  queueWritePromise = queueWritePromise.then(job, job).catch(() => undefined);
}

/** Remove every queued task (and its sidecar) for a game — used by uninstall. */
export function forgetDownloadsForSlug(slug: string): void {
  for (const [id, entry] of tasks.entries()) {
    if (entry.task.gameSlug !== slug) continue;
    const finished = ['completed', 'failed', 'cancelled'].includes(entry.task.stage);
    if (!finished) {
      entry.pauseRequested = false;
      entry.abortController.abort();
    }
    tasks.delete(id);
    const qIdx = queueOrder.indexOf(id);
    if (qIdx !== -1) queueOrder.splice(qIdx, 1);
  }
  knownSidecarPaths.add(downloadSidecarPath(slug));
  emitTasks(true);
}

function savePersistedQueue(): void {
  const entries: PersistedDownloadEntry[] = [...tasks.values()]
    .filter(
      (t) =>
        t.task.stage === 'paused' ||
        t.task.stage === 'failed' ||
        t.task.stage === 'completed'
    )
    .slice(0, 30)
    .map((t) => ({
      task: t.task,
      resumeSpec:
        t.task.stage === 'paused' || t.task.stage === 'failed' ? t.resumeSpec : undefined,
    }));

  const payload = JSON.stringify(entries, null, 2);
  const filePath = persistedQueuePath();

  const job = async () => {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    await fsp.writeFile(tmp, payload, 'utf8');
    await fsp.rename(tmp, filePath);
  };

  queueWritePromise = queueWritePromise.then(job, job).catch(() => undefined);
}

export async function flushDownloadQueue(): Promise<void> {
  await queueWritePromise;
}

export function initDownloadManager(): Promise<void> {
  if (initQueuePromise) return initQueuePromise;
  initQueuePromise = (async () => {
    if (loadedPersisted) return;
    loadedPersisted = true;
    // Settings must be merged first: the sidecar scan reads the
    // configured downloadsDir, and scanning the default folder here
    // would silently restore an empty queue (and cache that result).
    await waitForStoreReady();
    try {
      const raw = await fsp.readFile(persistedQueuePath(), 'utf8');
      const parsed = JSON.parse(raw) as PersistedDownloadEntry[];
      for (const item of parsed) {
        if (!item?.task?.id || tasks.has(item.task.id)) continue;
        // Normalize any interrupted task into paused if resumable
        const canResume = Boolean(item.resumeSpec);
        const task: DownloadTask = {
          ...item.task,
          canResume,
          speedBytesPerSec: 0,
          etaSeconds: undefined,
        };
        tasks.set(task.id, {
          task,
          abortController: new AbortController(),
          pauseRequested: task.stage === 'paused',
          resumeSpec: item.resumeSpec,
        });
        if (!queueOrder.includes(task.id)) queueOrder.push(task.id);
      }
    } catch {
      // fresh queue
    }
    // Primary restore path: per-download sidecars in the configured
    // downloads folder (survives cache clears and folder moves).
    try {
      const root = getSettings().downloadsDir;
      const dirs = await fsp.readdir(root, { withFileTypes: true, encoding: 'utf8' });
      for (const dir of dirs) {
        if (!dir.isDirectory() || dir.name.startsWith('.')) continue;
        const sidecarPath = path.join(root, dir.name, DOWNLOAD_SIDECAR_ZIP);
        let parsed: Partial<DownloadSidecar> | null = null;
        try {
          const fromZip = readZipEntry(sidecarPath, DOWNLOAD_ENTRY);
          const text = fromZip
            ? fromZip.toString('utf8')
            : await fsp.readFile(path.join(root, dir.name, DOWNLOAD_METADATA_FILE), 'utf8');
          parsed = JSON.parse(text) as Partial<DownloadSidecar>;
        } catch {
          continue;
        }
        if (parsed.app !== 'lz-launcher' || parsed.kind !== 'download-task' || !parsed.task?.id) continue;
        knownSidecarPaths.add(sidecarPath);
        if (tasks.has(parsed.task.id)) continue;
        const task: DownloadTask = { ...parsed.task };
        if (task.stage !== 'paused' && task.stage !== 'failed' && task.stage !== 'completed' && task.stage !== 'cancelled') {
          // Interrupted mid-flight (app closed/restarted during the
          // download): requeue so it resumes on this launch. Tasks the
          // user explicitly paused keep their paused stage above.
          task.stage = 'queued';
        }
        task.canResume = Boolean(parsed.resumeSpec);
        task.speedBytesPerSec = 0;
        task.etaSeconds = undefined;
        tasks.set(task.id, {
          task,
          abortController: new AbortController(),
          pauseRequested: task.stage === 'paused',
          resumeSpec: parsed.resumeSpec,
        });
        if (!queueOrder.includes(task.id)) queueOrder.push(task.id);
      }
    } catch {
      // no downloads folder yet — fresh queue
    }
    // Notify subscribers (restore may complete after first paint) and
    // resume anything restored as queued (interrupted downloads).
    emitTasks(true);
    pumpDownloadQueue();
  })();
  return initQueuePromise;
}

export function setDownloadParentWindow(win: BrowserWindow | null): void {
  mainWindowRef = win;
}

export function onDownloadsChanged(cb: (all: DownloadTask[]) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function listDownloadTasks(): DownloadTask[] {
  void initDownloadManager();
  const orderIndex = new Map<string, number>();
  queueOrder.forEach((id, i) => orderIndex.set(id, i));
  return [...tasks.values()]
    .map((t) => ({ ...t.task, attemptsLog: [...t.task.attemptsLog] }))
    .sort((a, b) => {
      const aDone = a.stage === 'completed' || a.stage === 'failed' || a.stage === 'cancelled';
      const bDone = b.stage === 'completed' || b.stage === 'failed' || b.stage === 'cancelled';
      if (aDone !== bDone) return aDone ? 1 : -1;
      if (!aDone && !bDone) {
        return (orderIndex.get(a.id) ?? 9999) - (orderIndex.get(b.id) ?? 9999);
      }
      return b.startedAt - a.startedAt;
    });
}

let lastEmitMs = 0;
function emitTasks(force = false): void {
  const now = Date.now();
  if (!force && now - lastEmitMs < 150) return;
  lastEmitMs = now;
  const snapshot = listDownloadTasks();
  for (const cb of listeners) cb(snapshot);
  if (force) {
    savePersistedQueue();
    syncDownloadSidecars();
  }
}

function updateTask(id: string, patch: Partial<DownloadTask>, forceEmit = false): void {
  const entry = tasks.get(id);
  if (!entry) return;
  Object.assign(entry.task, patch);
  emitTasks(forceEmit);
}

function appendLog(id: string, message: string): void {
  const entry = tasks.get(id);
  if (!entry) return;
  entry.task.attemptsLog.push(`[${new Date().toLocaleTimeString()}] ${message}`);
  emitTasks(true);
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** LewdZone transfer rate limit: burning remaining mirrors only extends it. */
function isRateLimitError(message: string): boolean {
  return /too many download pages|rate.?limit|too many requests|wait a few minutes/i.test(message);
}

class PauseAbortError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('Paused', options);
    this.name = 'PauseAbortError';
  }
}

async function verifyFileHash(
  filePath: string,
  expected: { algorithm: 'sha256' | 'md5'; hex: string }
): Promise<boolean> {
  const actual = await hashFile(filePath, expected.algorithm);
  return actual.toLowerCase() === expected.hex.toLowerCase();
}

// ── Multi-source segmented download ───────────────────────────────────────
// Smart Install aggregates mirrors of the SAME file: every native host
// that answers HTTP Range joins a pool, a work-stealing queue hands byte
// segments to whichever source is fastest, and the result is assembled
// in an internal temp dir (mirrors often serve the same content under
// different filenames) before being renamed to the canonical name in
// destDir. Completed segments persist in a manifest so pause/restart
// resumes mid-file. Returns null when fewer than two compatible sources
// exist (caller falls back to the sequential smart path); interactive
// and MEGA targets never join the pool.

interface MultiSegment {
  index: number;
  start: number;
  end: number; // inclusive
}

interface MultiManifest {
  totalBytes: number;
  segmentSize: number;
  canonicalName: string;
  completed: number[];
}

interface SegmentSource {
  mirror: MirrorLink;
  target: ResolvedStreamTarget;
  failures: number;
  healthRecorded: boolean;
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const m = header.match(/bytes\s+\d+-\d+\/(\d+)\s*$/i) || header.match(/bytes\s+\*\/(\d+)\s*$/i);
  return m ? Number(m[1]) || null : null;
}

async function resolveMirrorHttpTarget(
  mirror: MirrorLink,
  signal: AbortSignal
): Promise<ResolvedStreamTarget | null> {
  let resolvedUrl = mirror.directUrl || '';
  if (mirror.token) {
    const transfer = await resolveTransferToken(mirror.token, { signal });
    if (transfer.requiresInteractiveTransfer || !transfer.url) return null;
    resolvedUrl = transfer.url;
  }
  if (!resolvedUrl) return null;
  const target = await resolveHostDownload(mirror.host, resolvedUrl, { signal });
  return target.kind === 'http' ? target : null;
}

async function probeRangeSupport(
  target: ResolvedStreamTarget,
  signal: AbortSignal
): Promise<{ total: number; fileName?: string } | null> {
  try {
    const res = await fetch(target.url, {
      headers: { 'User-Agent': userAgent(), ...(target.headers || {}), Range: 'bytes=0-0' },
      redirect: 'follow',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    const cdName = parseContentDispositionFilename(res.headers.get('content-disposition'));
    const total = parseContentRangeTotal(res.headers.get('content-range'));
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    if (res.status !== 206 || total === null || total <= 0) return null;
    return { total, fileName: cdName || undefined };
  } catch {
    return null;
  }
}

async function tryMultiSourceDownload(
  taskId: string,
  game: GameDetail,
  candidates: MirrorLink[],
  destDir: string,
  signal: AbortSignal,
  opts?: { allowSplit?: boolean }
): Promise<{ filePath: string; fileName: string; checksumVerified: 'sha256' | 'md5' | 'none' } | null> {
  // Split parts must never pool with each other (equal-sized parts from
  // different hosts would assemble into a corrupt single file) unless
  // the caller already restricted the pool to one part number.
  const poolInput = opts?.allowSplit ? candidates : candidates.filter((m) => !m.splitPart);
  const fallbackName = sanitizeFileName(`${game.slug}-${game.version || 'latest'}.zip`);
  updateTask(taskId, { stage: 'resolving_host', stageMessage: 'Resolving multi-source mirrors...' }, true);

  // Resolve + probe SEQUENTIALLY with early exit: every transfer-token
  // resolution counts against LewdZone's per-IP "download pages opened"
  // rate limit, so parallel fan-out (previous behaviour) tripped that
  // limit instantly and every mirror then failed to resolve. Stop as
  // soon as two sources agree on a total size.
  const seenUrls = new Set<string>();
  const pool: SegmentSource[] = [];
  let canonicalName = fallbackName;
  const probed: { mirror: MirrorLink; target: ResolvedStreamTarget; total: number; fileName?: string }[] = [];
  const totals = new Map<number, number>();
  for (const mirror of poolInput.slice(0, 8)) {
    if (signal.aborted) return null;
    let target: ResolvedStreamTarget | null;
    try {
      target = await resolveMirrorHttpTarget(mirror, signal);
    } catch (err: unknown) {
      if (isRateLimitError(errorMessage(err))) throw err;
      continue;
    }
    if (!target || seenUrls.has(target.url)) continue;
    seenUrls.add(target.url);
    const probe = await probeRangeSupport(target, signal);
    if (!probe) continue;
    probed.push({ mirror, target, total: probe.total, fileName: probe.fileName });
    totals.set(probe.total, (totals.get(probe.total) || 0) + 1);
    // Two agreeing sources are enough to aggregate; every extra reveal
    // spends against the server's per-IP download-page rate limit.
    if ((totals.get(probe.total) || 0) >= 2) break;
  }
  if (probed.length < 2) return null;
  const canonicalTotal = [...totals.entries()].sort((a, b) => b[1] - a[1])[0][0];
  for (const p of probed) {
    if (p.total !== canonicalTotal) continue;
    pool.push({ mirror: p.mirror, target: p.target, failures: 0, healthRecorded: false });
    if (canonicalName === fallbackName && p.fileName) canonicalName = sanitizeFileName(p.fileName, fallbackName);
  }
  if (pool.length < 2 || canonicalTotal < 8 * 1024 * 1024) return null;

  const total = canonicalTotal;
  assertSafeDownloadArtifact(canonicalName, total, game.expectedSizeBytes);
  const segmentSize = Math.min(
    8 * 1024 * 1024,
    Math.max(256 * 1024, Math.ceil(total / (pool.length * 6)))
  );
  const segments: MultiSegment[] = [];
  for (let start = 0, i = 0; start < total; start += segmentSize, i++) {
    segments.push({ index: i, start, end: Math.min(total - 1, start + segmentSize - 1) });
  }

  const workDir = path.join(destDir, '.lz-multi', taskId);
  await fsp.mkdir(workDir, { recursive: true });
  const manifestPath = path.join(workDir, 'multi-manifest.json');
  const segPath = (index: number) => path.join(workDir, `seg-${index}.bin`);
  const completed = new Set<number>();
  try {
    const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as MultiManifest;
    if (manifest.totalBytes === total && manifest.segmentSize === segmentSize) {
      for (const index of manifest.completed || []) {
        const seg = segments[index];
        if (!seg) continue;
        try {
          const st = await fsp.stat(segPath(index));
          if (st.size === seg.end - seg.start + 1) completed.add(index);
        } catch {
          // segment missing/corrupt — will be re-fetched
        }
      }
    }
  } catch {
    // no manifest — fresh download
  }
  let manifestChain: Promise<void> = Promise.resolve();
  const writeManifest = () => {
    const payload: MultiManifest = {
      totalBytes: total,
      segmentSize,
      canonicalName,
      completed: [...completed].sort((a, b) => a - b),
    };
    manifestChain = manifestChain
      .then(async () => {
        const tmp = `${manifestPath}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(payload), 'utf8');
        await fsp.rename(tmp, manifestPath);
      })
      .catch(() => undefined);
    return manifestChain;
  };
  await writeManifest();

  let completedBytes = 0;
  for (const index of completed) completedBytes += segments[index].end - segments[index].start + 1;
  const segWritten = new Map<number, number>();
  let lastProgressAt = 0;
  let lastProgressBytes = completedBytes;
  const reportProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastProgressAt < 300) return;
    let inflight = 0;
    for (const n of segWritten.values()) inflight += n;
    const downloaded = completedBytes + inflight;
    const dt = Math.max(0.05, (now - lastProgressAt) / 1000);
    const speed = lastProgressAt > 0 ? Math.max(0, (downloaded - lastProgressBytes) / dt) : 0;
    lastProgressAt = now;
    lastProgressBytes = downloaded;
    updateTask(taskId, {
      stage: 'downloading',
      stageMessage: `Downloading ${canonicalName}...`,
      fileName: canonicalName,
      totalBytes: total,
      downloadedBytes: downloaded,
      progress: Math.min(99, Math.round((downloaded / total) * 100)),
      speedBytesPerSec: speed,
      etaSeconds: speed > 0 && downloaded < total ? Math.round((total - downloaded) / speed) : undefined,
      canResume: true,
    });
  };

  const internal = new AbortController();
  const onOuterAbort = () => internal.abort();
  signal.addEventListener('abort', onOuterAbort, { once: true });
  const inFlight = new Set<number>();
  const attempts = new Map<number, number>();
  let fatal: Error | null = null;

  const fetchSegment = async (src: SegmentSource, seg: MultiSegment, tmpPath: string): Promise<void> => {
    const headers: Record<string, string> = {
      'User-Agent': userAgent(),
      ...(src.target.headers || {}),
      Range: `bytes=${seg.start}-${seg.end}`,
    };
    const res = await fetch(src.target.url, {
      headers,
      redirect: 'follow',
      signal: internal.signal,
    });
    if (res.status !== 206) throw new Error(`segment HTTP ${res.status}`);
    if (!res.body) throw new Error('empty segment stream');
    const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
    const throttleDivisor = Math.max(1, pool.length);
    const throttler = new BandwidthThrottleStream(() => {
      const lim = getSettings().speedLimitKBps || 0;
      return lim > 0 ? Math.max(16, Math.floor(lim / throttleDivisor)) : 0;
    });
    const out = fs.createWriteStream(tmpPath);
    throttler.on('data', (chunk: Buffer) => {
      segWritten.set(seg.index, (segWritten.get(seg.index) || 0) + chunk.length);
      reportProgress();
    });
    await pipeline(nodeStream, throttler, out);
  };

  const worker = async (src: SegmentSource): Promise<void> => {
    while (!fatal && !internal.signal.aborted) {
      let segIndex = -1;
      for (let i = 0; i < segments.length; i++) {
        if (!completed.has(i) && !inFlight.has(i)) {
          segIndex = i;
          break;
        }
      }
      if (segIndex === -1) return;
      inFlight.add(segIndex);
      const seg = segments[segIndex];
      const tmpPath = `${segPath(segIndex)}.tmp`;
      try {
        await fetchSegment(src, seg, tmpPath);
        const expected = seg.end - seg.start + 1;
        const st = await fsp.stat(tmpPath);
        if (st.size !== expected) throw new Error(`segment size ${st.size} != ${expected}`);
        await fsp.rename(tmpPath, segPath(segIndex));
        completed.add(segIndex);
        completedBytes += expected;
        segWritten.delete(segIndex);
        inFlight.delete(segIndex);
        if (!src.healthRecorded) {
          recordMirrorHealth(src.mirror, 'ok');
          src.healthRecorded = true;
        }
        await writeManifest();
        reportProgress(true);
      } catch (err: unknown) {
        inFlight.delete(segIndex);
        segWritten.delete(segIndex);
        await fsp.unlink(tmpPath).catch(() => undefined);
        if (signal.aborted || internal.signal.aborted) return;
        const msg = errorMessage(err);
        src.failures++;
        recordMirrorHealth(src.mirror, classifyMirrorError(msg), msg);
        appendLog(taskId, `${src.mirror.hostLabel} segment ${segIndex + 1} failed: ${msg}`);
        const tries = (attempts.get(segIndex) || 0) + 1;
        attempts.set(segIndex, tries);
        if (tries >= 3) {
          fatal = new Error(`segment ${segIndex + 1} failed on every source: ${msg}`);
          internal.abort();
          return;
        }
        if (src.failures >= 3) return; // source exhausted; others keep working
      }
    }
  };

  appendLog(
    taskId,
    `Multi-source: ${pool.length} hosts (${pool.map((s) => s.mirror.hostLabel).join(', ')}), ${segments.length} segments of ${Math.round(segmentSize / 1024)} KiB`
  );
  reportProgress(true);
  try {
    await Promise.all(pool.map((src) => worker(src)));
  } finally {
    signal.removeEventListener('abort', onOuterAbort);
  }
  if (signal.aborted) {
    throw tasks.get(taskId)?.pauseRequested ? new PauseAbortError() : new Error('Cancelled');
  }
  if (fatal) throw fatal;
  if (completed.size !== segments.length) {
    throw new Error(`multi-source incomplete: ${completed.size}/${segments.length} segments`);
  }

  // Assemble segments in order into the canonical file.
  const payloadPath = path.join(workDir, 'payload.bin');
  async function* concatSegments() {
    for (const seg of segments) {
      for await (const chunk of fs.createReadStream(segPath(seg.index))) {
        yield chunk as Buffer;
      }
    }
  }
  await pipeline(Readable.from(concatSegments()), fs.createWriteStream(payloadPath));
  const actualSize = (await fsp.stat(payloadPath)).size;
  if (actualSize !== total) throw new Error(`assembled size ${actualSize} != ${total}`);

  let checksumVerified: 'sha256' | 'md5' | 'none' = 'none';
  const expectedHash = pool.map((s) => s.target.expectedHash).find(Boolean);
  if (expectedHash) {
    const ok = await verifyFileHash(payloadPath, expectedHash);
    if (!ok) {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      throw new Error('multi-source checksum mismatch after assembly (discarded)');
    }
    checksumVerified = expectedHash.algorithm;
  }

  const finalPath = path.join(destDir, canonicalName);
  await fsp.unlink(finalPath).catch(() => undefined);
  await fsp.rename(payloadPath, finalPath);
  await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  assertSafeDownloadArtifact(canonicalName, actualSize, game.expectedSizeBytes);
  return { filePath: finalPath, fileName: canonicalName, checksumVerified };
}

async function downloadHttpStream(
  taskId: string,
  target: ResolvedStreamTarget,
  destDir: string,
  fallbackFileName: string,
  expectedGameBytes: number | undefined,
  signal: AbortSignal
): Promise<{ filePath: string; fileName: string; totalBytes: number }> {
  await fsp.mkdir(destDir, { recursive: true });
  const entry = tasks.get(taskId);
  if (entry?.resumeSpec) {
    entry.resumeSpec.lastHttpTarget = target;
  }

  // Check if we have a partial `.part` file we can resume with HTTP Range
  const tentativeName = sanitizeFileName(
    target.fileName || entry?.task.fileName || fallbackFileName,
    fallbackFileName
  );
  const tentativePart = path.join(destDir, `${tentativeName}.part`);
  let resumeOffset: number;
  try {
    resumeOffset = (await fsp.stat(tentativePart)).size;
  } catch {
    resumeOffset = 0;
  }

  const reqHeaders: Record<string, string> = {
    'User-Agent': userAgent(),
    ...(target.headers || {}),
  };
  if (resumeOffset > 0) {
    reqHeaders.Range = `bytes=${resumeOffset}-`;
    appendLog(taskId, `Requesting HTTP Range resume from byte ${resumeOffset.toLocaleString()}`);
  }

  let res = await fetch(target.url, {
    signal,
    redirect: 'follow',
    headers: reqHeaders,
  });

  // If server returns 416 Range Not Satisfiable, restart cleanly from 0
  if (res.status === 416 && resumeOffset > 0) {
    resumeOffset = 0;
    delete reqHeaders.Range;
    res = await fetch(target.url, { signal, redirect: 'follow', headers: reqHeaders });
  }

  if (!res.ok && res.status !== 206) {
    throw new Error(`Host returned HTTP ${res.status}`);
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    throw new Error('Host returned an HTML page instead of a file stream (link expired or verification required)');
  }

  const isPartial = res.status === 206 && resumeOffset > 0;
  if (!isPartial) resumeOffset = 0;

  const cdName = parseContentDispositionFilename(res.headers.get('content-disposition'));
  let urlName: string;
  try {
    urlName = decodeURIComponent(path.basename(new URL(res.url).pathname));
  } catch {
    urlName = '';
  }

  const fileName = sanitizeFileName(target.fileName || cdName || urlName, fallbackFileName);
  const contentLen = Number(res.headers.get('content-length')) || 0;
  const totalBytes = isPartial
    ? resumeOffset + contentLen
    : contentLen || target.totalBytes || 0;

  assertSafeDownloadArtifact(fileName, totalBytes, expectedGameBytes);

  const tempPath = path.join(destDir, `${fileName}.part`);
  const finalPath = path.join(destDir, fileName);

  // If server gave a different final filename than tentative, migrate the `.part` file cleanly
  if (isPartial && tentativePart !== tempPath && (await pathExists(tentativePart))) {
    await fsp.rename(tentativePart, tempPath);
  }

  updateTask(
    taskId,
    {
      stage: 'downloading',
      stageMessage: isPartial ? `Resuming ${fileName}...` : `Downloading ${fileName}...`,
      fileName,
      totalBytes,
      downloadedBytes: resumeOffset,
      progress: totalBytes > 0 ? Math.min(99, Math.round((resumeOffset / totalBytes) * 100)) : 0,
      canResume: true,
    },
    true
  );

  if (!res.body) throw new Error('Empty response stream from host');

  const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  const throttler = new BandwidthThrottleStream(() => getSettings().speedLimitKBps || 0);
  const out = fs.createWriteStream(tempPath, { flags: isPartial ? 'a' : 'w' });

  let downloaded = resumeOffset;
  let lastBytes = resumeOffset;
  let lastTick = Date.now();

  try {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        nodeStream.destroy();
        throttler.destroy();
        out.end();
        const isPaused = tasks.get(taskId)?.pauseRequested;
        reject(isPaused ? new PauseAbortError() : new Error('Cancelled'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      throttler.on('data', (chunk: Buffer) => {
        downloaded += chunk.length;
        const now = Date.now();
        const dt = (now - lastTick) / 1000;
        if (dt >= 0.3) {
          const speed = (downloaded - lastBytes) / dt;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
          const eta = totalBytes > 0 && speed > 0 ? (totalBytes - downloaded) / speed : undefined;
          lastBytes = downloaded;
          lastTick = now;
          updateTask(taskId, {
            downloadedBytes: downloaded,
            totalBytes,
            speedBytesPerSec: speed,
            etaSeconds: eta,
            progress: pct,
          });
        }
      });

      nodeStream.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        throttler.destroy();
        out.destroy();
        reject(err);
      });
      throttler.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        nodeStream.destroy();
        out.destroy();
        reject(err);
      });
      out.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        nodeStream.destroy();
        throttler.destroy();
        reject(err);
      });
      out.on('finish', () => {
        signal.removeEventListener('abort', onAbort);
        if (tasks.get(taskId)?.pauseRequested) {
          reject(new PauseAbortError());
        } else {
          resolve();
        }
      });

      nodeStream.pipe(throttler).pipe(out);
    });
  } catch (err) {
    // Keep `.part` intact when paused so Range resume continues seamlessly!
    if (!(err instanceof PauseAbortError)) {
      await fsp.unlink(tempPath).catch(() => undefined);
    }
    throw err;
  }

  await fsp.unlink(finalPath).catch(() => undefined);
  await fsp.rename(tempPath, finalPath);

  const actualSize = (await fsp.stat(finalPath)).size;
  assertSafeDownloadArtifact(fileName, actualSize, expectedGameBytes);

  return { filePath: finalPath, fileName, totalBytes: actualSize };
}

async function downloadMegaStream(
  taskId: string,
  megaUrl: string,
  destDir: string,
  fallbackFileName: string,
  expectedGameBytes: number | undefined,
  signal: AbortSignal
): Promise<{ filePath: string; fileName: string; totalBytes: number }> {
  await fsp.mkdir(destDir, { recursive: true });
  updateTask(taskId, { stage: 'resolving_host', stageMessage: 'Connecting to MEGA encrypted storage...' }, true);

  const file = MegaFile.fromURL(megaUrl);
  await new Promise<void>((resolve, reject) => {
    file.loadAttributes((err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  if (signal.aborted) {
    throw tasks.get(taskId)?.pauseRequested ? new PauseAbortError() : new Error('Cancelled');
  }

  let targetFile: MegaFile = file;
  if (file.directory && Array.isArray(file.children) && file.children.length > 0) {
    const filesOnly = file.children.filter((c) => !c.directory);
    filesOnly.sort((a, b) => (b.size || 0) - (a.size || 0));
    if (filesOnly.length === 0) throw new Error('MEGA folder contains no downloadable files');
    targetFile = filesOnly[0];
  }

  const fileName = sanitizeFileName(targetFile.name || fallbackFileName, fallbackFileName);
  const totalBytes = targetFile.size || 0;
  assertSafeDownloadArtifact(fileName, totalBytes, expectedGameBytes);

  const tempPath = path.join(destDir, `${fileName}.part`);
  const finalPath = path.join(destDir, fileName);

  // MEGA supports byte `start` offset natively!
  let startOffset: number;
  try {
    startOffset = (await fsp.stat(tempPath)).size;
    if (startOffset >= totalBytes) startOffset = 0;
  } catch {
    startOffset = 0;
  }

  updateTask(
    taskId,
    {
      stage: 'downloading',
      stageMessage: startOffset > 0 ? `Resuming ${fileName} via MEGA...` : `Downloading ${fileName} via MEGA...`,
      fileName,
      totalBytes,
      downloadedBytes: startOffset,
      progress: totalBytes > 0 ? Math.min(99, Math.round((startOffset / totalBytes) * 100)) : 0,
      canResume: true,
    },
    true
  );

  const dlStream = targetFile.download(startOffset > 0 ? { start: startOffset } : {});
  const throttler = new BandwidthThrottleStream(() => getSettings().speedLimitKBps || 0);
  const out = fs.createWriteStream(tempPath, { flags: startOffset > 0 ? 'a' : 'w' });

  let downloaded = startOffset;
  let lastBytes = startOffset;
  let lastTick = Date.now();

  try {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        dlStream.destroy();
        throttler.destroy();
        out.end();
        reject(tasks.get(taskId)?.pauseRequested ? new PauseAbortError() : new Error('Cancelled'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      throttler.on('data', (chunk: Buffer) => {
        downloaded += chunk.length;
        const now = Date.now();
        const dt = (now - lastTick) / 1000;
        if (dt >= 0.3) {
          const speed = (downloaded - lastBytes) / dt;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
          const eta = totalBytes > 0 && speed > 0 ? (totalBytes - downloaded) / speed : undefined;
          lastBytes = downloaded;
          lastTick = now;
          updateTask(taskId, {
            downloadedBytes: downloaded,
            totalBytes,
            speedBytesPerSec: speed,
            etaSeconds: eta,
            progress: pct,
          });
        }
      });

      dlStream.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        throttler.destroy();
        out.destroy();
        reject(err);
      });
      throttler.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        dlStream.destroy();
        out.destroy();
        reject(err);
      });
      out.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        dlStream.destroy();
        throttler.destroy();
        reject(err);
      });
      out.on('finish', () => {
        signal.removeEventListener('abort', onAbort);
        if (tasks.get(taskId)?.pauseRequested) reject(new PauseAbortError());
        else resolve();
      });

      dlStream.pipe(throttler).pipe(out);
    });
  } catch (err) {
    if (!(err instanceof PauseAbortError)) {
      await fsp.unlink(tempPath).catch(() => undefined);
    }
    throw err;
  }

  await fsp.unlink(finalPath).catch(() => undefined);
  await fsp.rename(tempPath, finalPath);
  const actualSize = (await fsp.stat(finalPath)).size;

  return { filePath: finalPath, fileName, totalBytes: actualSize };
}

async function executeSingleMirror(
  taskId: string,
  game: GameDetail,
  mirror: MirrorLink,
  destDir: string,
  signal: AbortSignal
): Promise<{ filePath: string; fileName: string; checksumVerified: 'sha256' | 'md5' | 'none' }> {
  const hostMeta = getHostMeta(mirror.host);
  updateTask(
    taskId,
    {
      host: hostMeta.label,
      stage: 'resolving_transfer',
      stageMessage: `Preparing ${hostMeta.label} link...`,
    },
    true
  );

  let resolvedUrl = mirror.directUrl || '';
  if (mirror.token) {
    appendLog(taskId, `Resolving LewdZone transfer token for ${hostMeta.label}...`);
    const transfer = await resolveTransferToken(mirror.token, {
      signal,
      onCountdown: (rem, total) => {
        updateTask(taskId, {
          stage: 'waiting_transfer',
          stageMessage:
            rem > 0
              ? `Preparing ${hostMeta.label} mirror (${rem}s)...`
              : `Revealing ${hostMeta.label} URL...`,
          progress: Math.round(((total - rem) / Math.max(1, total)) * 10),
        });
      },
    });

    if (transfer.requiresInteractiveTransfer && transfer.transferPageUrl) {
      appendLog(taskId, 'LewdZone transfer requested human verification — opening Safe Download View');
      updateTask(
        taskId,
        {
          stage: 'awaiting_user_verification',
          stageMessage: 'Complete verification in Safe Download View...',
        },
        true
      );
      const inter = await runInteractiveDownload({
        parentWindow: mainWindowRef,
        url: transfer.transferPageUrl,
        hostSlug: mirror.host,
        gameTitle: game.title,
        destDir,
        expectedGameBytes: game.expectedSizeBytes,
        signal,
        onStatus: (m) => updateTask(taskId, { stageMessage: m }),
        onDownloadStarted: (fn, tb) =>
          updateTask(
            taskId,
            { stage: 'downloading', fileName: fn, totalBytes: tb, stageMessage: `Downloading ${fn}...` },
            true
          ),
        onProgress: (dl, tot, spd) =>
          updateTask(taskId, {
            downloadedBytes: dl,
            totalBytes: tot,
            speedBytesPerSec: spd,
            progress: tot > 0 ? Math.min(99, Math.round((dl / tot) * 100)) : 0,
            etaSeconds: tot > 0 && spd > 0 ? (tot - dl) / spd : undefined,
          }),
      });
      return { filePath: inter.filePath, fileName: inter.fileName, checksumVerified: 'none' };
    }
    resolvedUrl = transfer.url;
  }

  if (!resolvedUrl) throw new Error('Mirror produced an empty destination URL');
  appendLog(taskId, `Resolved ${hostMeta.label}: ${new URL(resolvedUrl).hostname}`);

  updateTask(taskId, { stage: 'resolving_host', stageMessage: `Connecting to ${hostMeta.label}...` }, true);
  const target = await resolveHostDownload(mirror.host, resolvedUrl, {
    signal,
    onStatus: (msg) => updateTask(taskId, { stageMessage: msg }),
  });

  const fallbackName = sanitizeFileName(`${game.slug}-${game.version || 'latest'}.zip`);

  if (target.kind === 'interactive') {
    appendLog(taskId, `Opening Safe Download View for ${hostMeta.label} (${target.reason || 'verification required'})`);
    updateTask(
      taskId,
      {
        stage: 'awaiting_user_verification',
        stageMessage: `Complete verification / click Download in Safe Download View (${hostMeta.label})...`,
      },
      true
    );
    const inter = await runInteractiveDownload({
      parentWindow: mainWindowRef,
      url: target.url,
      hostSlug: mirror.host,
      gameTitle: game.title,
      destDir,
      expectedGameBytes: game.expectedSizeBytes,
      signal,
      onStatus: (msg) => updateTask(taskId, { stageMessage: msg }),
      onDownloadStarted: (fn, tb) =>
        updateTask(
          taskId,
          { stage: 'downloading', fileName: fn, totalBytes: tb, stageMessage: `Downloading ${fn}...` },
          true
        ),
      onProgress: (dl, tot, spd) =>
        updateTask(taskId, {
          downloadedBytes: dl,
          totalBytes: tot,
          speedBytesPerSec: spd,
          progress: tot > 0 ? Math.min(99, Math.round((dl / tot) * 100)) : 0,
          etaSeconds: tot > 0 && spd > 0 ? (tot - dl) / spd : undefined,
        }),
    });
    return { filePath: inter.filePath, fileName: inter.fileName, checksumVerified: 'none' };
  }

  let downloaded: { filePath: string; fileName: string; totalBytes: number };
  if (target.kind === 'mega') {
    downloaded = await downloadMegaStream(
      taskId,
      target.url,
      destDir,
      fallbackName,
      game.expectedSizeBytes,
      signal
    );
  } else {
    downloaded = await downloadHttpStream(
      taskId,
      target,
      destDir,
      fallbackName,
      game.expectedSizeBytes,
      signal
    );
  }

  let checksumVerified: 'sha256' | 'md5' | 'none' = 'none';
  if (target.expectedHash) {
    updateTask(
      taskId,
      {
        stage: 'verifying',
        stageMessage: `Verifying ${target.expectedHash.algorithm.toUpperCase()} integrity...`,
        progress: 99,
      },
      true
    );
    const ok = await verifyFileHash(downloaded.filePath, target.expectedHash);
    if (!ok) {
      await fsp.unlink(downloaded.filePath).catch(() => undefined);
      throw new Error(`${target.expectedHash.algorithm.toUpperCase()} checksum mismatch — archive corrupted`);
    }
    checksumVerified = target.expectedHash.algorithm;
    appendLog(taskId, `${checksumVerified.toUpperCase()} integrity check passed`);
  }

  return { filePath: downloaded.filePath, fileName: downloaded.fileName, checksumVerified };
}

/**
 * Extracts downloaded archive(s) into `<libraryDir>/<slug>/`.
 * If updating an existing installed game, automatically snapshots saves first and preserves local save dirs in-place!
 */
async function finalizeInstall(
  taskId: string,
  game: GameDetail,
  platform: MirrorPlatform,
  downloadedPaths: string[],
  checksumVerified: 'sha256' | 'md5' | 'none',
  signal: AbortSignal,
  source: 'smart' | 'mirror' | 'split' = 'smart'
): Promise<void> {
  const settings = getSettings();
  const existing = getLibraryGame(game.slug);
  const installDir = existing?.installDir || path.join(settings.libraryDir, game.slug);
  await fsp.mkdir(installDir, { recursive: true });

  // Pre-update automatic save backup + local in-folder save preservation
  let restoreLocalSaves: (() => Promise<void>) | null = null;
  if (existing && (await pathExists(installDir))) {
    const bk = await backupGameSaves(
      game.slug,
      `Pre-update auto-backup (from v${existing.installedVersion})`
    );
    if (bk.ok) {
      appendLog(taskId, `Pre-update save backup created (${bk.snapshot?.fileCount} file(s))`);
    }
    restoreLocalSaves = await stashLocalSavesForInPlaceUpdate(installDir);
  }

  const primaryArchive = downloadedPaths[0];
  let diskSizeBytes: number;

  try {
    if (isSupportedArchive(primaryArchive)) {
      updateTask(
        taskId,
        {
          stage: 'extracting',
          stageMessage: `Extracting ${path.basename(primaryArchive)}...`,
          progress: 0,
          speedBytesPerSec: 0,
          etaSeconds: undefined,
          checksumVerified,
        },
        true
      );
      appendLog(taskId, `Extracting to ${installDir}...`);
      const extracted = await extractArchive(primaryArchive, installDir, {
        signal,
        onProgress: (pct, detail) => updateTask(taskId, { progress: pct, stageMessage: detail }),
      });
      diskSizeBytes = extracted.diskSizeBytes;
      appendLog(taskId, `Extracted with ${extracted.toolLabel}`);

      if (settings.autoDeleteArchives) {
        for (const p of downloadedPaths) {
          await fsp.unlink(p).catch(() => undefined);
        }
        appendLog(taskId, 'Cleaned up downloaded archive(s)');
      }
    } else {
      const destFile = path.join(installDir, path.basename(primaryArchive));
      await fsp.copyFile(primaryArchive, destFile);
      diskSizeBytes = await computeDirectorySize(installDir);
      if (settings.autoDeleteArchives) {
        await fsp.unlink(primaryArchive).catch(() => undefined);
      }
    }
  } finally {
    if (restoreLocalSaves) {
      await restoreLocalSaves();
      appendLog(taskId, 'Preserved existing local save files in-place');
    }
  }

  const discovered = await discoverLaunchTarget(installDir, game.engine, game.title, platform);
  upsertLibraryGame({
    slug: game.slug,
    postId: game.postId,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    coverUrl: game.coverUrl,
    installedVersion: game.version || 'Installed',
    latestKnownVersion: game.version || undefined,
    hasUpdate: false,
    managedByLauncher: true,
    installDir,
    executablePath: discovered.executablePath,
    executableType: discovered.executableType,
    platform,
    diskSizeBytes,
    installedAt: existing?.installedAt || Date.now(),
    playtimeSeconds: existing?.playtimeSeconds || 0,
    favorite: existing?.favorite || false,
    collections: existing?.collections || [],
    tags: game.tags.map((t) => t.label),
  });

  // Sidecar identity for library scans (see libraryScan.ts). Carries
  // the full catalog metadata from the detail fetch at install time.
  const { hasCover: bundledCover } = await writeGameMetadata(installDir, {
    slug: game.slug,
    title: game.title,
    developer: game.developer,
    engine: game.engine,
    version: game.version || 'Installed',
    platform,
    postId: game.postId,
    coverUrl: game.coverUrl,
    tags: game.tags.map((t) => t.label),
    executablePath: discovered.executablePath,
    executableType: discovered.executableType,
    source,
    installedAt: existing?.installedAt || Date.now(),
    url: game.url || undefined,
    state: game.state || undefined,
    censorship: game.censorship || undefined,
    synopsis: game.synopsis || undefined,
    screenshots: game.screenshots?.length ? game.screenshots : undefined,
    ratingAverage: game.rating?.average,
    ratingVotes: game.rating?.votes,
    releaseDate: game.releaseDate || undefined,
    views: game.views || undefined,
    expectedSizeBytes: game.expectedSizeBytes,
    developerUrl: game.developerUrl,
  });
  if (bundledCover) {
    patchLibraryGame(game.slug, { coverUrl: sidecarCoverUrl(game.slug) });
  }

  appendLog(
    taskId,
    discovered.executablePath
      ? `Installed & ready (${path.basename(discovered.executablePath)})`
      : 'Installed to library (select launch target in Library)'
  );

  updateTask(
    taskId,
    {
      stage: 'completed',
      stageMessage: existing ? `Updated in-place to v${game.version || 'latest'}` : 'Installed & ready to play',
      progress: 100,
      installDir,
      checksumVerified,
      canResume: false,
      finishedAt: Date.now(),
    },
    true
  );

  // Desktop notification on completed install
  if (settings.desktopNotifications && Notification?.isSupported?.()) {
    try {
      const n = new Notification({
        icon: resolveAppIconPath(),
        title: existing ? `${game.title} Updated` : `${game.title} Ready to Play`,
        body: existing
          ? `Updated in-place to v${game.version || 'latest'} with saves preserved.`
          : `Installed to your Library. Click to open LewdZone Launcher.`,
      });
      n.on('click', () => {
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
          if (mainWindowRef.isMinimized()) mainWindowRef.restore();
          mainWindowRef.show();
          mainWindowRef.focus();
        }
      });
      n.show();
    } catch {
      // ignore notification errors on unsupported desktops
    }
  }
}

function createTaskShell(
  game: GameDetail,
  platform: MirrorPlatform,
  variant: string,
  hostLabel: string,
  resumeSpec: ResumeJobSpec
): ActiveTaskState {
  initDownloadManager();
  const id = `dl-${game.slug}-${Date.now()}`;
  const task: DownloadTask = {
    id,
    gameSlug: game.slug,
    gameTitle: game.title,
    gameVersion: game.version || '',
    gameCover: game.coverUrl,
    gameEngine: game.engine,
    gameDeveloper: game.developer,
    platform,
    variant,
    host: hostLabel,
    stage: 'queued',
    stageMessage: 'Queued...',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: game.expectedSizeBytes || 0,
    speedBytesPerSec: 0,
    canResume: true,
    attemptsLog: [],
    startedAt: Date.now(),
  };
  const entry: ActiveTaskState = {
    task,
    abortController: new AbortController(),
    pauseRequested: false,
    resumeSpec,
  };
  tasks.set(id, entry);
  queueOrder.push(id);
  emitTasks(true);
  return entry;
}

/**
 * Starts queued downloads up to `settings.maxConcurrentDownloads`.
 */
export function pumpDownloadQueue(): void {
  const maxConc = Math.max(1, Math.min(4, getSettings().maxConcurrentDownloads || 2));
  if (runningTaskIds.size >= maxConc) return;

  for (const id of queueOrder) {
    if (runningTaskIds.size >= maxConc) break;
    const entry = tasks.get(id);
    if (!entry || runningTaskIds.has(id)) continue;
    if (entry.task.stage === 'queued' && entry.resumeSpec) {
      runTaskPipeline(entry);
    }
  }
}

function runTaskPipeline(entry: ActiveTaskState): void {
  const { id } = entry.task;
  const spec = entry.resumeSpec;
  if (!spec) return;
  if (runningTaskIds.has(id)) return;
  runningTaskIds.add(id);
  entry.pauseRequested = false;
  entry.abortController = new AbortController();
  const { signal } = entry.abortController;

  (async () => {
    try {
      // Fast-path HTTP Range resume if we already have a cached direct HTTP target!
      if (spec.lastHttpTarget && spec.mode !== 'split') {
        try {
          appendLog(id, 'Attempting direct HTTP Range resume...');
          const fallbackName = sanitizeFileName(`${spec.game.slug}-${spec.game.version || 'latest'}.zip`);
          const dl = await downloadHttpStream(
            id,
            spec.lastHttpTarget,
            spec.destDir,
            fallbackName,
            spec.game.expectedSizeBytes,
            signal
          );
          let verified: 'sha256' | 'md5' | 'none' = 'none';
          if (spec.lastHttpTarget.expectedHash) {
            updateTask(id, { stage: 'verifying', stageMessage: 'Verifying integrity...' }, true);
            const ok = await verifyFileHash(dl.filePath, spec.lastHttpTarget.expectedHash);
            if (!ok) throw new Error('Checksum mismatch after resume');
            verified = spec.lastHttpTarget.expectedHash.algorithm;
          }
          await finalizeInstall(id, spec.game, spec.platform, [dl.filePath], verified, signal);
          return;
        } catch (resumeErr: unknown) {
          if (resumeErr instanceof PauseAbortError || entry.pauseRequested) throw new PauseAbortError({ cause: resumeErr });
          if (signal.aborted) throw new Error('Cancelled', { cause: resumeErr });
          appendLog(id, `Direct resume link expired (${errorMessage(resumeErr)}); re-resolving mirror...`);
          spec.lastHttpTarget = undefined;
        }
      }

      if (spec.mode === 'smart') {
        const settings = getSettings();
        const candidates = rankMirrorsForSmartInstall(
          spec.game.mirrors,
          spec.platform,
          settings.mirrorPriority,
          spec.variant
        );
        const singleCandidates = candidates.filter((m) => !m.splitPart);

        // Split-only releases: assemble the complete part set
        // automatically (per-part multi-source, then per-part sequential
        // failover) — no manual part/mirror picking anywhere.
        if (singleCandidates.length === 0 && candidates.some((m) => m.splitPart)) {
          const groups = new Map<string, MirrorLink[]>();
          for (const m of candidates.filter((x) => x.splitPart)) {
            const key = m.splitGroup || m.variant;
            groups.set(key, [...(groups.get(key) || []), m]);
          }
          let bestGroup: MirrorLink[] | null = null;
          let bestParts: number[] = [];
          for (const group of groups.values()) {
            const parts = [...new Set(group.map((m) => m.splitPart as number))].sort((a, b) => a - b);
            const contiguous = parts.every((p, i) => p === i + 1);
            if (contiguous && parts.length > bestParts.length) {
              bestGroup = group;
              bestParts = parts;
            }
          }
          if (!bestGroup) throw new Error('Split archive is incomplete (missing parts for this platform).');
          const downloadedFiles: string[] = [];
          let verified: 'sha256' | 'md5' | 'none' = 'none';
          for (let pi = 0; pi < bestParts.length; pi++) {
            if (signal.aborted) throw entry.pauseRequested ? new PauseAbortError() : new Error('Cancelled');
            const partNum = bestParts[pi];
            updateTask(id, { partIndex: pi + 1, partTotal: bestParts.length }, true);
            const partMirrors = bestGroup.filter((m) => m.splitPart === partNum);
            let partResult: Awaited<ReturnType<typeof executeSingleMirror>> | null = null;
            let partError = '';
            try {
              const multi = await tryMultiSourceDownload(id, spec.game, partMirrors, spec.destDir, signal, {
                allowSplit: true,
              });
              if (multi) partResult = { ...multi };
            } catch (err: unknown) {
              if (err instanceof PauseAbortError || entry.pauseRequested) throw new PauseAbortError({ cause: err });
              if (signal.aborted || errorMessage(err) === 'Cancelled') throw new Error('Cancelled', { cause: err });
              partError = errorMessage(err);
              appendLog(id, `Part ${partNum} multi-source failed (${partError}); trying its mirrors sequentially...`);
            }
            if (!partResult) {
              for (const mirror of partMirrors) {
                try {
                  partResult = await executeSingleMirror(id, spec.game, mirror, spec.destDir, signal);
                  recordMirrorHealth(mirror, 'ok');
                  break;
                } catch (err: unknown) {
                  if (err instanceof PauseAbortError || entry.pauseRequested) throw new PauseAbortError({ cause: err });
                  if (signal.aborted || errorMessage(err) === 'Cancelled') throw new Error('Cancelled', { cause: err });
                  partError = errorMessage(err);
                  recordMirrorHealth(mirror, classifyMirrorError(partError), partError);
                }
              }
            }
            if (!partResult) throw new Error(`Split part ${partNum} failed: ${partError || 'no working mirror'}`);
            downloadedFiles.push(partResult.filePath);
            verified = partResult.checksumVerified;
          }
          await finalizeInstall(id, spec.game, spec.platform, downloadedFiles, verified, signal, 'split');
          return;
        }

        // Multi-source first: when 2+ native mirrors support Range for
        // the same total size, aggregate them segment-wise. Falls back
        // to the sequential smart path when not applicable/failed.
        try {
          const multi = await tryMultiSourceDownload(id, spec.game, singleCandidates, spec.destDir, signal);
          if (multi) {
            appendLog(id, 'Multi-source download complete');
            await finalizeInstall(id, spec.game, spec.platform, [multi.filePath], multi.checksumVerified, signal);
            return;
          }
        } catch (err: unknown) {
          if (err instanceof PauseAbortError || entry.pauseRequested) throw new PauseAbortError({ cause: err });
          if (signal.aborted || errorMessage(err) === 'Cancelled') throw new Error('Cancelled', { cause: err });
          appendLog(id, `Multi-source unavailable (${errorMessage(err)}); trying mirrors sequentially...`);
        }

        let lastError = 'All mirrors failed';
        for (let i = 0; i < singleCandidates.length; i++) {
          if (signal.aborted) break;
          const mirror = singleCandidates[i];
          try {
            appendLog(id, `Trying mirror ${i + 1}/${singleCandidates.length}: ${mirror.hostLabel} (${mirror.variant})`);
            const res = await executeSingleMirror(id, spec.game, mirror, spec.destDir, signal);
            recordMirrorHealth(mirror, 'ok');
            await finalizeInstall(id, spec.game, mirror.platform, [res.filePath], res.checksumVerified, signal);
            return;
          } catch (err: unknown) {
            if (err instanceof PauseAbortError || entry.pauseRequested) throw new PauseAbortError({ cause: err });
            if (signal.aborted || errorMessage(err) === 'Cancelled') throw new Error('Cancelled', { cause: err });
            lastError = errorMessage(err);
            recordMirrorHealth(mirror, classifyMirrorError(lastError), lastError);
            appendLog(id, `${mirror.hostLabel} failed: ${lastError}`);
            // Rate-limited by the transfer service: stop here instead of
            // burning every remaining mirror (which only extends the
            // cooldown). The task stays failed/retryable via its sidecar.
            if (isRateLimitError(lastError)) break;
          }
        }
        throw new Error(lastError);
      } else if (spec.mode === 'mirror' && spec.mirror) {
        try {
          const res = await executeSingleMirror(id, spec.game, spec.mirror, spec.destDir, signal);
          recordMirrorHealth(spec.mirror, 'ok');
          await finalizeInstall(id, spec.game, spec.mirror.platform, [res.filePath], res.checksumVerified, signal, 'mirror');
        } catch (err: unknown) {
          if (!(err instanceof PauseAbortError) && !signal.aborted && errorMessage(err) !== 'Cancelled') {
            const msg = errorMessage(err);
            recordMirrorHealth(spec.mirror, classifyMirrorError(msg), msg);
          }
          throw err;
        }
      } else if (spec.mode === 'split' && spec.mirrors && spec.mirrors.length > 0) {
        const sorted = [...spec.mirrors].sort((a, b) => (a.splitPart || 0) - (b.splitPart || 0));
        const downloadedFiles: string[] = [];
        let verified: 'sha256' | 'md5' | 'none' = 'none';
        for (let i = 0; i < sorted.length; i++) {
          if (signal.aborted) throw entry.pauseRequested ? new PauseAbortError() : new Error('Cancelled');
          updateTask(id, { partIndex: i + 1, partTotal: sorted.length }, true);
          appendLog(id, `Downloading part ${i + 1}/${sorted.length} from ${sorted[i].hostLabel}...`);
          const res = await executeSingleMirror(id, spec.game, sorted[i], spec.destDir, signal);
          recordMirrorHealth(sorted[i], 'ok');
          downloadedFiles.push(res.filePath);
          verified = res.checksumVerified;
        }
        await finalizeInstall(id, spec.game, sorted[0].platform, downloadedFiles, verified, signal, 'split');
      }
    } catch (err: unknown) {
      if (err instanceof PauseAbortError || entry.pauseRequested) {
        appendLog(id, 'Download paused (partial file preserved for resume)');
        updateTask(
          id,
          {
            stage: 'paused',
            stageMessage: 'Paused — click Resume to continue',
            speedBytesPerSec: 0,
            etaSeconds: undefined,
            canResume: true,
          },
          true
        );
      } else if (signal.aborted || errorMessage(err) === 'Cancelled') {
        updateTask(
          id,
          {
            stage: 'cancelled',
            stageMessage: 'Cancelled by user',
            speedBytesPerSec: 0,
            etaSeconds: undefined,
            canResume: false,
            finishedAt: Date.now(),
          },
          true
        );
      } else {
        const msg = errorMessage(err);
        appendLog(id, `Failed: ${msg}`);
        updateTask(
          id,
          {
            stage: 'failed',
            stageMessage: msg,
            error: msg,
            speedBytesPerSec: 0,
            etaSeconds: undefined,
            canResume: true,
            finishedAt: Date.now(),
          },
          true
        );
      }
    } finally {
      runningTaskIds.delete(id);
      pumpDownloadQueue();
    }
  })();
}

export function startSmartInstall(
  game: GameDetail,
  platform: MirrorPlatform = 'windows',
  variant?: string
): DownloadTask {
  const settings = getSettings();
  const candidates = rankMirrorsForSmartInstall(game.mirrors, platform, settings.mirrorPriority, variant);
  if (candidates.length === 0) {
    throw new Error('No working download mirrors were found for this game.');
  }
  const first = candidates[0];
  const destDir = path.join(settings.downloadsDir, game.slug);
  const entry = createTaskShell(game, first.platform, first.variant, first.hostLabel, {
    mode: 'smart',
    game,
    platform: first.platform,
    variant,
    destDir,
  });
  pumpDownloadQueue();
  return { ...entry.task };
}

// Manual per-mirror/split launchers removed with the source-selection
// UI: Smart Install routes internally (multi-source aggregation,
// sequential failover, automatic split assembly). Persisted tasks with
// mode 'mirror'/'split' from older versions still execute via their
// runTask branches on restore.

export function reorderDownloadTask(taskId: string, direction: 'up' | 'down'): void {
  const activeIds = queueOrder.filter((id) => {
    const t = tasks.get(id)?.task;
    return t && t.stage !== 'completed' && t.stage !== 'failed' && t.stage !== 'cancelled';
  });
  const activeIdx = activeIds.indexOf(taskId);
  if (activeIdx === -1) return;
  const swapWithIdx = direction === 'up' ? activeIdx - 1 : activeIdx + 1;
  if (swapWithIdx < 0 || swapWithIdx >= activeIds.length) return;

  const a = queueOrder.indexOf(activeIds[activeIdx]);
  const b = queueOrder.indexOf(activeIds[swapWithIdx]);
  if (a === -1 || b === -1) return;
  [queueOrder[a], queueOrder[b]] = [queueOrder[b], queueOrder[a]];
  emitTasks(true);
  pumpDownloadQueue();
}

export function pauseDownloadTask(taskId: string): void {
  const entry = tasks.get(taskId);
  if (!entry) return;
  if (
    entry.task.stage === 'completed' ||
    entry.task.stage === 'failed' ||
    entry.task.stage === 'cancelled' ||
    entry.task.stage === 'paused' ||
    entry.task.stage === 'extracting'
  ) {
    return;
  }
  entry.pauseRequested = true;
  entry.abortController.abort();
}

export function resumeDownloadTask(taskId: string): void {
  const entry = tasks.get(taskId);
  if (!entry || !entry.resumeSpec) return;
  if (entry.task.stage !== 'paused' && entry.task.stage !== 'failed') return;
  updateTask(taskId, { stage: 'queued', stageMessage: 'Queued to resume...', error: undefined }, true);
  pumpDownloadQueue();
}

export function cancelDownloadTask(taskId: string): void {
  const entry = tasks.get(taskId);
  if (!entry) return;
  entry.pauseRequested = false;
  entry.abortController.abort();
  updateTask(
    taskId,
    { stage: 'cancelled', stageMessage: 'Cancelling...', canResume: false, finishedAt: Date.now() },
    true
  );
}

export function removeDownloadTask(taskId: string): void {
  const entry = tasks.get(taskId);
  if (!entry) return;
  if (
    entry.task.stage !== 'completed' &&
    entry.task.stage !== 'failed' &&
    entry.task.stage !== 'cancelled' &&
    entry.task.stage !== 'paused'
  ) {
    entry.pauseRequested = false;
    entry.abortController.abort();
  }
  // Remove leftover `.part` if user explicitly removes a paused task
  if (entry.task.fileName && entry.resumeSpec?.destDir) {
    const partPath = path.join(entry.resumeSpec.destDir, `${entry.task.fileName}.part`);
    void fsp.unlink(partPath).catch(() => undefined);
  }
  tasks.delete(taskId);
  const qIdx = queueOrder.indexOf(taskId);
  if (qIdx !== -1) queueOrder.splice(qIdx, 1);
  emitTasks(true);
}

export function clearFinishedDownloadTasks(): void {
  for (const [id, entry] of tasks.entries()) {
    if (
      entry.task.stage === 'completed' ||
      entry.task.stage === 'failed' ||
      entry.task.stage === 'cancelled'
    ) {
      tasks.delete(id);
      const qIdx = queueOrder.indexOf(id);
      if (qIdx !== -1) queueOrder.splice(qIdx, 1);
    }
  }
  emitTasks(true);
}
