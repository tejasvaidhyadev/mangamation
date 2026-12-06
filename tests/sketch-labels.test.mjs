import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, validateProject } from "../src/model.js";
import { deleteSketchDrawing, eraseSketchStrokes, looseStrokeIndices, selectSketchStrokes, strokeBounds } from "../src/writing/sketch-labels.js";
import { artPlan } from "../src/writing/manga-render.js";
import { aiRequestFor } from "../src/writing/manga-ai-plan.js";

test("a sketch selection catches a stroke between points and skips already labelled strokes", () => {
  const scene = {
    strokes: [[[0, 0], [100, 100]], [[48, 50], [52, 50]], [[0, 20], [100, 20]]],
    sketchLabels: [{ id: "sketch-1", label: "Rail", strokes: [1] }],
  };
  assert.deepEqual(selectSketchStrokes(scene, { left: 48, top: 48, right: 52, bottom: 52 }), [0]);
  assert.deepEqual(strokeBounds(scene, [1]), { left: 48, top: 50, right: 52, bottom: 50 });
});

test("sketch selection and label bounds support ink beyond every original board edge", () => {
  const scene = { strokes: [[[-240, -130], [-210, -110]], [[160, 220], [180, 240]]] };
  assert.deepEqual(strokeBounds(scene, [0]), { left: -240, top: -130, right: -210, bottom: -110 });
  assert.deepEqual(strokeBounds(scene, [1]), { left: 160, top: 220, right: 180, bottom: 240 });
  assert.deepEqual(selectSketchStrokes(scene, { left: -230, top: -125, right: -215, bottom: -112 }), [0]);
  assert.deepEqual(selectSketchStrokes(scene, { left: 165, top: 225, right: 175, bottom: 235 }), [1]);
});

test("deleting a labelled drawing removes its strokes and preserves later labels", () => {
  const lines = [[[10, 10], [20, 20]], [[30, 30], [40, 40]], [[50, 50], [60, 60]]];
  const scene = { strokes: [...lines], sketchLabels: [
    { id: "stone", label: "Stone arch", strokes: [0] },
    { id: "lamp", label: "Lamp", strokes: [2] },
  ] };
  assert.equal(deleteSketchDrawing(scene, "stone"), true);
  assert.deepEqual(scene.strokes, lines.slice(1));
  assert.deepEqual(scene.sketchLabels, [{ id: "lamp", label: "Lamp", strokes: [1] }]);
  assert.deepEqual(looseStrokeIndices(scene), [0]);
});

test("erasing part of a labelled sketch preserves its prompt and reindexes surviving strokes", () => {
  const lines = [[[0, 0], [2, 2]], [[4, 4], [6, 6]], [[8, 8], [10, 10]]];
  const scene = { strokes: [...lines], sketchLabels: [
    { id: "arch", label: "Arch", prompt: "Make it stone.", strokes: [0, 2] },
    { id: "rain", label: "Rain", strokes: [1] },
  ] };
  assert.equal(eraseSketchStrokes(scene, new Set([0, 1])), true);
  assert.deepEqual(scene.strokes, [lines[2]]);
  assert.deepEqual(scene.sketchLabels, [{ id: "arch", label: "Arch", prompt: "Make it stone.", strokes: [0] }]);
  assert.equal(eraseSketchStrokes(scene, new Set([0])), true);
  assert.equal(scene.sketchLabels, undefined);
});

test("labelled sketches survive import and guide the matching scene's artwork", () => {
  const p = figureOneProject();
  const scene = p.scenes[0];
  scene.strokes = [[[10, 20], [32, 20]], [[32, 20], [45, 32]]];
  scene.sketchLabels = [
    { id: "sketch-bridge", label: "Footbridge", prompt: "Show cracked planks after rainfall.", strokes: [0] },
    { id: "sketch-duplicate", label: "Wrong label", strokes: [0] },
    { id: "sketch-missing", label: "Missing strokes", strokes: [4] },
  ];
  scene.background = "blank";
  scene.settingLocked = true;
  const restored = validateProject(p);
  assert.deepEqual(restored.scenes[0].sketchLabels, [scene.sketchLabels[0]]);
  assert.deepEqual(looseStrokeIndices(restored.scenes[0]), [1]);
  const plan = artPlan(restored);
  const panel = plan.find((item) => item.sceneId === scene.id);
  const { prompt } = aiRequestFor(restored, plan, panel, { sketch: "data:image/png;base64,AAAA" });
  assert.match(prompt, /Sketch 1: Footbridge · Direction: Show cracked planks after rainfall\./);
  assert.match(prompt, /Numbered markers match the sketch descriptions/);
  assert.match(prompt, /keep the rest of the backdrop simple/);
  assert.doesNotMatch(aiRequestFor(restored, plan, plan.find((item) => item.sceneId !== scene.id)).prompt, /Footbridge/);
});
