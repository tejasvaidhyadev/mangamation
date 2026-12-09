import test from "node:test";
import assert from "node:assert/strict";
import { mangaBuildProgress, formatBuildElapsed, awaitBuildStep, createReferenceRasterCache } from "../src/writing/manga-build-runtime.js";
import { prepareArtworkRequest } from "../src/writing/art-job.js";

const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test("progress reports real phase, saved count and elapsed time without inventing completion", () => {
  const abort = new AbortController();
  const run = { abort, phase: "generating", startedAt: 1000, phaseStartedAt: 6000, done: 1, total: 4, label: "The courtyard" };
  const state = mangaBuildProgress(run, 67000);
  assert.equal(state.current, 2); assert.equal(state.completed, 1); assert.equal(state.pending, 3);
  assert.equal(state.message, "Generating · image 2 of 4 · The courtyard");
  assert.equal(state.timing, "1m 06s elapsed · 1m 01s in this step · 1 of 4 saved");
  assert.equal(state.elapsedMs, 66000);
  assert.equal(formatBuildElapsed(-10), "0s");
  assert.equal(formatBuildElapsed(999), "0s");
  run.phase = "saving"; run.phaseStartedAt = 67000;
  assert.match(mangaBuildProgress(run, 68000).message, /^Saving/);
  abort.abort();
  assert.equal(mangaBuildProgress(run, 69000).phase, "stopping");
  assert.doesNotMatch(JSON.stringify(state), /percent|estimate|remainingSeconds/);
});

test("Stop rejects a wait immediately even if a decoder or provider ignores cancellation", async () => {
  const work = deferred(), abort = new AbortController();
  const waiting = awaitBuildStep(work.promise, abort.signal);
  abort.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  // A later failure is consumed and cannot restart the abandoned operation.
  work.reject(new Error("late decoder failure"));
  await Promise.resolve();
});

test("exact guide reuse is bounded and changed guides or rasterizers never share cached pixels", async () => {
  let calls = 0;
  const raster = async svg => { calls++; return `pixels:${svg}`; };
  const cache = createReferenceRasterCache({ maxEntries: 2, maxCharacters: 80 });
  assert.equal(await cache("A", raster), "pixels:A");
  await cache("B", raster); await cache("A", raster);
  assert.equal(calls, 2);
  await cache("C", raster); await cache("B", raster);
  assert.equal(calls, 4, "least recently used entry is evicted");
  assert.equal(await cache("B", async () => "different decoder"), "different decoder");
  const large = createReferenceRasterCache({ maxEntries: 8, maxCharacters: 10 });
  let oversized = 0;
  const big = async () => { oversized++; return "x".repeat(11); };
  await large("A", big); await large("A", big);
  assert.equal(oversized, 2, "oversize results do not accumulate in memory");
});

test("cancelled or failed raster work never poisons cache reuse", async () => {
  const cache = createReferenceRasterCache(), pending = deferred(), abort = new AbortController();
  let calls = 0;
  const raster = async () => ++calls === 1 ? pending.promise : "fresh pixels";
  const first = cache("<svg />", raster, abort.signal);
  await Promise.resolve(); abort.abort();
  await assert.rejects(first, { name: "AbortError" });
  pending.resolve("late pixels");
  assert.equal(await cache("<svg />", raster), "fresh pixels");
  assert.equal(calls, 2);
  let failures = 0;
  const failing = async () => { if (++failures === 1) throw new Error("decode failed"); return "recovered"; };
  await assert.rejects(cache("bad", failing), /decode failed/);
  assert.equal(await cache("bad", failing), "recovered");
});

test("actual preparation reuses only exact SVG pixels while keeping reference order and source untouched", async () => {
  let calls = 0;
  const rasterize = async () => { calls++; return "data:image/png;base64,AQ=="; };
  const job = { key: "panel", sceneId: "scene", source: "author-source", options: { quality: "medium" }, request: {
    prompt: "Draw the scene", size: "1024x1024", references: [
      { role: "character", label: "Mira", data: "data:image/png;base64,Ag==" },
      { role: "sketch", label: "Staging", data: "<svg>exact guide</svg>" },
    ],
  } };
  const original = structuredClone(job);
  const first = await prepareArtworkRequest(job, { rasterize });
  const second = await prepareArtworkRequest(job, { rasterize, preview: true });
  assert.deepEqual(first, second); assert.deepEqual(job, original); assert.equal(calls, 1);
  assert.deepEqual(first.body.references, ["data:image/png;base64,Ag==", "data:image/png;base64,AQ=="]);
  job.request.references[1].data += " ";
  await prepareArtworkRequest(job, { rasterize }); assert.equal(calls, 2);
  const pending = deferred(), abort = new AbortController();
  const waiting = prepareArtworkRequest(job, { rasterize: () => pending.promise, signal: abort.signal });
  await Promise.resolve(); abort.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  pending.resolve("data:image/png;base64,Aw==");
});
