/**
 * Helpers shared by every platform adapter.
 *
 * Two naming policies live here, because there is a genuine trade-off:
 *
 *  - `sanitizeFileName` (on the adapter) is **per-OS**: it preserves every
 *    character the target OS allows, so names are as readable as possible.
 *  - `portableFileName` is the **strictest common denominator**: it produces a
 *    name valid on all three platforms.
 *
 * Which to use depends on where the file can end up. A downloaded folder is
 * user data that may be synced, backed up or copied to another machine, so a
 * name legal on Linux but not on Windows becomes a latent failure. Local
 * caches and scratch files can use the per-OS rule freely.
 */

/** Most filesystems cap a single path segment at 255 bytes (not characters). */
export const MAX_FILENAME_BYTES = 255;

/**
 * Headroom kept back from the byte budget for a caller's `[id] ` prefix and
 * file extension.
 */
export const FILENAME_HEADROOM_BYTES = 48;

/** Control characters are illegal as path segments on every supported OS. */
// eslint-disable-next-line no-control-regex -- matching control chars is the point
export const CONTROL_CHARS_RE = /[\x00-\x1f]/g;

/**
 * Truncate to a UTF-8 **byte** budget without splitting a character.
 *
 * Cutting with `.slice(n)` limits *characters*, so a CJK or emoji string can
 * still exceed a filesystem's byte limit. Iterating code points and counting
 * encoded bytes keeps the result valid and inside budget.
 */
export function truncateUtf8(input: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  let out = '';
  let used = 0;
  for (const char of input) {
    const size = encoder.encode(char).length;
    if (used + size > maxBytes) break;
    out += char;
    used += size;
  }
  return out;
}

/** Collapse runs of whitespace to one space and trim both ends. */
export function normaliseWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/**
 * Characters illegal on **any** of Windows, macOS or Linux.
 * This is the strictest common denominator.
 */
// eslint-disable-next-line no-control-regex -- matching control chars is the point
export const PORTABLE_ILLEGAL_RE = /[<>:"/\\|?*\x00-\x1f]/g;

/** Windows device names — unusable as a path segment on Windows. */
export const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * True when the name is bare on Windows: no trailing dot or space.
 * Win32 strips those silently, which would make two distinct names collide.
 */
export function hasTrailingDotOrSpace(name: string): boolean {
  return /[. ]$/.test(name);
}

/**
 * Produce a name valid on **all three** platforms.
 *
 * Use this for anything that may travel between machines — downloaded
 * galleries, exported collections, portable installs. Prefer the per-OS
 * `sanitizeFileName` for purely local artefacts.
 */
export function portableFileName(input: string): string {
  return truncateUtf8(
    normaliseWhitespace(input.normalize('NFC').replace(PORTABLE_ILLEGAL_RE, ' ')).replace(
      /[. ]+$/,
      ''
    ),
    MAX_FILENAME_BYTES - FILENAME_HEADROOM_BYTES
  );
}
