/**
 * Minimal ZIP container for LZ sidecars (download + metadata):
 * STORE-mode writer (sidecar payloads are JSON + already-compressed
 * images; no deflate pass needed) and a reader supporting STORE and
 * DEFLATE entries (via DecompressionStream) for archives written by
 * the backup app's deflate writer.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = (CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryData {
  name: string;
  data: Uint8Array;
}

const LFH_SIG = 0x04034b50;
const CD_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

/** Build a STORE-mode ZIP buffer (deterministic 1980 timestamps). */
export function buildZip(entries: ZipEntryData[]): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const entry of entries) {
    const nameBuf = enc.encode(entry.name);
    const crc = crc32(entry.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, LFH_SIG, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); // STORE
    local.setUint16(10, 0, true);
    local.setUint16(12, 0x21, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.data.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, nameBuf.length, true);
    local.setUint16(28, 0, true);
    localChunks.push(new Uint8Array(local.buffer), nameBuf, entry.data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, CD_SIG, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, 0, true);
    central.setUint16(14, 0x21, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, entry.data.length, true);
    central.setUint32(24, entry.data.length, true);
    central.setUint16(28, nameBuf.length, true);
    central.setUint32(42, offset, true);
    centralChunks.push(new Uint8Array(central.buffer), nameBuf);

    offset += 30 + nameBuf.length + entry.data.length;
  }
  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, EOCD_SIG, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);

  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const c of [...localChunks, ...centralChunks, new Uint8Array(eocd.buffer)]) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

interface CentralRecord {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readCentralDirectory(buf: Uint8Array): CentralRecord[] {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('not a zip archive (no end of central directory)');
  const count = view.getUint16(eocdPos + 10, true);
  let pos = view.getUint32(eocdPos + 16, true);
  const records: CentralRecord[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || view.getUint32(pos, true) !== CD_SIG) {
      throw new Error('corrupt zip central directory');
    }
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    records.push({
      name: dec.decode(buf.subarray(pos + 46, pos + 46 + nameLen)),
      method: view.getUint16(pos + 10, true),
      compressedSize: view.getUint32(pos + 20, true),
      uncompressedSize: view.getUint32(pos + 24, true),
      localHeaderOffset: view.getUint32(pos + 42, true),
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return records;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Read one entry from a zip buffer; null when absent or unreadable. */
export async function readZipEntry(buf: Uint8Array, entryName: string): Promise<Uint8Array | null> {
  try {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const record = readCentralDirectory(buf).find((r) => r.name === entryName);
    if (!record) return null;
    const pos = record.localHeaderOffset;
    if (pos + 30 > buf.length || view.getUint32(pos, true) !== LFH_SIG) return null;
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const start = pos + 30 + nameLen + extraLen;
    const stored = buf.subarray(start, start + record.compressedSize);
    const data = record.method === 8 ? await inflateRaw(stored) : stored;
    return data.length === record.uncompressedSize ? data : null;
  } catch {
    return null;
  }
}

/** List entry names in a zip buffer (empty array when unreadable). */
export function listZipEntries(buf: Uint8Array): string[] {
  try {
    return readCentralDirectory(buf).map((r) => r.name);
  } catch {
    return [];
  }
}
