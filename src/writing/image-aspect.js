// Header metadata only: never decode pixels or alter saved artwork. Sanitized
// uploads have no EXIF rotation. Unknown/oversized headers use the caller's fallback.
const MAX_URL = 4_000_000, HEADER_BYTES = 65_535;
const CACHE_CHARS = 8_000_000, CACHE_ENTRIES = 32;
const cache = new Map();
let cachedChars = 0;
const byte = (s, i) => s.charCodeAt(i);
const be16 = (s, i) => byte(s, i) * 256 + byte(s, i + 1);
const be32 = (s, i) => be16(s, i) * 65_536 + be16(s, i + 2);
const le24 = (s, i) => byte(s, i) + byte(s, i + 1) * 256 + byte(s, i + 2) * 65_536;
const le32 = (s, i) => le24(s, i) + byte(s, i + 3) * 16_777_216;
const ratio = (w, h) => w > 0 && h > 0 && Number.isFinite(w / h) ? w / h : null;

function png(s, tail, length) {
  // https://www.w3.org/TR/png-3/#11IHDR
  if (length < 45 || s.slice(0, 8) !== "\x89PNG\r\n\x1a\n" ||
      be32(s, 8) !== 13 || s.slice(12, 16) !== "IHDR" ||
      tail.slice(-12) !== "\0\0\0\0IEND\xae\x42\x60\x82") return null;
  const w = be32(s, 16), h = be32(s, 20), depth = byte(s, 24), color = byte(s, 25);
  const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  if (w > 0x7fffffff || h > 0x7fffffff || !depths[color]?.includes(depth) ||
      byte(s, 26) !== 0 || byte(s, 27) !== 0 || byte(s, 28) > 1) return null;
  return ratio(w, h);
}

function jpeg(s, tail) {
  // JPEG SOF layout: libjpeg-turbo/src/jdmarker.c, get_sof().
  if (s.slice(0, 2) !== "\xff\xd8" || tail.slice(-2) !== "\xff\xd9") return null;
  let p = 2;
  for (let n = 0; n < 512 && p < s.length; n++) {
    if (byte(s, p++) !== 0xff) return null;
    while (p < s.length && byte(s, p) === 0xff) p++;
    const marker = byte(s, p++);
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return null;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (p + 2 > s.length) return null;
    const size = be16(s, p);
    if (size < 2 || p + size > s.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size < 11 || size !== 8 + 3 * byte(s, p + 7) || ![8, 12, 16].includes(byte(s, p + 2))) return null;
      return ratio(be16(s, p + 5), be16(s, p + 3));
    }
    p += size;
  }
  return null;
}

function webp(read, length) {
  // https://developers.google.com/speed/webp/docs/riff_container
  // VP8: RFC 6386 §9.1; VP8L: WebP Lossless Bitstream §3.
  const header = read(0, 12);
  if (header.slice(0, 4) !== "RIFF" || header.slice(8, 12) !== "WEBP" || le32(header, 4) + 8 !== length) return null;
  let canvas = null;
  // ICC profiles and the ALPH payload can exceed the prefix scan limit.
  // Seek across their declared bytes and decode only the following headers;
  // a canvas alone still cannot stand in for a valid static image header.
  for (let p = 12, n = 0; n < 512 && p + 8 <= length; n++) {
    const chunk = read(p, 8), type = chunk.slice(0, 4), size = le32(chunk, 4), start = p + 8, end = start + size;
    if (end + (size & 1) > length) return null;
    if (type === "VP8X") {
      const data = read(start, 10);
      if (size !== 10 || data.length !== 10 || (byte(data, 0) & 0xc3) || le24(data, 1)) return null;
      const w = 1 + le24(data, 4), h = 1 + le24(data, 7);
      if (w * h > 0xffffffff) return null;
      canvas = ratio(w, h);
    } else if (type === "VP8 ") {
      const data = read(start, 10);
      if (size < 10 || data.length !== 10 || (byte(data, 0) & 1) || data.slice(3, 6) !== "\x9d\x01\x2a") return null;
      const w = (byte(data, 6) + byte(data, 7) * 256) & 0x3fff;
      const h = (byte(data, 8) + byte(data, 9) * 256) & 0x3fff;
      return ratio(w, h) && (canvas || ratio(w, h));
    } else if (type === "VP8L") {
      const data = read(start, 5);
      if (size < 5 || data.length !== 5 || byte(data, 0) !== 0x2f || (byte(data, 4) >> 5)) return null;
      const bits = le32(data, 1);
      return canvas || ratio(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
    } else if (type === "ANIM" || type === "ANMF") return null;
    p = end + (size & 1);
  }
  return null;
}

function readAspect(url) {
  const match = /^data:image\/(png|jpeg|webp);base64,/.exec(url);
  if (!match) return null;
  const data = url.slice(match[0].length);
  if (!data.length || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  const length = data.length / 4 * 3 - padding;
  if (match[1] === "webp") {
    const read = (start, size) => start + size > length ? "" : atob(data.slice(
      Math.floor(start / 3) * 4, Math.ceil((start + size) / 3) * 4)).slice(start % 3, start % 3 + size);
    return webp(read, length);
  }
  const header = atob(data.slice(0, HEADER_BYTES / 3 * 4));
  const tail = atob(data.slice(-20));
  return match[1] === "png" ? png(header, tail, length) : jpeg(header, tail);
}

/** Synchronous width/height for sanitized static PNG/JPEG/WebP data URLs, or null.
 * Reads at most 64 KiB plus a footer; this is not a compressed-pixel validator.
 * Animated WebP and JPEG metadata beyond the scan bound fall back. EXIF
 * orientation is not interpreted: the app sanitizes image pixels before saving.
 */
export function imageAspect(dataURL) {
  if (typeof dataURL !== "string" || dataURL.length > MAX_URL) return null;
  if (cache.has(dataURL)) {
    const value = cache.get(dataURL);
    cache.delete(dataURL);
    cache.set(dataURL, value);
    return value;
  }
  let value = null;
  try { value = readAspect(dataURL); } catch { /* Malformed base64 or unsupported runtime. */ }
  while (cache.size && (cache.size >= CACHE_ENTRIES || cachedChars + dataURL.length > CACHE_CHARS)) {
    const oldest = cache.keys().next().value;
    cachedChars -= oldest.length;
    cache.delete(oldest);
  }
  cache.set(dataURL, value);
  cachedChars += dataURL.length;
  return value;
}
