import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { thoughtCloudExampleProject } from "../src/writing/thought-example.js";
import { chapterBeats, renderPages } from "../src/writing/manga-render.js";
import { validateProject } from "../src/model.js";
import { mangaHTML } from "../src/writing/manga-export.js";

test("the bundled editable example contains three distinct image thoughts and preserves sources through export", () => {
  const assets = JSON.parse(readFileSync(new URL("../docs/test-stories/thought-cloud-assets.json", import.meta.url)));
  const project = thoughtCloudExampleProject(assets), before = structuredClone(project);
  assert.equal(chapterBeats(project).length, 3);
  assert.equal(new Set(project.scenes.flatMap(scene => Object.values(scene.mangaThoughtImages).flatMap(Object.values))).size, 3);
  const svg = renderPages(project, { rtl: false }).join("");
  assert.equal((svg.match(/class="m-thought-image"/g) || []).length, 3);
  assert.doesNotMatch(svg, /AN ENVELOPE ON THE STATION BENCH|A KEY BENEATH THE PAPER LINING|A GARDEN ABOVE THE STATION/);
  const printed = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(match => match[1]).join(" ").replace(/\s+/g, " ");
  for (const caption of ["Earlier that evening.", "The clue was inside.", "What waits upstairs?"]) assert.ok(printed.includes(caption));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))).scenes.map(s => s.draft), project.scenes.map(s => s.draft));
  assert.equal((mangaHTML(project).match(/class="m-thought-image"/g) || []).length, 3);
  assert.deepEqual(project, before);
});
