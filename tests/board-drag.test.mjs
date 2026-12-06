import test from "node:test";
import assert from "node:assert/strict";
import { stageGrabOffset, stageDragPosition, canvasBounds, unionCanvasBounds } from "../src/writing/board-canvas.js";
import { boardPoint, boardSurface, preserveBoardView } from "../src/writing/board-viewport.js";
import { captureCanvasDrag } from "../src/writing/board-pointer-drag.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} should equal ${b}`);
const pointer = (x, y, pointerId = 1) => ({ clientX: x, clientY: y, pointerId });

test("off-center character grabs preserve their anchor at Fit, default, and enlarged zoom", () => {
  for (const zoom of [.05, .48, .81, 1, 2]) {
    const rect = { left: -120, top: 82, width: 700 * zoom, height: 760 * zoom };
    const placement = { x: 24, y: 52 };
    const down = pointer(rect.left + rect.width * .24 - 11 * zoom, rect.top + rect.height * .52 - 3 * zoom);
    const offset = stageGrabOffset(rect, placement, down);
    const next = stageDragPosition(rect, offset, pointer(down.clientX + 50 * zoom, down.clientY - 20 * zoom));
    near(next.x, 24 + 50 / 700 * 100);
    near(next.y, 52 - 20 / 760 * 100);
    assert.deepEqual(placement, { x: 24, y: 52 });
    const still = stageDragPosition(rect, offset, down);
    near(still.x, 24); near(still.y, 52);
  }
});

test("edge panning changes the stage rectangle without losing the character grab offset", () => {
  const rect = { left: 180, top: -80, width: 480, height: 360 };
  const down = pointer(300, 100), offset = stageGrabOffset(rect, { x: 28, y: 52 }, down);
  const afterPan = { ...rect, left: rect.left - 24, top: rect.top + 24 };
  const next = stageDragPosition(afterPan, offset, down);
  near(next.x, 33); near(next.y, 52 - 24 / 360 * 100);
  assert.deepEqual(stageDragPosition(rect, offset, pointer(-1e5, 1e5)), { x: 5, y: 90 });
});

function gesture() {
  class Surface extends EventTarget {
    capture = new Set();
    releases = 0;
    setPointerCapture(id) { this.capture.add(id); }
    hasPointerCapture(id) { return this.capture.has(id); }
    releasePointerCapture(id) { this.capture.delete(id); this.releases++; this.fire("lostpointercapture", { pointerId: id }); }
    fire(type, values = {}) {
      const event = Object.assign(new Event(type, { cancelable: true }), values);
      this.dispatchEvent(event); return event;
    }
  }
  const target = new Surface(), doc = new Surface(), win = new Surface();
  target.ownerDocument = doc; doc.defaultView = win;
  let current = true;
  const moves = [], finishes = [];
  const cancel = captureCanvasDrag(pointer(50, 60), { target, isCurrent: () => current,
    onMove: event => moves.push(pointer(event.clientX, event.clientY, event.pointerId)),
    onFinish: result => finishes.push(result) });
  return { target, doc, win, moves, finishes, cancel, stale: () => { current = false; } };
}

test("the actual pointer handler ignores other pointers and commits a captured gesture exactly once", () => {
  const g = gesture();
  g.target.fire("pointermove", pointer(200, 200, 2));
  g.target.fire("pointerup", pointer(200, 200, 2));
  assert.deepEqual(g.moves, []); assert.deepEqual(g.finishes, []);
  assert.equal(g.target.hasPointerCapture(1), true);
  g.target.fire("pointermove", pointer(53, 62));
  assert.deepEqual(g.moves, [], "small clicks do not start a drag");
  g.target.fire("pointermove", pointer(120, 90));
  g.target.fire("pointerup", pointer(125, 91));
  assert.deepEqual(g.moves, [pointer(120, 90), pointer(125, 91)], "the final coalesced position is included");
  assert.deepEqual(g.finishes, [{ moved: true, cancelled: false }]);
  assert.equal(g.target.releases, 1);
  g.target.fire("pointerup", pointer(200, 200));
  g.target.fire("pointermove", pointer(300, 300));
  g.doc.fire("keydown", { key: "Escape" });
  assert.equal(g.finishes.length, 1, "release, lost capture, and later Escape cannot create a second Undo operation");
  assert.equal(g.moves.length, 2, "finished listeners are removed");
});

test("Escape, pointer cancellation, lost capture, window blur, and scene changes never commit", () => {
  for (const cause of ["escape", "pointercancel", "lostpointercapture", "blur", "scene", "destroy"]) {
    const g = gesture();
    g.target.fire("pointermove", pointer(120, 90));
    if (cause === "escape") assert.equal(g.doc.fire("keydown", { key: "Escape" }).defaultPrevented, true);
    else if (cause === "blur") g.win.fire("blur");
    else if (cause === "scene") { g.stale(); g.target.fire("pointerup", pointer(120, 90)); }
    else if (cause === "destroy") g.cancel();
    else g.target.fire(cause, { pointerId: 1 });
    g.target.fire("pointerup", pointer(140, 100));
    assert.deepEqual(g.finishes, [{ moved: true, cancelled: true }], cause);
    assert.equal(g.target.hasPointerCapture(1), false, cause);
  }
});

test("tap preserves expression-picker behavior and Escape before moving cancels the tap", () => {
  const g = gesture(); g.target.fire("pointerup", pointer(52, 62));
  assert.deepEqual(g.finishes, [{ moved: false, cancelled: false }]);
  const cancelled = gesture(); cancelled.doc.fire("keydown", { key: "Escape" });
  cancelled.target.fire("pointerup", pointer(50, 60));
  assert.deepEqual(cancelled.finishes, [{ moved: false, cancelled: true }]);
});

test("whole-stage pointer deltas remain world-sized through zoom and a shifted pan origin", () => {
  for (const zoom of [.05, .48, .81, 1, 2]) {
    const before = { left: 160, top: -100 }, down = pointer(300, 200);
    const anchor = boardPoint(down.clientX, down.clientY, before, zoom);
    const after = { left: before.left - 24, top: before.top + 24 };
    const next = boardPoint(down.clientX + 70, down.clientY - 20, after, zoom);
    near(next.x - anchor.x, 94 / zoom);
    near(next.y - anchor.y, -44 / zoom);
  }
});

test("repeated Stage previews after Fit preserve the grab point through growing bounds and commit", () => {
  for (const scale of [.05, 396 / 762, 1, 2]) for (const [dx, dy] of [[70, 45], [-70, -45], [70, -45], [-70, 45], [0, 70], [-70, 0]]) {
    const stage = { x: 0, y: 0, width: 336, height: 702 };
    let bounds = canvasBounds([stage], 30);
    const extent = () => ({ worldLeft: bounds.left, worldTop: bounds.top,
      worldWidth: bounds.right - bounds.left, worldHeight: bounds.bottom - bounds.top,
      viewportWidth: 597, viewportHeight: 444, scale });
    let surface = boardSurface(extent());
    let scrollLeft = Math.max(0, (surface.width - 597) / 2), scrollTop = Math.max(0, (surface.height - 444) / 2);
    const origin = { left: surface.left - scrollLeft, top: surface.top - scrollTop };
    const down = pointer(origin.left + 70 * scale, origin.top + 20 * scale);
    const anchor = boardPoint(down.clientX, down.clientY, origin, scale);
    let moved;
    const render = rectangle => {
      bounds = unionCanvasBounds(bounds, canvasBounds([rectangle], 30));
      const next = preserveBoardView(extent(), { ...surface, scrollLeft, scrollTop });
      ({ bounds, surface, scrollLeft, scrollTop } = next);
      near(surface.left - scrollLeft, origin.left); near(surface.top - scrollTop, origin.top);
      assert.ok(scrollLeft >= 0 && scrollLeft <= surface.width - 597 + 1e-8);
      assert.ok(scrollTop >= 0 && scrollTop <= surface.height - 444 + 1e-8);
    };
    for (let step = 1; step <= 12; step++) {
      const at = boardPoint(down.clientX + dx * step / 12, down.clientY + dy * step / 12,
        { left: surface.left - scrollLeft, top: surface.top - scrollTop }, scale);
      moved = { ...stage, x: at.x - anchor.x, y: at.y - anchor.y };
      near(moved.x, dx * step / 12 / scale); near(moved.y, dy * step / 12 / scale);
      render(moved);
    }
    render(moved); // The committed model rerenders the final preview rectangle.
    near(moved.x * scale, dx); near(moved.y * scale, dy);
    render(stage); // Undo/cancellation restores the rectangle without moving the viewport.
    assert.deepEqual(stage, { x: 0, y: 0, width: 336, height: 702 });
  }
});

test("preserving an unchanged centered board does not grow its bounds", () => {
  const view = { worldLeft: -30, worldTop: -30, worldWidth: 396, worldHeight: 762,
    viewportWidth: 597, viewportHeight: 444, scale: 396 / 762 };
  const surface = boardSurface(view), before = structuredClone(view);
  const result = preserveBoardView(view, { ...surface, scrollLeft: 0, scrollTop: 0 });
  assert.deepEqual(result.bounds, { left: -30, top: -30, right: 366, bottom: 732 });
  assert.deepEqual(result.surface, surface);
  assert.equal(result.scrollLeft, 0); assert.equal(result.scrollTop, 0);
  assert.deepEqual(view, before);
});
