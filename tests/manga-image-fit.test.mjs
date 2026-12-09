import test from "node:test";
import assert from "node:assert/strict";
import { imageFitGeometry, readImageDimensions, buildFitGuide, mergeExtendedArtwork } from "../src/writing/manga-image-fit.js";

const sourceData = "data:image/png;base64,T1JJRw==", generatedData = "data:image/webp;base64,R0VO";
const near = (a, b) => assert.ok(Math.abs(a - b) < .000001, `${a} should equal ${b}`);
const contains = (a, b) => b.x >= a.x - .000001 && b.y >= a.y - .000001 &&
  b.x + b.w <= a.x + a.w + .000001 && b.y + b.h <= a.y + a.h + .000001;

test("fit geometry contains every source edge at one uniform scale across target proportions", () => {
  for (const [sw, sh] of [[1024, 1024], [1536, 1024], [1024, 1536]])
    for (const [tw, th] of [[580, 400], [200, 550], [600, 180], [300, 300]]) {
      const g = imageFitGeometry(sw, sh, tw, th), snapshot = structuredClone(g);
      assert.ok(Math.max(g.width, g.height) <= 1536);
      assert.ok(Math.abs(g.width / g.height - tw / th) < .01, "target ratio is retained to raster precision");
      assert.ok(contains({ x: 0, y: 0, w: g.width, h: g.height }, g.source));
      near(g.source.w / sw, g.source.h / sh);
      near(g.source.x + g.source.w / 2, g.width / 2); near(g.source.y + g.source.h / 2, g.height / 2);
      assert.ok(["1024x1024", "1536x1024", "1024x1536"].includes(g.requestSize));
      assert.ok(contains({ x: 0, y: 0, w: g.request.width, h: g.request.height }, g.request.target));
      assert.ok(contains(g.request.target, g.request.source));
      near(g.request.source.w / sw, g.request.source.h / sh);
      near((g.request.source.x - g.request.target.x) / g.request.target.w, g.source.x / g.width);
      near((g.request.source.y - g.request.target.y) / g.request.target.h, g.source.y / g.height);
      assert.deepEqual(g, snapshot);
    }
});

test("matching proportions require no extension, while malformed sizes cannot allocate a canvas", () => {
  assert.equal(imageFitGeometry(1024, 1024, 300, 300).needsExtension, false);
  assert.equal(imageFitGeometry(1000, 1000, 1000, 1001).needsExtension, false);
  const wide = imageFitGeometry(1024, 1024, 600, 300);
  assert.equal(wide.needsExtension, true); near(wide.uncovered, .5);
  for (const bad of [0, -1, NaN, Infinity, "100", null]) assert.throws(() => imageFitGeometry(bad, 100, 100, 100), /usable image size/);
  for (const maxDimension of [0, 31, 2049, 100.5, Infinity])
    assert.throws(() => imageFitGeometry(100, 100, 100, 100, { maxDimension }), /usable image size/);
});

function browser(t, options = {}) {
  const images = [], canvases = [], registry = new Map([
    [sourceData, { width: 1024, height: 1024 }], [generatedData, { width: 1536, height: 1024 }],
  ]);
  class Image {
    naturalWidth = 0; naturalHeight = 0; onload = null; onerror = null; value = "";
    constructor() { images.push(this); }
    set src(data) {
      this.value = data;
      if (!data) return;
      this.originalData = data;
      const asset = registry.get(data);
      if (asset?.hold) return;
      queueMicrotask(() => {
        if (!asset || asset.error) { this.onerror?.(); return; }
        this.naturalWidth = asset.width; this.naturalHeight = asset.height;
        this.onload?.();
      });
    }
    get src() { return this.value; }
  }
  const document = { createElement(tag) {
    assert.equal(tag, "canvas"); const calls = [];
    const context = { drawImage: (...args) => calls.push(["draw", ...args]), clearRect: (...args) => calls.push(["clear", ...args]) };
    const canvas = { width: 0, height: 0, calls, context,
      getContext: () => options.noContext ? null : context,
      toDataURL(type, quality) {
        calls.push(["encode", type, quality]); options.onEncode?.();
        return options.encode?.(type, quality, canvases.length) || `data:${type};base64,SU1H`;
      } };
    canvases.push(canvas); return canvas;
  } };
  for (const [key, value] of Object.entries({ Image, document })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  return { images, canvases, registry };
}
const released = images => images.forEach(image => {
  assert.equal(image.src, ""); assert.equal(image.onload, null); assert.equal(image.onerror, null);
});

test("dimensions and transparent PNG guide use the whole source and release loaded images", async t => {
  const b = browser(t), geometry = imageFitGeometry(1024, 1024, 600, 300), before = structuredClone(geometry);
  assert.deepEqual(await readImageDimensions(sourceData), { width: 1024, height: 1024 });
  assert.match(await buildFitGuide(sourceData, geometry), /^data:image\/png;base64,/);
  const canvas = b.canvases[0], draw = canvas.calls.find(call => call[0] === "draw"), box = geometry.request.source;
  assert.equal(canvas.width, 1536); assert.equal(canvas.height, 1024);
  assert.equal(draw.length, 6, "source is drawn complete, with destination coordinates only");
  assert.deepEqual(draw.slice(2), [box.x, box.y, box.w, box.h]);
  assert.deepEqual(canvas.calls.map(call => call[0]), ["draw", "encode"], "undrawn guide margins remain transparent");
  assert.deepEqual(geometry, before); released(b.images);
});

test("compositing restores the complete original after generated scenery and crops generated pixels only", async t => {
  const b = browser(t), geometry = imageFitGeometry(1024, 1024, 600, 300);
  assert.match(await mergeExtendedArtwork(sourceData, generatedData, geometry), /^data:image\/webp;base64,/);
  const canvas = b.canvases[0], [background, clear, source] = canvas.calls;
  assert.deepEqual(canvas.calls.map(call => call[0]), ["draw", "clear", "draw", "encode"]);
  assert.equal(canvas.width, geometry.width); assert.equal(canvas.height, geometry.height);
  assert.equal(background[1].originalData, generatedData);
  const crop = geometry.request.target;
  assert.deepEqual(background.slice(2), [crop.x, crop.y, crop.w, crop.h, 0, 0, geometry.width, geometry.height]);
  assert.equal(source[1].originalData, sourceData); assert.equal(source.length, 6, "the original never receives a crop rectangle");
  const original = geometry.source;
  assert.deepEqual(clear.slice(1), [original.x, original.y, original.w, original.h]);
  assert.deepEqual(source.slice(2), [original.x, original.y, original.w, original.h]);
  near(original.w / 1024, original.h / 1024);
  released(b.images);
});

test("guide and output encoding obey the existing asset limit without changing target geometry", async t => {
  const tooLarge = type => `data:${type};base64,${"A".repeat(4_000_004)}`;
  const b = browser(t, { encode: (type, quality, count) => type === "image/png" && count === 1 || type === "image/webp" && quality > .85 ? tooLarge(type) : undefined });
  const geometry = imageFitGeometry(1024, 1024, 600, 300);
  assert.ok((await buildFitGuide(sourceData, geometry)).length < 4_000_000);
  assert.equal(b.canvases[1].width, geometry.request.width * .75);
  const output = await mergeExtendedArtwork(sourceData, generatedData, geometry);
  assert.ok(output.length < 4_000_000);
  const merged = b.canvases.at(-1);
  assert.deepEqual(merged.calls.filter(call => call[0] === "encode").map(call => call[2]), [.95, .9, .85]);
  assert.equal(merged.width, geometry.width); assert.equal(merged.height, geometry.height);
  released(b.images);
});

test("abort during image loading cleans handlers and prevents drawing or encoding", async t => {
  const b = browser(t), controller = new AbortController();
  b.registry.get(sourceData).hold = true;
  const pending = buildFitGuide(sourceData, imageFitGeometry(1024, 1024, 600, 300), { signal: controller.signal });
  controller.abort(); await assert.rejects(pending, { name: "AbortError" });
  assert.equal(b.canvases.length, 0); released(b.images);
  const count = b.images.length;
  await assert.rejects(readImageDimensions(sourceData, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(b.images.length, count, "already cancelled jobs do not start an image decode");
});

test("decode, unexpected sizes and cancellation after encode fail without returning artwork", async t => {
  const controller = new AbortController(), b = browser(t, { onEncode: () => controller.abort() });
  const geometry = imageFitGeometry(1024, 1024, 600, 300);
  await assert.rejects(mergeExtendedArtwork(sourceData, generatedData, geometry, { signal: controller.signal }), { name: "AbortError" });
  released(b.images);
  b.registry.get(generatedData).width = 1024;
  await assert.rejects(mergeExtendedArtwork(sourceData, generatedData, geometry), /unexpected size/);
  b.registry.get(sourceData).width = 800;
  await assert.rejects(buildFitGuide(sourceData, geometry), /changed size/);
  b.registry.get(sourceData).error = true;
  await assert.rejects(readImageDimensions(sourceData), /could not be read/);
  await assert.rejects(buildFitGuide(sourceData, { ...geometry, source: { ...geometry.source, x: -1 } }), /geometry is invalid/);
  released(b.images);
});

test("an unavailable canvas fails cleanly and releases the source image", async t => {
  const b = browser(t, { noContext: true });
  await assert.rejects(buildFitGuide(sourceData, imageFitGeometry(1024, 1024, 600, 300)), /Canvas is unavailable/);
  assert.equal(b.canvases.length, 1); assert.deepEqual(b.canvases[0].calls, []);
  released(b.images);
});
