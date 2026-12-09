import test from "node:test";
import assert from "node:assert/strict";
import { attachThoughtDrag } from "../src/writing/manga-thought-drag.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} should equal ${b}`);
const matrix = (scale = 1) => ({ a: scale, b: 0, c: 0, d: scale, e: 75, f: -40,
  inverse() { return { a: 1 / scale, b: 0, c: 0, d: 1 / scale, e: -75 / scale, f: 40 / scale }; } });
const screen = (m, x, y) => ({ clientX: m.a * x + m.c * y + m.e, clientY: m.b * x + m.d * y + m.f, pointerId: 1 });

class Surface extends EventTarget {
  dataset = {}; attrs = {}; children = []; parentElement = null; isConnected = true;
  capture = new Set(); classes = new Set(); focuses = 0;
  classList = { add: value => this.classes.add(value), remove: value => this.classes.delete(value) };
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  closest(selector) { return selector.split(",").some(part => part === ".m-edit[data-thought-index]" && this.dataset.thoughtIndex !== undefined || part === ".m-edit[data-speech-index]" && this.dataset.speechIndex !== undefined) ? this : this.parentElement?.closest(selector); }
  querySelectorAll() { return this.children.flatMap(child => [...(child.dataset.thoughtIndex === undefined && child.dataset.speechIndex === undefined ? [] : [child]), ...child.querySelectorAll()]); }
  append(child) { child.parentElement = this; this.children.push(child); }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  focus() { this.focuses++; }
  setPointerCapture(id) { this.capture.add(id); }
  hasPointerCapture(id) { return this.capture.has(id); }
  releasePointerCapture(id) { this.capture.delete(id); this.fire("lostpointercapture", { pointerId: id }); }
  fire(type, values = {}, target = this) {
    const event = Object.assign(new Event(type, { cancelable: true, bubbles: true }), values);
    Object.defineProperty(event, "target", { value: target });
    this.dispatchEvent(event); return event;
  }
}

function setup(t, scale = 1, callbacks = {}) {
  const host = new Surface(), parent = new Surface(), target = new Surface(), doc = new Surface(), win = new Surface();
  host.ownerDocument = parent.ownerDocument = target.ownerDocument = doc; doc.defaultView = win;
  host.append(parent); parent.append(target);
  target.dataset = { scene: "scene1", panel: "panel1", speaker: "mia", thoughtIndex: "0",
    dragX: "130", dragY: "150", dragWidth: "60", dragHeight: "40",
    dragBoundX: "100", dragBoundY: "100", dragBoundWidth: "250", dragBoundHeight: "180" };
  let transform = matrix(scale); parent.getScreenCTM = () => transform;
  const moves = [], taps = [], lifecycle = [];
  const drag = attachThoughtDrag(host, {
    onMove: (data, position) => { moves.push({ data, position, transform: target.getAttribute("transform") }); callbacks.onMove?.(data, position); },
    onTap: node => taps.push(node), onDragStart: () => lifecycle.push("start"),
    onDragEnd: () => { lifecycle.push("end"); callbacks.onDragEnd?.(); },
    canStart: callbacks.canStart,
  });
  t.after(() => drag.destroy());
  return { host, parent, target, doc, win, moves, taps, lifecycle, drag,
    pointer: (x, y) => screen(transform, x, y), transform: value => { transform = value; },
    down(x = 140, y = 160) { return host.fire("pointerdown", screen(transform, x, y), target); } };
}

test("dragging uses parent SVG coordinates at every zoom and commits once on release", t => {
  for (const scale of [.25, 1, 2.5]) {
    const g = setup(t, scale), down = g.down();
    assert.ok(down.defaultPrevented); assert.ok(down.cancelBubble);
    assert.equal(g.drag.isDragging(), true, "pending clicks also hold live refresh");
    assert.equal(g.target.hasPointerCapture(1), true);
    g.target.fire("pointermove", { ...g.pointer(200, 110), pointerId: 2 });
    assert.equal(g.target.getAttribute("transform"), null, "other pointers do not move this thought");
    g.target.fire("pointermove", g.pointer(200, 110));
    assert.equal(g.target.getAttribute("transform"), "translate(60 -50)");
    assert.deepEqual(g.moves, [], "preview does not create history entries");
    g.target.fire("pointerup", g.pointer(210, 120));
    assert.equal(g.moves.length, 1);
    near(g.moves[0].position.x, 100 / 190); near(g.moves[0].position.y, 10 / 140);
    assert.equal(g.moves[0].transform, null, "temporary transform is removed before the model rerenders");
    assert.equal(g.drag.isDragging(), false); assert.equal(g.target.hasPointerCapture(1), false);
    g.target.fire("pointerup", g.pointer(230, 120));
    assert.equal(g.moves.length, 1, "release and lost capture cannot double-save");
    assert.deepEqual(g.lifecycle, ["start", "end"]); assert.deepEqual(g.taps, []);
    const click = g.host.fire("click", { detail: 1 }, g.target);
    assert.ok(click.defaultPrevented, "the click following drag cannot open an editor or turn the book");
  }
});

test("drag keeps the full cloud inside the panel and survives a shifted viewport", t => {
  const g = setup(t, 2); g.down();
  g.target.fire("pointermove", g.pointer(-500, 500));
  assert.equal(g.target.getAttribute("transform"), "translate(-30 90)");
  const shifted = { ...matrix(2), e: 25, f: 20, inverse() { return { a: .5, b: 0, c: 0, d: .5, e: -12.5, f: -10 }; } };
  g.transform(shifted);
  g.target.fire("pointerup", g.pointer(1000, -1000));
  assert.deepEqual(g.moves[0].position, { x: 1, y: 0 });
});

test("tap edits once, while the four-screen-pixel threshold remains independent of zoom", t => {
  const g = setup(t, .5); g.down();
  g.target.fire("pointermove", g.pointer(144, 162));
  assert.equal(g.target.getAttribute("transform"), null);
  g.target.fire("pointerup", g.pointer(144, 162));
  assert.deepEqual(g.taps, [g.target]); assert.deepEqual(g.moves, []);
  assert.equal(g.drag.isDragging(), false);
  assert.ok(g.host.fire("click", { detail: 1 }, g.target).defaultPrevented);
  assert.deepEqual(g.taps, [g.target]);
});

test("Escape, cancellation, lost capture, blur, detached targets and destroy restore without saving", t => {
  for (const cause of ["escape", "pointercancel", "lostpointercapture", "blur", "detached", "replaced", "cancel", "destroy"]) {
    const g = setup(t); g.down(); g.target.fire("pointermove", g.pointer(200, 180));
    if (cause === "escape") assert.ok(g.doc.fire("keydown", { key: "Escape" }).defaultPrevented);
    else if (cause === "blur") g.win.fire("blur");
    else if (cause === "detached") { g.target.isConnected = false; g.target.fire("pointerup", g.pointer(200, 180)); }
    else if (cause === "replaced") { g.target.dataset.panel = "different"; g.target.fire("pointerup", g.pointer(200, 180)); }
    else if (cause === "cancel") g.drag.cancel();
    else if (cause === "destroy") g.drag.destroy();
    else g.target.fire(cause, { pointerId: 1 });
    assert.equal(g.target.getAttribute("transform"), null, cause);
    assert.equal(g.drag.isDragging(), false, cause); assert.equal(g.target.hasPointerCapture(1), false, cause);
    assert.deepEqual(g.moves, [], cause); assert.deepEqual(g.taps, [], cause);
    assert.deepEqual(g.lifecycle, ["start", "end"], cause);
  }
});

test("an unrelated control remains clickable immediately after dragging", t => {
  const g = setup(t), nextPage = new Surface(); g.host.append(nextPage);
  g.down(); g.target.fire("pointermove", g.pointer(200, 180)); g.target.fire("pointerup", g.pointer(200, 180));
  assert.equal(g.host.fire("click", { detail: 1 }, nextPage).defaultPrevented, false);
  assert.equal(g.moves.length, 1);
});

test("keyboard arrows move only the thought, Home resets, and Enter or Space edits", async t => {
  const g = setup(t);
  const right = g.host.fire("keydown", { key: "ArrowRight" }, g.target);
  assert.ok(right.defaultPrevented); assert.ok(right.cancelBubble);
  near(g.moves[0].position.x, 34 / 190); near(g.moves[0].position.y, 50 / 140);
  g.host.fire("keydown", { key: "ArrowUp", shiftKey: true }, g.target);
  near(g.moves[1].position.y, 30 / 140);
  g.host.fire("keydown", { key: "Home" }, g.target);
  assert.equal(g.moves[2].position, null);
  for (const key of ["Enter", " "]) assert.ok(g.host.fire("keydown", { key }, g.target).defaultPrevented);
  assert.deepEqual(g.taps, [g.target, g.target]);
  assert.equal(g.host.fire("keydown", { key: "ArrowRight", ctrlKey: true }, g.target).defaultPrevented, false);
  await Promise.resolve(); assert.ok(g.target.focuses >= 3, "focus is restored after model updates");
});

test("invalid geometry and a disabled interaction leave normal controls untouched", t => {
  const off = setup(t, 1, { canStart: () => false });
  assert.equal(off.down().defaultPrevented, false); assert.equal(off.drag.isDragging(), false);
  for (const key of ["dragWidth", "dragBoundWidth", "dragX"]) {
    const g = setup(t); g.target.dataset[key] = "NaN";
    assert.equal(g.down().defaultPrevented, false); assert.deepEqual(g.lifecycle, []);
  }
  const singular = setup(t, 0); assert.equal(singular.down().defaultPrevented, false);
});

test("destroy removes the host handlers and keyboard focus follows a replacement thought", async t => {
  let g, replacement;
  g = setup(t, 1, { onDragEnd() {
    queueMicrotask(() => {
      replacement = new Surface(); replacement.dataset = { ...g.target.dataset };
      g.parent.children = []; g.parent.append(replacement);
    });
  } });
  g.host.fire("keydown", { key: "ArrowRight" }, g.target);
  await Promise.resolve();
  assert.equal(replacement.focuses, 1);
  g.drag.destroy();
  assert.equal(g.host.fire("pointerdown", g.pointer(140, 160), replacement).defaultPrevented, false);
});


test("speech bubbles share bounded zoom-aware dragging while retaining their distinct address", t => {
  for (const scale of [.25, 1, 2.5]) {
    const g = setup(t, scale);
    delete g.target.dataset.thoughtIndex; g.target.dataset.speechIndex = "1";
    assert.ok(g.down().defaultPrevented);
    g.target.fire("pointermove", g.pointer(-500, -500));
    g.target.fire("pointerup", g.pointer(-500, -500));
    assert.equal(g.moves.length, 1);
    assert.equal(g.moves[0].data.speechIndex, "1");
    assert.equal(g.moves[0].data.thoughtIndex, undefined);
    assert.deepEqual(g.moves[0].position, { x: 0, y: 0 });
    assert.equal(g.target.getAttribute("transform"), null);
  }
});

test("a speech address becoming a thought during drag cancels instead of moving the wrong entry", t => {
  const g = setup(t);
  delete g.target.dataset.thoughtIndex; g.target.dataset.speechIndex = "0";
  g.down(); g.target.fire("pointermove", g.pointer(200, 180));
  delete g.target.dataset.speechIndex; g.target.dataset.thoughtIndex = "0";
  g.target.fire("pointerup", g.pointer(200, 180));
  assert.deepEqual(g.moves, []);
  assert.equal(g.target.getAttribute("transform"), null);
});


test("drag and keyboard saves anchor bubble centers to fitted image pixels when supplied", t => {
  const g = setup(t, 2);
  Object.assign(g.target.dataset, { dragArtX: "100", dragArtY: "110", dragArtWidth: "200", dragArtHeight: "100" });
  g.down(); g.target.fire("pointermove", g.pointer(200, 180)); g.target.fire("pointerup", g.pointer(200, 180));
  assert.deepEqual(g.moves[0].position.anchor, { x: .6, y: .8 });
  near(g.moves[0].position.x, 90 / 190); near(g.moves[0].position.y, 70 / 140);
  g.host.fire("keydown", { key: "ArrowRight" }, g.target);
  assert.deepEqual(g.moves[1].position.anchor, { x: .32, y: .6 });
  g.host.fire("keydown", { key: "Home" }, g.target);
  assert.equal(g.moves[2].position, null, "reset clears both coordinate forms together");
});

test("invalid fitted-image metadata keeps the established panel-coordinate fallback", t => {
  for (const art of [{ dragArtWidth: "0" }, { dragArtX: "NaN" }, { dragArtHeight: "Infinity" }]) {
    const g = setup(t);
    Object.assign(g.target.dataset, { dragArtX: "100", dragArtY: "110", dragArtWidth: "200", dragArtHeight: "100", ...art });
    g.host.fire("keydown", { key: "ArrowRight" }, g.target);
    assert.equal(g.moves[0].position.anchor, undefined);
    near(g.moves[0].position.x, 34 / 190);
  }
});


test("the first moved bubble anchors against post-drop artwork when its text lane will be reclaimed", t => {
  const g = setup(t);
  Object.assign(g.target.dataset, { dragArtX: "100", dragArtY: "110", dragArtWidth: "200", dragArtHeight: "100",
    dragDropArtX: "80", dragDropArtY: "100", dragDropArtWidth: "240", dragDropArtHeight: "150" });
  g.down(); g.target.fire("pointermove", g.pointer(200, 180)); g.target.fire("pointerup", g.pointer(200, 180));
  near(g.moves[0].position.anchor.x, 140 / 240); near(g.moves[0].position.anchor.y, 90 / 150);
  g.target.dataset.dragDropArtWidth = "0";
  g.host.fire("keydown", { key: "ArrowRight" }, g.target);
  assert.deepEqual(g.moves[1].position.anchor, { x: .32, y: .6 }, "invalid future geometry falls back to current fitted pixels");
});
