import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { externalizeExample, hostedExampleSources } from "../scripts/hosted-examples.mjs";
import { loadHostedExample } from "../src/hosted/load-example.js";

const image = "data:image/png;base64,AQIDBA==";
const url = new URL("https://example.test/mangamation/examples/default.json");
function fixture(data, { delay = false, failImage = false } = {}) {
  const { manifest, files } = externalizeExample(data);
  const calls = [];
  let active = 0, maxActive = 0;
  const fetchImpl = async (target, options) => {
    calls.push({ url: String(target), options });
    if (String(target) === String(url)) return new Response(JSON.stringify(manifest));
    active++;
    maxActive = Math.max(active, maxActive);
    if (delay) await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    if (failImage) return new Response("Unavailable", { status: 503 });
    const name = String(target).split("/mangamation/")[1];
    assert.ok(files.has(name), `asset URL respects hosted repository subpath: ${name}`);
    return new Response(files.get(name));
  };
  return { manifest, files, calls, fetchImpl, maxActive: () => maxActive };
}

test("hosted example reconstruction preserves all metadata, art bytes, names and repeated image assignments", async () => {
  const data = { title: "Unchanged story", assets: { face: { name: "Portrait", data: image }, other: { data: image } }, panels: [{ image }], notes: "data:image/png;base64,not canonical!" };
  const f = fixture(data), progress = [];
  const result = await loadHostedExample(url, { fetchImpl: f.fetchImpl, onProgress: event => progress.push(event) });
  assert.deepEqual(result, data);
  assert.equal(f.files.size, 1, "identical pixels are downloaded once");
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].options.cache, "no-cache", "metadata must revalidate after a deployment");
  assert.equal(f.calls[1].options.cache, "force-cache", "hashed image bytes can be reused across deployments");
  assert.deepEqual(progress.at(-1), { stage: "ready", total: 1, completed: 1, loadedBytes: 4, totalBytes: 4 });
  result.title = "Edited";
  assert.equal((await loadHostedExample(url, { fetchImpl: f.fetchImpl })).title, data.title);
});

test("large example downloads are bounded to four concurrent images", async () => {
  const data = Array.from({ length: 10 }, (_, index) => ({ image: `data:image/png;base64,${Buffer.from([index]).toString("base64")}` }));
  const f = fixture(data, { delay: true });
  assert.deepEqual(await loadHostedExample(url, { fetchImpl: f.fetchImpl }), data);
  assert.equal(f.maxActive(), 4);
});

test("a failed or truncated image rejects the whole example and permits retry", async () => {
  const f = fixture({ image }, { failImage: true });
  await assert.rejects(loadHostedExample(url, { fetchImpl: f.fetchImpl }), /could not be loaded/);
  const healthy = fixture({ image });
  healthy.manifest.images[0].bytes++;
  await assert.rejects(loadHostedExample(url, { fetchImpl: healthy.fetchImpl }), /incomplete/);
  assert.deepEqual(await loadHostedExample(url, { fetchImpl: fixture({ image }).fetchImpl }), { image });
});

test("aborted example loading does not start a request or return a partial document", async () => {
  const f = fixture({ image });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loadHostedExample(url, { fetchImpl: f.fetchImpl, signal: controller.signal }), { name: "AbortError" });
  assert.equal(f.calls.length, 0);
});

test("invalid manifests and image destination paths are rejected", async () => {
  const f = fixture({ image });
  f.manifest.images[0].bindings[0].path = ["__proto__", "image"];
  await assert.rejects(loadHostedExample(url, { fetchImpl: f.fetchImpl }), /missing its destination/);
  const other = fixture({ image });
  other.manifest.images[0].url = "https://other.test/image.png";
  await assert.rejects(loadHostedExample(url, { fetchImpl: other.fetchImpl }), /invalid image file/);
});

test("the real default book externalizes and reassembles without any story, image or assignment changes", async () => {
  const original = JSON.parse(await readFile(new URL(`../${hostedExampleSources.default}`, import.meta.url), "utf8"));
  const f = fixture(original);
  const manifestSize = Buffer.byteLength(JSON.stringify(f.manifest));
  assert.ok(manifestSize < 250000, `default metadata ${manifestSize} bytes`);
  const result = await loadHostedExample(url, { fetchImpl: f.fetchImpl });
  assert.deepEqual(result, original);
  assert.ok(f.files.size >= 80, "cover, fitted art, originals and photo references stay present");
});
