import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { hostedExampleSources } from "./hosted-examples.mjs";

const directory = "dist-hosted";
const paths = await readdir(directory, { recursive: true });
const files = [];
for (const path of paths) if ((await stat(join(directory, path))).isFile()) files.push(path);
const shell = files.filter(path => /\.(?:html|js|css)$/.test(path));
let shellBytes = 0;
for (const path of shell) {
  const content = await readFile(join(directory, path), "utf8");
  shellBytes += Buffer.byteLength(content);
  assert.doesNotMatch(content, /sk-proj-[A-Za-z0-9_-]{16,}/, "Never bundle an API key");
  assert.doesNotMatch(content, /data:image\/[^;]+;base64,[A-Za-z0-9+/=]{100000}/, `${path}: example images must not be inside startup code`);
}
assert.ok(shellBytes < 4 * 1024 * 1024, `The app shell must stay below 4 MiB; received ${shellBytes} bytes`);
const html = await readFile(join(directory, "index.html"), "utf8");
assert.match(html, /Third-party notices for Mangamation/);
assert.match(html, /<script\b[^>]*src="\.\/assets\/[^\"]+\.js"/);
assert.match(html, /<link\b[^>]*href="\.\/assets\/[^\"]+\.css"/);
let imageBytes = 0;
const checked = new Set();
for (const name of Object.keys(hostedExampleSources)) {
  const file = join(directory, "examples", `${name}.json`);
  const manifest = JSON.parse(await readFile(file, "utf8"));
  assert.equal(manifest.format, "mangamation-hosted-example");
  assert.equal(manifest.version, 1);
  assert.ok((await stat(file)).size < 1024 * 1024, `${name}: metadata should be lightweight`);
  for (const image of manifest.images) {
    const path = resolve(directory, "examples", image.url);
    assert.ok(path.startsWith(resolve(directory, "assets") + "/"));
    const bytes = await readFile(path);
    assert.equal(bytes.length, image.bytes, `${image.url}: complete image bytes`);
    assert.ok(image.url.includes(createHash("sha256").update(bytes).digest("hex")), `${image.url}: immutable content filename`);
    if (!checked.has(path)) imageBytes += bytes.length;
    checked.add(path);
  }
}
console.log(`Hosted build verified: ${(shellBytes / 1024).toFixed(0)} KiB startup HTML/JS/CSS; ${checked.size} cacheable images (${(imageBytes / 1024 / 1024).toFixed(1)} MiB), fetched only when an example is opened.`);
