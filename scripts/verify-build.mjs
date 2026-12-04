import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const files = await readdir("dist");
assert.deepEqual(
  files,
  ["index.html"],
  "Deliver exactly one self-contained HTML file",
);
const html = await readFile("dist/index.html", "utf8");
assert.match(html, /<script type="module"[^>]*>/);
assert.match(html, /<style[^>]*>/);
assert.match(html, /Third-party notices for Mangamation/);
assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=/i);
assert.doesNotMatch(html, /<link\b[^>]*(?:stylesheet|modulepreload)/i);
assert.doesNotMatch(html, /\/api\/(?:writing|image-models|images)/);
assert.doesNotMatch(
  html,
  /sk-proj-[A-Za-z0-9_-]{16,}/,
  "Never bundle an API key",
);
console.log(
  `Standalone build verified: ${(Buffer.byteLength(html) / 1024).toFixed(0)} KiB; no external scripts, styles or application backend.`,
);
