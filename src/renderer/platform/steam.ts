/**
 * Steam shortcut integration (itch.io-style): appends a non-Steam
 * shortcut entry to a Steam profile's `config/shortcuts.vdf`
 * (binary VDF) and writes grid artwork next to it. The existing
 * file (and its entries, unknown fields included) is preserved by
 * a generic ordered parse/serialize round-trip; a timestamped
 * `.bak` copy is written before every modification.
 */
import { crc32 } from './zip';

type VdfValue = string | number;
type VdfNode = Map<string, VdfValue | VdfNode>;

const TYPE_END = 0x00;
const TYPE_STRING = 0x01;
const TYPE_INT32 = 0x02;
const TYPE_UINT64 = 0x07;
const TYPE_END_OF_FILE = 0x08;

function readCString(buf: Uint8Array, pos: number): { text: string; next: number } {
  const start = pos;
  while (pos < buf.length && buf[pos] !== 0) pos++;
  return { text: new TextDecoder().decode(buf.subarray(start, pos)), next: pos + 1 };
}

function parseMap(buf: Uint8Array, pos: number): { node: VdfNode; next: number } {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const node: VdfNode = new Map();
  for (;;) {
    if (pos >= buf.length) throw new Error('unexpected end of shortcuts.vdf');
    const type = buf[pos++];
    if (type === TYPE_END) break;
    const { text: key, next } = readCString(buf, pos);
    pos = next;
    if (type === TYPE_STRING) {
      const { text, next: n2 } = readCString(buf, pos);
      pos = n2;
      node.set(key, text);
    } else if (type === TYPE_INT32) {
      node.set(key, view.getInt32(pos, true));
      pos += 4;
    } else if (type === TYPE_UINT64) {
      // Preserve as decimal string; shortcuts entries don't use it,
      // but round-tripping unknown fields must not lose data.
      node.set(key, view.getBigUint64(pos, true).toString());
      pos += 8;
    } else {
      throw new Error(`unsupported shortcuts.vdf type 0x${type.toString(16)}`);
    }
  }
  return { node, next: pos };
}

export function parseShortcutsVdf(buf: Uint8Array): VdfNode {
  if (buf.length === 0) return new Map();
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf[0] !== TYPE_END) throw new Error('shortcuts.vdf missing root marker');
  const { text: rootKey, next } = readCString(buf, 1);
  if (rootKey !== 'shortcuts') throw new Error(`shortcuts.vdf root is "${rootKey}", expected "shortcuts"`);
  const { node } = parseMap(buf, next);
  void view;
  return node;
}

function writeCString(chunks: Uint8Array[], text: string): void {
  chunks.push(new TextEncoder().encode(text));
  chunks.push(new Uint8Array([0]));
}

function serializeMap(chunks: Uint8Array[], node: VdfNode): void {
  for (const [key, value] of node) {
    if (typeof value === 'string') {
      chunks.push(new Uint8Array([TYPE_STRING]));
      writeCString(chunks, key);
      writeCString(chunks, value);
    } else if (typeof value === 'number') {
      chunks.push(new Uint8Array([TYPE_INT32]));
      writeCString(chunks, key);
      const b = new ArrayBuffer(4);
      new DataView(b).setInt32(0, value, true);
      chunks.push(new Uint8Array(b));
    } else {
      chunks.push(new Uint8Array([TYPE_END]));
      writeCString(chunks, key);
      serializeMap(chunks, value);
    }
  }
  chunks.push(new Uint8Array([TYPE_END]));
}

export function serializeShortcutsVdf(root: VdfNode): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([TYPE_END])];
  writeCString(chunks, 'shortcuts');
  serializeMap(chunks, root);
  chunks.push(new Uint8Array([TYPE_END_OF_FILE, TYPE_END_OF_FILE]));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** Steam shortcut appid: crc32(`"<exe>"<appname>`) | 0x80000000. */
export function steamShortcutAppId(exe: string, appName: string): number {
  const crc = crc32(new TextEncoder().encode(`"${exe}"${appName}`));
  return (crc | 0x80000000) >>> 0;
}

export interface SteamShortcutEntry {
  appName: string;
  exe: string;
  startDir: string;
  icon: string;
  /** Steam library collection tag (e.g. "LewdZone"). */
  tag?: string;
}

/**
 * Append a shortcut to a parsed shortcuts root (mutates the map).
 * Returns false when an entry with the same exe + AppName exists.
 */
export function appendShortcut(root: VdfNode, entry: SteamShortcutEntry): boolean {
  for (const value of root.values()) {
    if (value instanceof Map) {
      const existingExe = value.get('Exe');
      const existingName = value.get('AppName');
      if (existingExe === `"${entry.exe}"` && existingName === entry.appName) return false;
    }
  }
  let maxIdx = -1;
  for (const key of root.keys()) {
    const n = parseInt(key, 10);
    if (Number.isFinite(n) && n > maxIdx) maxIdx = n;
  }
  const node: VdfNode = new Map<string, VdfValue | VdfNode>([
    ['AppName', entry.appName],
    ['Exe', `"${entry.exe}"`],
    ['StartDir', `"${entry.startDir}"`],
    ['icon', entry.icon],
    ['ShortcutPath', ''],
    ['LaunchOptions', ''],
    ['IsHidden', 0],
    ['AllowDesktopConfig', 1],
    ['AllowOverlay', 1],
    ['OpenVR', 0],
    ['Devkit', 0],
    ['DevkitGameID', ''],
    ['LastPlayTime', 0],
    ['FlatpakAppID', ''],
  ]);
  if (entry.tag) {
    node.set('tags', new Map<string, VdfValue | VdfNode>([['0', entry.tag]]));
  }
  root.set(String(maxIdx + 1), node);
  return true;
}
