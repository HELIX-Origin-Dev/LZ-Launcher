/**
 * Minimal ZIP container for sidecars: one archive holding the JSON
 * payload plus an `images/` folder of downloaded cover/screenshot
 * files. Written with deflate compression; read back by walking the
 * central directory (store + deflate entries supported). Deliberately
 * dependency-free — the format surface here is small and fixed.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const inflateRawAsync = promisify(zlib.inflateRaw);
const deflateRawAsync = promisify(zlib.deflateRaw);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryData {
  name: string;
  data: Buffer;
}

interface CentralRecord {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const LFH_SIG = 0x04034b50;
const CD_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

/** Build a ZIP buffer (deflate for payloads >= 64 bytes, store below). */
export function buildZip(entries: ZipEntryData[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const useDeflate = entry.data.length >= 64;
    const stored = useDeflate ? zlib.deflateRawSync(entry.data) : entry.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LFH_SIG, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // mod time
    local.writeUInt16LE(0x21, 12); // mod date (1980-01-01-ish, deterministic)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, nameBuf, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CD_SIG, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + stored.length;
  }
  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function readCentralDirectory(buf: Buffer): CentralRecord[] {
  // EOCD is at the end (no comment in our archives, but scan back anyway).
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('not a zip archive (no end of central directory)');
  const count = buf.readUInt16LE(eocdPos + 10);
  let pos = buf.readUInt32LE(eocdPos + 16);
  const records: CentralRecord[] = [];
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CD_SIG) {
      throw new Error('corrupt zip central directory');
    }
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    records.push({
      name: buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8'),
      method: buf.readUInt16LE(pos + 10),
      crc: buf.readUInt32LE(pos + 16),
      compressedSize: buf.readUInt32LE(pos + 20),
      uncompressedSize: buf.readUInt32LE(pos + 24),
      localHeaderOffset: buf.readUInt32LE(pos + 42),
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return records;
}

function extractEntry(buf: Buffer, record: CentralRecord): Buffer {
  const pos = record.localHeaderOffset;
  if (pos + 30 > buf.length || buf.readUInt32LE(pos) !== LFH_SIG) {
    throw new Error(`corrupt zip local header for ${record.name}`);
  }
  const nameLen = buf.readUInt16LE(pos + 26);
  const extraLen = buf.readUInt16LE(pos + 28);
  const start = pos + 30 + nameLen + extraLen;
  const stored = buf.subarray(start, start + record.compressedSize);
  const data = record.method === 8 ? zlib.inflateRawSync(stored) : Buffer.from(stored);
  if (data.length !== record.uncompressedSize) {
    throw new Error(`zip entry size mismatch for ${record.name}`);
  }
  return data;
}

/** List entry names in a zip file (empty array when unreadable). */
export function listZipEntries(zipPath: string): string[] {
  try {
    return readCentralDirectory(fs.readFileSync(zipPath)).map((r) => r.name);
  } catch {
    return [];
  }
}

/** Read one entry from a zip file; null when absent or unreadable. */
export function readZipEntry(zipPath: string, entryName: string): Buffer | null {
  try {
    const buf = fs.readFileSync(zipPath);
    const record = readCentralDirectory(buf).find((r) => r.name === entryName);
    return record ? extractEntry(buf, record) : null;
  } catch {
    return null;
  }
}

/** Read the first entry matching a predicate (e.g. any images/cover.*). */
export function readZipEntryMatching(
  zipPath: string,
  predicate: (name: string) => boolean
): { name: string; data: Buffer } | null {
  try {
    const buf = fs.readFileSync(zipPath);
    const record = readCentralDirectory(buf).find((r) => predicate(r.name));
    return record ? { name: record.name, data: extractEntry(buf, record) } : null;
  } catch {
    return null;
  }
}

/**
 * Non-blocking async variant of `readZipEntryMatching`: reads the archive via
 * `fs/promises` and inflates on libuv's background worker threadpool so
 * `lzsidecar://` protocol requests never stall the Electron main thread.
 */
export async function readZipEntryMatchingAsync(
  zipPath: string,
  predicate: (name: string) => boolean
): Promise<{ name: string; data: Buffer } | null> {
  try {
    const buf = await fsp.readFile(zipPath);
    const record = readCentralDirectory(buf).find((r) => predicate(r.name));
    if (!record) return null;
    const pos = record.localHeaderOffset;
    if (pos + 30 > buf.length || buf.readUInt32LE(pos) !== LFH_SIG) {
      throw new Error(`corrupt zip local header for ${record.name}`);
    }
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const start = pos + 30 + nameLen + extraLen;
    const stored = buf.subarray(start, start + record.compressedSize);
    const data = record.method === 8 ? await inflateRawAsync(stored) : Buffer.from(stored);
    if (data.length !== record.uncompressedSize) {
      throw new Error(`zip entry size mismatch for ${record.name}`);
    }
    return { name: record.name, data };
  } catch {
    return null;
  }
}

/** Non-blocking async variant of `buildZip` (deflates on libuv's worker pool). */
export async function buildZipAsync(entries: ZipEntryData[]): Promise<Buffer> {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const useDeflate = entry.data.length >= 64;
    const stored = useDeflate ? await deflateRawAsync(entry.data) : entry.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LFH_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, nameBuf, stored);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CD_SIG, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + stored.length;
  }
  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}
