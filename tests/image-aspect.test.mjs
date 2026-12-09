import test from "node:test";
import assert from "node:assert/strict";
import { imageAspect } from "../src/writing/image-aspect.js";
import { makePNG } from "../scripts/png.mjs";

const url = (type, bytes) => `data:image/${type};base64,${bytes.toString("base64")}`;
const png = (w, h) => makePNG(w, h, () => [12, 34, 56]);
// Metadata fixtures exercise parsing, not compressed image decoding.
function jpeg(w, h, marker = 0xc0, extra = Buffer.alloc(0)) {
  const frame = Buffer.from([0xff, marker, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(h, 5); frame.writeUInt16BE(w, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), extra, frame, Buffer.from([0xff, 0xd9])]);
}
function chunk(type, body) {
  const result = Buffer.alloc(8 + body.length + (body.length & 1));
  result.write(type, 0); result.writeUInt32LE(body.length, 4); body.copy(result, 8);
  return result;
}
function webp(...chunks) {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]), header = Buffer.alloc(8);
  header.write("RIFF"); header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}
function vp8(w, h) {
  const bytes = Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 0, 0, 0, 0]);
  bytes.writeUInt16LE(w, 6); bytes.writeUInt16LE(h, 8);
  return chunk("VP8 ", bytes);
}
function vp8l(w, h) {
  const bytes = Buffer.alloc(5); bytes[0] = 0x2f;
  bytes.writeUInt32LE((w - 1) + (h - 1) * 16384, 1);
  return chunk("VP8L", bytes);
}
function vp8x(w, h) {
  const bytes = Buffer.alloc(10);
  bytes.writeUIntLE(w - 1, 4, 3); bytes.writeUIntLE(h - 1, 7, 3);
  return chunk("VP8X", bytes);
}

test("PNG and baseline/progressive JPEG report the actual landscape, portrait and square proportions", () => {
  for (const [w, h] of [[6, 4], [3, 7], [2, 2]]) {
    assert.equal(imageAspect(url("png", png(w, h))), w / h);
    for (const marker of [0xc0, 0xc2]) assert.equal(imageAspect(url("jpeg", jpeg(w, h, marker))), w / h);
  }
  const app = Buffer.from([0xff, 0xe1, 0, 7, 10, 20, 30, 40, 50]);
  assert.equal(imageAspect(url("jpeg", jpeg(1536, 1024, 0xc2, app))), 1.5);
});

test("WebP reads lossy, lossless and extended canvas dimensions, including odd padded chunks", () => {
  assert.equal(imageAspect(url("webp", webp(vp8(1536, 1024)))), 1.5);
  assert.equal(imageAspect(url("webp", webp(vp8l(1024, 1536)))), 2 / 3);
  assert.equal(imageAspect(url("webp", webp(vp8x(200, 100), chunk("JUNK", Buffer.from([0])), vp8l(200, 100)))), 2);
});

test("extended static WebP skips a large alpha payload and retains its actual square canvas", () => {
  const canvas = vp8x(1024, 1024); canvas[8] = 0x30; // ICC profile plus alpha, without animation.
  const alpha = Buffer.alloc(1 + 1024 * 1024, 128); alpha[0] = 0; // Uncompressed alpha header and one byte per pixel.
  const source = url("webp", webp(canvas, chunk("ICCP", Buffer.alloc(456)), chunk("ALPH", alpha), vp8(1024, 1024)));
  const original = globalThis.atob; let decoded = 0;
  globalThis.atob = value => { const bytes = original(value); decoded += bytes.length; return bytes; };
  try {
    assert.equal(imageAspect(source), 1, "large alpha must not turn a square image into the portrait fallback");
    assert.ok(decoded < 256, "only chunk headers are decoded, never the megabyte alpha payload");
    const before = decoded; assert.equal(imageAspect(source), 1);
    assert.equal(decoded, before, "the recovered canvas ratio is cached");
  } finally { globalThis.atob = original; }
  assert.equal(imageAspect(url("webp", webp(vp8x(300, 200), chunk("ICCP", Buffer.alloc(70_001)), vp8l(300, 200)))), 1.5);
});

test("seeking past large WebP chunks still rejects missing, malformed and animated image headers", () => {
  const canvas = vp8x(256, 256); canvas[8] = 0x30;
  const alpha = chunk("ALPH", Buffer.alloc(65_537));
  const brokenAlpha = Buffer.from(alpha); brokenAlpha.writeUInt32LE(90_000, 4);
  const animated = Buffer.from(canvas); animated[8] |= 2;
  const badPicture = vp8(256, 256); badPicture[11] = 0;
  for (const bytes of [
    webp(canvas, alpha), webp(canvas, brokenAlpha, vp8(256, 256)),
    webp(canvas, alpha, badPicture), webp(canvas, alpha, vp8(0, 256)),
    webp(animated, alpha, vp8(256, 256)),
    webp(canvas, alpha, chunk("ANIM", Buffer.alloc(6)), vp8(256, 256)),
    webp(canvas, alpha, chunk("ANMF", Buffer.alloc(16)), vp8(256, 256)),
  ]) assert.equal(imageAspect(url("webp", bytes)), null);
});

test("invalid, truncated, mismatched and unsupported headers return null without throwing", () => {
  const brokenPNG = png(3, 2); brokenPNG.writeUInt32BE(0, 16);
  const brokenJPEG = jpeg(30, 20); brokenJPEG.writeUInt16BE(1000, 4);
  const brokenWebP = webp(vp8(30, 20)); brokenWebP.writeUInt32LE(99999, 4);
  const animated = vp8x(30, 20); animated[8] = 2;
  const badLossless = vp8l(30, 20); badLossless[12] |= 0x20;
  for (const invalid of [null, {}, "", "https://example.com/photo.png", "data:image/png;base64,!!!!", "data:image/png;base64,a===",
    url("gif", png(3, 2)), url("jpeg", png(3, 2)), url("png", png(3, 2).subarray(0, 30)),
    url("png", brokenPNG), url("jpeg", jpeg(30, 20).subarray(0, -1)), url("jpeg", brokenJPEG),
    url("jpeg", jpeg(0, 20)), url("webp", brokenWebP), url("webp", webp(vp8(0, 20))),
    url("webp", webp(animated, vp8(30, 20))), url("webp", webp(badLossless)), url("webp", webp(vp8x(30, 20)))]) {
    assert.equal(imageAspect(invalid), null);
  }
});

test("header decoding and caching stay bounded and do not require Node Buffer in the helper", () => {
  const largeMetadata = Buffer.alloc(65_537); largeMetadata.set([0xff, 0xe1, 0xff, 0xff]);
  const unknown = url("jpeg", jpeg(500, 300, 0xc0, largeMetadata));
  const valid = url("png", png(17, 13)), original = globalThis.atob, originalBuffer = globalThis.Buffer;
  let calls = 0, decoded = 0;
  globalThis.atob = value => { calls++; const result = original(value); decoded += result.length; return result; };
  try {
    globalThis.Buffer = undefined;
    assert.equal(imageAspect(valid), 17 / 13);
    const afterFirst = calls;
    assert.equal(imageAspect(valid), 17 / 13);
    assert.equal(calls, afterFirst, "cached images need no new decoding");
    decoded = 0;
    assert.equal(imageAspect(unknown), null);
    assert.ok(decoded <= 65_550, "a large metadata segment cannot trigger full-file decoding");
    const beforeOversize = calls;
    assert.equal(imageAspect("data:image/png;base64," + "A".repeat(4_000_000)), null);
    assert.equal(calls, beforeOversize, "oversized data URLs are rejected before decoding");
    for (let i = 0; i < 40; i++) imageAspect(`unsupported-${i}`);
    assert.equal(imageAspect(valid), 17 / 13);
    assert.ok(calls > beforeOversize, "the cache evicts old entries instead of growing forever");
  } finally { globalThis.atob = original; globalThis.Buffer = originalBuffer; }
});
