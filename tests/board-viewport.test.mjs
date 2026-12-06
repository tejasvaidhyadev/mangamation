import test from "node:test";
import assert from "node:assert/strict";
import { boardSurface, zoomBoardAt, panBoardBy, fitBoardZoom, boardPoint, boardPercent, boardDragPercent, clampBoardZoom } from "../src/writing/board-viewport.js";
import { selectSketchStrokes } from "../src/writing/sketch-labels.js";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} must equal ${expected}`);
const view = { worldWidth: 1600, worldHeight: 1800, viewportWidth: 650, viewportHeight: 480,
  scale: 1, scrollLeft: 340, scrollTop: 270, cursorX: 215, cursorY: 180 };

const pannedView = (view, next) => ({ ...view, ...next, worldLeft: next.bounds.left, worldTop: next.bounds.top,
  worldWidth: next.bounds.right - next.bounds.left, worldHeight: next.bounds.bottom - next.bounds.top });
const worldAt = (view, x = 0, y = 0) => {
  const surface = boardSurface(view);
  return { x: (view.scrollLeft + x - surface.left) / surface.scale, y: (view.scrollTop + y - surface.top) / surface.scale };
};

test("Fit and programmatic scroll positions do not automatically grow any canvas edges", () => {
  const fit = { ...view, worldLeft: -100, worldTop: -50, worldWidth: 700, worldHeight: 500,
    scale: fitBoardZoom(700, 500, view.viewportWidth, view.viewportHeight), scrollLeft: 0, scrollTop: 0 };
  const expected = { left: -100, top: -50, right: 600, bottom: 450 };
  for (let i = 0; i < 20; i++) assert.deepEqual(panBoardBy(fit, 0, 0).bounds, expected);
  assert.equal(panBoardBy(fit, 0, 0).scrollLeft, 0);
  assert.equal(panBoardBy(fit, 0, 0).scrollTop, 0);
});

test("panning extends only the approached edge and consumes the full delta without a jump", () => {
  for (const scale of [0.05, 0.5, 1, 2]) for (const [dx, dy] of [[-300, 0], [3000, 0], [0, -500], [0, 4000], [-1400, -800]]) {
    const start = { ...view, worldLeft: -200, worldTop: -300, worldWidth: 1000, worldHeight: 900,
      scrollLeft: 0, scrollTop: 0, scale };
    const before = worldAt(start, 170, 110), next = panBoardBy(start, dx, dy), moved = pannedView(start, next), after = worldAt(moved, 170, 110);
    near(after.x - before.x, dx / scale); near(after.y - before.y, dy / scale);
    if (!dx) { assert.equal(next.bounds.left, -200); assert.equal(next.bounds.right, 800); }
    if (!dy) { assert.equal(next.bounds.top, -300); assert.equal(next.bounds.bottom, 600); }
    if (dx < 0) assert.equal(next.bounds.right, 800);
    if (dy < 0) assert.equal(next.bounds.bottom, 600);
    assert.ok(next.scrollLeft >= 0 && next.scrollTop >= 0);
  }
});

test("long negative pans, return pans, and cursor zoom preserve one coordinate system", () => {
  let current = { ...view, worldLeft: -100, worldTop: -100, scrollLeft: 10, scrollTop: 20, scale: .8 };
  const original = worldAt(current, 250, 180), before = structuredClone(current);
  for (let i = 0; i < 100; i++) current = pannedView(current, panBoardBy(current, -80, -45));
  const far = worldAt(current, 250, 180);
  near(far.x, original.x - 10000); near(far.y, original.y - 5625);
  for (let i = 0; i < 100; i++) current = pannedView(current, panBoardBy(current, 80, 45));
  const returned = worldAt(current, 250, 180);
  near(returned.x, original.x); near(returned.y, original.y);
  const zoom = zoomBoardAt({ ...current, cursorX: 250, cursorY: 180 }, 1.5);
  const scaled = worldAt({ ...current, ...zoom }, 250, 180);
  near(scaled.x, returned.x); near(scaled.y, returned.y);
  assert.equal(before.worldLeft, -100, "pan planning does not mutate scene or caller state");
});

test("the first pan after Fit retains centered blank space instead of jumping at scroll zero", () => {
  const fit = { worldLeft: -1227.267, worldTop: -1421.56, worldWidth: 1850.267, worldHeight: 2211.56,
    viewportWidth: 596, viewportHeight: 400, scale: .159164, scrollLeft: 0, scrollTop: 0 };
  for (const [dx, dy] of [[120, -50], [-120, 50], [1, 0], [-1, 0], [0, 1], [0, -1], [120, 50], [-120, -50]]) {
    const before = worldAt(fit, 200, 180), next = pannedView(fit, panBoardBy(fit, dx, dy)), after = worldAt(next, 200, 180);
    near((after.x - before.x) * fit.scale, dx);
    near((after.y - before.y) * fit.scale, dy);
    const returned = pannedView(next, panBoardBy(next, -dx, -dy)), back = worldAt(returned, 200, 180);
    near(back.x, before.x); near(back.y, before.y);
  }
  // Exercise vertical centering as well as the actual reported horizontal case.
  const wide = { ...fit, worldWidth: 2211.56, worldHeight: 850.267 };
  for (const [dx, dy] of [[1, 1], [-1, -1], [50, -120], [-50, 120]]) {
    const before = worldAt(wide), next = pannedView(wide, panBoardBy(wide, dx, dy)), after = worldAt(next);
    near((after.x - before.x) * wide.scale, dx); near((after.y - before.y) * wide.scale, dy);
  }
});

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
