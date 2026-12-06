import test from "node:test";
import assert from "node:assert/strict";
import { canvasSpace, createCanvasSpaceResolver, canvasPosition, canvasPercent, stageRectangle, canvasBounds, unionCanvasBounds, resizeCanvasBox } from "../src/writing/board-canvas.js";
import { boardSurface, zoomBoardAt, boardPoint } from "../src/writing/board-viewport.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should equal ${expected}`);

test("legacy reference coordinates stay fixed before the first edit when a sidebar or window resizes", () => {
  const resolve = createCanvasSpaceResolver(), scene = { id: "legacy", board: { notes: [{ x: -20, y: 150 }] } };
  const before = structuredClone(scene);
  const initial = resolve(scene, 900, 600);
  assert.deepEqual(initial, { width: 900, height: 760 });
  assert.deepEqual(resolve(scene, 420, 900), initial, "opening the inspector does not shrink the reference frame");
  assert.deepEqual(resolve(structuredClone(scene), 1400, 1100), initial, "Undo/project copies keep the same scene coordinates");
  assert.deepEqual(scene, before, "viewing a scene never creates an authored edit");
  assert.deepEqual(canvasPosition(scene.board.notes[0], initial), { x: -180, y: 1140 });
  scene.board.space = { width: 1200, height: 1000 };
  assert.deepEqual(resolve(scene, 420, 900), scene.board.space, "saved coordinate metadata remains authoritative");
  delete scene.board.space;
  assert.deepEqual(resolve(scene, 420, 900), initial, "Undo of the first edit returns to its original frame");
  const hidden = { id: "not-visible" };
  resolve(hidden, 0, 0);
  assert.deepEqual(resolve(hidden, 700, 800), { width: 700, height: 800 }, "a hidden mount does not lock a fallback frame");
});

test("captured reference space keeps old card and sketch positions stable when the viewport or board extent grows", () => {
  const legacy = { board: { notes: [{ x: 25, y: 50 }] } };
  const captured = canvasSpace(legacy, 960, 760);
  const original = canvasPosition(legacy.board.notes[0], captured);
  legacy.board.space = captured;
  assert.deepEqual(canvasSpace(legacy, 1800, 1200), captured);
  assert.deepEqual(canvasPosition(legacy.board.notes[0], canvasSpace(legacy, 1800, 1200)), original);
  assert.deepEqual(original, { x: 240, y: 380 });
  assert.deepEqual(canvasPercent(original, captured), { x: 25, y: 50 });
  assert.deepEqual(canvasSpace({}, 20, 100000), { width: 64, height: 20000 });
});

test("signed positions round-trip beyond every side of the first board and clamp only at the stored coordinate limit", () => {
  const space = { width: 1000, height: 800 };
  for (const point of [{ x: -320, y: 2400 }, { x: 1900, y: -640 }, { x: -125000, y: 350000 }]) {
    const stored = canvasPercent(point, space);
    const restored = canvasPosition(stored, space);
    near(restored.x, point.x); near(restored.y, point.y);
  }
  assert.deepEqual(canvasPercent({ x: -1e9, y: 1e9 }, space), { x: -100000, y: 100000 });
  const item = { x: -50, y: 180 };
  assert.deepEqual(canvasPosition(item, space), { x: -500, y: 1440 });
  assert.deepEqual(item, { x: -50, y: 180 }, "coordinate conversion is read-only");
});

test("a stage container may move and resize independently of its internal character percentages", () => {
  const space = { width: 960, height: 760 };
  const scene = { placements: [{ id: "a", x: 30, y: 70, scale: 1 }], board: {} };
  assert.deepEqual(stageRectangle(scene, space), { x: 0, y: 0, ...space });
  const pose = structuredClone(scene.placements);
  scene.board.stage = { x: -1200, y: 2300, width: 1600, height: 900 };
  assert.deepEqual(stageRectangle(scene, space), scene.board.stage);
  assert.deepEqual(scene.placements, pose);
});

test("resize deltas give the same world dimensions at different zoom levels, respecting card and stage limits", () => {
  const original = { x: -400, y: 1200, width: 320, height: 240 };
  for (const scale of [0.05, 0.35, 0.75, 1, 2]) {
    assert.deepEqual(resizeCanvasBox(original, 140 * scale, 90 * scale, scale), { ...original, width: 460, height: 330 });
    assert.deepEqual(resizeCanvasBox(original, -10000, -10000, scale), { ...original, width: 160, height: 100 });
    assert.deepEqual(resizeCanvasBox(original, 100000, 100000, scale), { ...original, width: 4000, height: 4000 });
    assert.equal(resizeCanvasBox(original, 0, -10000, scale, { minHeight: 140 }).height, 140, "images retain their own minimum height");
    const stage = resizeCanvasBox(original, 100000, -100000, scale,
      { minWidth: 200, minHeight: 200, maxWidth: 10000, maxHeight: 10000 });
    assert.deepEqual(stage, { ...original, width: 10000, height: 200 });
  }
  assert.deepEqual(original, { x: -400, y: 1200, width: 320, height: 240 });
});

test("bounds include signed cards and resized dimensions without an argument-limit failure on dense sketches", () => {
  const rectangles = [{ x: -800, y: -500, width: 300, height: 450 }, { x: 1400, y: 1800, width: 600, height: 900 }];
  assert.deepEqual(canvasBounds(rectangles, 24), { left: -824, top: -524, right: 2024, bottom: 2724 });
  const a = canvasBounds(rectangles), b = { left: -2000, top: -100, right: 500, bottom: 4000 };
  assert.deepEqual(unionCanvasBounds(a, b), { left: -2000, top: -500, right: 2000, bottom: 4000 });
  assert.deepEqual(unionCanvasBounds(null, a), a);
  const points = Array.from({ length: 200000 }, (_, i) => ({ x: i - 100000, y: -i, width: 100, height: 50 }));
  assert.deepEqual(canvasBounds(points, 24), { left: -100024, top: -200023, right: 100123, bottom: 74 });
});

test("zoom preserves the world point beneath the cursor with negative board origins", () => {
  const view = { worldLeft: -1400, worldTop: -800, worldWidth: 4000, worldHeight: 3000,
    viewportWidth: 800, viewportHeight: 600, scale: 1, scrollLeft: 900, scrollTop: 800, cursorX: 300, cursorY: 200 };
  for (const scale of [0.7, 1.6]) {
    const initial = boardSurface(view), moved = zoomBoardAt(view, scale), after = boardSurface({ ...view, scale: moved.scale });
    near((view.scrollLeft + view.cursorX - initial.left) / initial.scale,
      (moved.scrollLeft + view.cursorX - after.left) / after.scale);
    near((view.scrollTop + view.cursorY - initial.top) / initial.scale,
      (moved.scrollTop + view.cursorY - after.top) / after.scale);
    const restored = zoomBoardAt({ ...view, ...moved }, 1);
    near(restored.scrollLeft, view.scrollLeft); near(restored.scrollTop, view.scrollTop);
    const leftEdge = after.left + view.worldLeft * scale;
    const rightEdge = after.left + (view.worldLeft + view.worldWidth) * scale;
    near(leftEdge, 24); near(after.width - rightEdge, 24);
  }
});

test("zoomed scroll and negative-origin translation agree with drop and sketch world coordinates", () => {
  for (const scale of [0.05, 0.35, 0.75, 1, 2]) {
    const view = { worldLeft: -900, worldTop: -500, worldWidth: 3000, worldHeight: 2200,
      viewportWidth: 700, viewportHeight: 500, scale };
    const surface = boardSurface(view), viewport = { left: 110, top: 70 }, scroll = { left: 240, top: 200 };
    const boardRect = { left: viewport.left - scroll.left + surface.left, top: viewport.top - scroll.top + surface.top };
    const world = { x: -250, y: 1100 };
    const screen = { x: boardRect.left + world.x * scale, y: boardRect.top + world.y * scale };
    const result = boardPoint(screen.x, screen.y, boardRect, scale);
    near(result.x, world.x); near(result.y, world.y);
    const stored = canvasPercent(result, { width: 1000, height: 800 });
    near(stored.x, -25); near(stored.y, 137.5);
  }
});

test("a small shifted canvas centers on screen when it fits without negative scroll requests", () => {
  const view = { worldLeft: -320, worldTop: -280, worldWidth: 400, worldHeight: 300,
    viewportWidth: 1000, viewportHeight: 800, scale: 1, scrollLeft: 0, scrollTop: 0, cursorX: 10, cursorY: 20 };
  const result = zoomBoardAt(view, 0.35), surface = boardSurface({ ...view, scale: result.scale });
  assert.equal(result.scrollLeft, 0);
  assert.equal(result.scrollTop, 0);
  near(surface.left + view.worldLeft * result.scale, (view.viewportWidth - view.worldWidth * result.scale) / 2);
  near(surface.top + view.worldTop * result.scale, (view.viewportHeight - view.worldHeight * result.scale) / 2);
});
