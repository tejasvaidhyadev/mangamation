import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createStoryboardPDF } from "../src/pdf-export.js";
import { newProject } from "../src/model.js";
import { appendScript, parseScript, reorderScenes } from "../src/authoring.js";
const fontData = (
  await readFile(new URL("../public/fonts/DejaVuSans.ttf", import.meta.url))
).toString("base64");
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4XmP4DwQACfsD/YcUtbcAAAAASUVORK5CYII=";
test("PDF exports every panel in reading order with valid pages and embedded text font", async () => {
  const p = newProject();
  appendScript(
    p,
    parseScript("# First\nFirst panel.\n\n# Second\nSecond panel."),
  );
  reorderScenes(p, p.scenes.map((s) => s.id).reverse());
  const calls = [];
  const pdf = await createStoryboardPDF(p, {
    fontData,
    rasterize: async (svg) => {
      calls.push(svg);
      return image;
    },
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes("Second"));
  assert.ok(pdf.getNumberOfPages() >= 2);
  const output = pdf.output();
  assert.ok(output.startsWith("%PDF-"));
  assert.ok(output.includes("/FontFile2"));
});
test("Long captions flow across pages instead of being silently truncated", async () => {
  const p = newProject();
  appendScript(p, parseScript("# Scene\nA caption."));
  p.scenes[0].panels[0].caption =
    "The complete dialogue continues on the next line. ".repeat(300);
  const pdf = await createStoryboardPDF(p, {
    fontData,
    rasterize: async () => image,
  });
  assert.ok(pdf.getNumberOfPages() > 3);
});
test("PDF font gaps are reported with an export alternative instead of losing characters", async () => {
  const p = newProject();
  appendScript(p, parseScript("# Scene\nA panel."));
  p.title = "物語";
  await assert.rejects(
    () => createStoryboardPDF(p, { fontData, rasterize: async () => image }),
    /offline reader/,
  );
});
