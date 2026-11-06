import test from "node:test";
import assert from "node:assert/strict";
import { newProject, validateProject, copy, makeScene } from "../src/model.js";
import {
  appendScript,
  parseScript,
  SCRIPT_EXAMPLE,
  duplicatePanel,
  reorderScenes,
  makePanel,
} from "../src/authoring.js";
import {
  ensureFrameLayout,
  moveFrame,
  resizeFrame,
  setPanelFrame,
} from "../src/frame-layout.js";
const story = () => {
  const p = newProject();
  appendScript(p, parseScript(SCRIPT_EXAMPLE));
  ensureFrameLayout(p);
  return p;
};
test("legacy stories receive stable frames once without changing their authored content", () => {
  const p = newProject();
  appendScript(p, parseScript(SCRIPT_EXAMPLE));
  const caption = p.scenes[0].panels[0].caption;
  assert.equal(ensureFrameLayout(p), true);
  const snapshot = copy(p);
  assert.equal(ensureFrameLayout(p), false);
  assert.deepEqual(p, snapshot);
  assert.equal(p.scenes[0].panels[0].caption, caption);
  assert.doesNotThrow(() => validateProject(p));
});
test("reading-order changes do not move frames or scene origins", () => {
  const p = story(),
    positions = p.scenes.map((s) => ({
      canvas: copy(s.canvas),
      panels: s.panels.map((v) => copy(v.frame)),
    }));
  reorderScenes(p, p.scenes.map((s) => s.id).reverse());
  ensureFrameLayout(p);
  assert.deepEqual(
    p.scenes.map((s) => ({
      canvas: s.canvas,
      panels: s.panels.map((v) => v.frame),
    })),
    positions,
  );
});
test("adding a panel avoids occupied frames while duplicating offsets the copy", () => {
  const p = story(),
    s = p.scenes[0],
    original = copy(s.panels[0].frame);
  s.panels.push(makePanel());
  ensureFrameLayout(p);
  assert.equal(s.panels.at(-1).frame.y, 488);
  const duplicate = duplicatePanel(s, s.panels[0].id);
  assert.equal(duplicate.frame.x, original.x + 24);
  assert.equal(duplicate.frame.y, original.y + 24);
  assert.deepEqual(s.panels[0].frame, original);
});
test("resizing anchors opposite edges and respects minimum dimensions", () => {
  const f = { x: 100, y: 200, width: 400, height: 320 };
  assert.deepEqual(resizeFrame(f, 80, 60, { left: true, top: true }), {
    x: 180,
    y: 260,
    width: 320,
    height: 260,
  });
  const min = resizeFrame(f, 900, 900, { left: true, top: true });
  assert.equal(min.x + min.width, 500);
  assert.equal(min.y + min.height, 520);
  assert.equal(min.width, 180);
  assert.equal(min.height, 220);
});
test("direct movement and resizing do not modify text, order, or neighboring frames", () => {
  const p = story(),
    before = copy(p),
    id = p.scenes[0].panels[0].id;
  setPanelFrame(p, id, moveFrame(p.scenes[0].panels[0].frame, 27, -14));
  assert.equal(
    p.scenes[0].panels[0].frame.x,
    before.scenes[0].panels[0].frame.x + 27,
  );
  assert.equal(
    p.scenes[0].panels[0].caption,
    before.scenes[0].panels[0].caption,
  );
  assert.deepEqual(p.scenes[0].panels[1], before.scenes[0].panels[1]);
  assert.deepEqual(p.readingOrder, before.readingOrder);
  assert.deepEqual(
    validateProject(p).scenes[0].panels[0].frame,
    p.scenes[0].panels[0].frame,
  );
});
test("invalid imported frame geometry and scene origins are rejected", () => {
  for (const field of ["x", "y", "width", "height"]) {
    const p = story();
    p.scenes[0].panels[0].frame[field] = Infinity;
    assert.throws(() => validateProject(p));
  }
  const p = story();
  p.scenes[0].canvas.x = "100";
  assert.throws(() => validateProject(p));
  assert.throws(() =>
    setPanelFrame(story(), "missing", { x: 0, y: 0, width: 288, height: 315 }),
  );
});

test("the supported 200-scene capacity fits within validated canvas coordinates", () => {
  const p = newProject();
  for (let i = 0; i < 200; i++) {
    const scene = makeScene();
    scene.panels = Array.from({ length: 30 }, () => makePanel());
    p.scenes.push(scene);
  }
  ensureFrameLayout(p);
  assert.doesNotThrow(() => validateProject(p));
});
