/**
 * Font fetching — in-memory, on demand.
 *
 * Order of preference for the WASM tier (which ships no fonts of its own):
 *   1. a system UI font found via conventional per-OS font directories
 *      (handled in render-wasm.mjs), else
 *   2. a font fetched from Google Fonts at render time.
 *
 * Nothing is downloaded to disk and bundled: the TTF bytes are fetched
 * once per process, memoized, and registered with the WASM runtime.
 * Google's CSS API returns TTF URLs when the client UA is old/unknown,
 * which is what ImageMagick needs. No network is touched when a system
 * font is already available.
 */

const memo = new Map();

function isTtf(bytes) {
  if (bytes.length < 4) return false;
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  return magic === '\x00\x01\x00\x00' || magic === 'true' || magic === 'OTTO' || magic === 'ttcf';
}

/**
 * Fetch a static TTF instance of a Google Fonts family/weight.
 * @param {string} family e.g. 'Inter'
 * @param {number} weight e.g. 400
 * @returns {Promise<Uint8Array>}
 */
export async function fetchGoogleFont(family, weight = 400) {
  const key = `${family}:${weight}`;
  if (memo.has(key)) return memo.get(key);
  const cssUrl = `https://fonts.googleapis.com/css?family=${encodeURIComponent(family)}:${weight}`;
  const cssRes = await fetch(cssUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/534.16 (KHTML, like Gecko)' },
  });
  if (!cssRes.ok) throw new Error(`Google Fonts CSS fetch failed (${cssRes.status}) for ${key}`);
  const css = await cssRes.text();
  const match = css.match(/url\((https:[^)]+)\)\s*format\('truetype'\)/);
  if (!match) throw new Error(`no TTF face found for ${key} in Google Fonts response`);
  const fontRes = await fetch(match[1]);
  if (!fontRes.ok) throw new Error(`font fetch failed (${fontRes.status}) for ${match[1]}`);
  const bytes = new Uint8Array(await fontRes.arrayBuffer());
  if (!isTtf(bytes)) throw new Error(`fetched payload for ${key} is not a TTF font`);
  memo.set(key, bytes);
  return bytes;
}
