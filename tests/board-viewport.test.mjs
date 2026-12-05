import test from "node:test";
import assert from "node:assert/strict";
import { boardSurface, zoomBoardAt, fitBoardZoom, boardPoint, boardPercent, boardDragPercent, clampBoardZoom } from "../src/writing/board-viewport.js";
import { selectSketchStrokes } from "../src/writing/sketch-labels.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} must equal ${expected}`);
const view = { worldWidth: 1600, worldHeight: 1800, viewportWidth: 650, viewportHeight: 480,
  scale: 1, scrollLeft: 340, scrollTop: 270, cursorX: 215, cursorY: 180 };

test("pinch zoom keeps the same board point beneath an off-center cursor in both directions", () => {
  for (const scale of [0.7, 1.6]) {
    const old = boardSurface(view), changed = zoomBoardAt(view, scale), next = boardSurface({ ...view, scale: changed.scale });
    near((view.scrollLeft + view.cursorX - old.left) / old.scale,
      (changed.scrollLeft + view.cursorX - next.left) / next.scale);
    near((view.scrollTop + view.cursorY - old.top) / old.scale,
      (changed.scrollTop + view.cursorY - next.top) / next.scale);
    const restored = zoomBoardAt({ ...view, ...changed }, 1);
    near(restored.scrollLeft, view.scrollLeft);
    near(restored.scrollTop, view.scrollTop);
  }
  assert.equal(view.scale, 1, "zoom planning does not mutate the caller's state");
});

test("zooming out centers a board that fits and never requests negative or unreachable scroll", () => {
  const small = { ...view, worldWidth: 600, worldHeight: 700, scrollLeft: 0, scrollTop: 0, cursorX: 620, cursorY: 460 };
  const next = zoomBoardAt(small, 0.35), surface = boardSurface({ ...small, scale: next.scale });
  assert.equal(next.scrollLeft, 0);
  assert.equal(next.scrollTop, 0);
  near(surface.left, (small.viewportWidth - small.worldWidth * next.scale) / 2);
  near(surface.top, (small.viewportHeight - small.worldHeight * next.scale) / 2);
  const maximum = zoomBoardAt({ ...view, scrollLeft: 99999, scrollTop: 99999 }, 2);
  const maxSurface = boardSurface({ ...view, scale: 2 });
  assert.equal(maximum.scrollLeft, maxSurface.width - view.viewportWidth);
  assert.equal(maximum.scrollTop, maxSurface.height - view.viewportHeight);
});

test("fit accounts for card extents and padding while respecting the 5–200 percent limits", () => {
  near(fitBoardZoom(900, 1000, 650, 480), 0.432);
  assert.equal(fitBoardZoom(9000, 10000, 650, 480), 0.05);
  assert.equal(fitBoardZoom(100, 100, 650, 480), 2);
  assert.equal(clampBoardZoom(0.01), 0.05);
  assert.equal(clampBoardZoom(0.1), 0.1);
  assert.equal(clampBoardZoom(8), 2);
  assert.equal(clampBoardZoom(NaN), 1);
});

test("card movement, pin endpoints and drop positions use unscaled board coordinates", () => {
  for (const scale of [0.35, 0.75, 1, 2]) {
    const rect = { left: 32 - 80 * scale, top: 64 - 120 * scale };
    const point = boardPoint(rect.left + 225 * scale, rect.top + 350 * scale, rect, scale);
    near(point.x, 225);
    near(point.y, 350);
    const moved = boardDragPercent(45 * scale, -30 * scale, 900, 600, scale);
    near(moved.x, 5);
    near(moved.y, -5);
    near((point.x - 24) / 900 * 100, 201 / 9);
  }
});

test("stage placement and labelled sketch selections stay aligned through zoom and scrolling", () => {
  const scene = { strokes: [[[20, 30], [40, 50]], [[65, 75], [85, 90]]] };
  for (const scale of [0.35, 0.75, 1, 2]) {
    const rect = { left: 80 - 130 * scale, top: 120 - 170 * scale, width: 900 * scale, height: 760 * scale };
    const point = (x, y) => boardPercent(rect.left + rect.width * x / 100, rect.top + rect.height * y / 100, rect);
    const character = point(65, 40);
    near(character.x, 65); near(character.y, 40);
    const start = point(18, 28), end = point(42, 52);
    assert.deepEqual(selectSketchStrokes(scene, { left: start.x, top: start.y, right: end.x, bottom: end.y }), [0]);
    const outside = boardPercent(rect.left - 20, rect.top + rect.height + 20, rect);
    assert.deepEqual(outside, { x: 0, y: 100 });
  }
});
