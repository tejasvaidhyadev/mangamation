import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, activeNet, reconcileScenes, validateProject } from "../src/model.js";
import { initializeSync, refreshChangedPanels } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { createTimeline } from "../src/writing/writing-timeline.js";
import { sceneTimingAt, applySceneTiming, scenePlayheadAfterTiming } from "../src/writing/scene-timing.js";
import { scenePanelCount } from "../src/writing/panel-count.js";
import { artPlan } from "../src/writing/manga-render.js";
import { syncPending, prepareSync, applySyncPlan } from "../src/writing/writing-sync.js";
import { syncEditState, changedSyncDirection } from "../src/writing/sync-direction.js";

function fresh() {
  const p = figureOneProject(), later = p.nets[1];
  later.personaIds = ["pa", "pc"]; delete later.nodes.pb;
  later.relations = [{ id: "later-allies", from: "pa", to: "pc", label: "Allies" }];
  reconcileScenes(p); initializeSync(p); ensureWriting(p);
  return p;
}

function harness(t, project) {
  class Node {
    constructor(tag = "", text = "") { this.tagName = tag; this.text = text; this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.style = {}; this.clientWidth = 600; this.classList = { toggle() {} }; }
    setAttribute(key, value) { this.attrs[key] = String(value); if (key.startsWith("data-")) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value); }
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
    replaceChildren(...children) { this.children = []; for (const child of children) this.appendChild(child); }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, width: 600 }; }
    closest(selector) { const name = selector.match(/^\[([^\]]+)\]$/)?.[1]; return name && Object.hasOwn(this.attrs, name) ? this : this.parentElement?.closest(selector) || null; }
    find(predicate) { if (predicate(this)) return this; for (const child of this.children) { const found = child.find?.(predicate); if (found) return found; } return null; }
    dispatch(type, target, clientX, extra = {}) { const event = { type, target, clientX, button: 0, pointerId: 1, preventDefault() {}, stopPropagation() {}, ...extra }; for (const fn of this.listeners[type] || []) fn(event); }
  }
  const originals = Object.fromEntries(["document", "ResizeObserver"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  globalThis.document = { createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag), createTextNode: text => new Node("", text) };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  let timeline;
  t.after(() => { timeline?.destroy(); for (const [key, descriptor] of Object.entries(originals)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const history = [], st = { sceneId: project.scenes[0].id, playhead: project.scenes[0].start, leftMode: "stager" };
  let selectedTiming = null, flushes = 0;
  const api = { project, snapshot() { return copy(this.project); }, record(before) {
    if (JSON.stringify(before) === JSON.stringify(this.project)) return false;
    const direction = changedSyncDirection(syncEditState(before), syncEditState(this.project));
    if (direction) this.project.writing.syncDirection = direction;
    refreshChangedPanels(before, this.project); validateProject(this.project); history.push(copy(before)); w.refresh(); return true;
  } };
  const w = { api, st, act: { rebound() {}, openStager() {}, showNet(time) { st.playhead = time; }, setPlayhead(time) { st.playhead = time; } },
    currentScene: () => api.project.scenes.find(scene => scene.id === st.sceneId), flushEdits() { flushes++; },
    selectScene(id, { keepPlayhead } = {}) { st.sceneId = id; if (!keepPlayhead) st.playhead = w.currentScene().start; w.refresh(); },
    refresh() { const scene = w.currentScene(); st.playhead = scenePlayheadAfterTiming(st.playhead, selectedTiming, scene); selectedTiming = { id: scene.id, start: scene.start }; timeline?.render(); },
  };
  timeline = createTimeline(w); w.refresh();
  const svg = timeline.el.find(node => node.tagName === "svg");
  const bar = () => svg.find(node => node.dataset.wScene === st.sceneId);
  const start = (kind = "move") => { const target = kind === "move" ? bar() : bar().find(node => node.dataset.wHandle === kind); svg.dispatch("pointerdown", target, x(w.currentScene().start)); };
  // Figure 1 starts with a five-unit horizon; movement must keep this mapping.
  const x = time => 116 + (600 - 116 - 22) * time / 5;
  return { api, st, history, svg, w, start, move: time => svg.dispatch("pointermove", svg, x(time)),
    finish: time => svg.dispatch("pointerup", svg, x(time)), cancel: type => svg.dispatch(type || "pointercancel", svg, 0),
    scene: () => w.currentScene(), flushes: () => flushes, undo() { api.project = history.pop(); w.refresh(); } };
}

test("dragging across a net boundary updates available cast and graph, leaves prose pending, and Undo restores both", t => {
  const p = fresh(), original = copy(p.scenes[0]), h = harness(t, p), nets = copy(p.nets);
  h.start(); h.move(4);
  assert.equal(h.scene().start, 4);
  assert.equal(h.st.playhead, 4);
  assert.equal(activeNet(h.api.project, h.st.playhead).id, "net-g2");
  assert.deepEqual(h.scene().cast, ["pa"]);
  assert.deepEqual(activeNet(h.api.project, h.scene().start).personaIds, ["pa", "pc"], "C is available without being put on stage automatically");
  assert.equal(activeNet(h.api.project, h.scene().start).relations[0].label, "Allies");
  assert.equal(h.scene().draft, original.draft); assert.equal(h.scene().dialogue, original.dialogue);
  assert.deepEqual(h.scene().sync, original.sync);
  assert.ok(syncPending(h.api.project).graph > 0);
  h.finish(4);
  assert.equal(h.history.length, 1); assert.equal(h.api.project.writing.syncDirection, "graph");
  assert.deepEqual(p.nets, nets, "moving a scene never moves or edits a net");
  assert.equal(scenePanelCount(h.scene()), 2);
  assert.equal(artPlan(p).filter(item => item.sceneId === original.id).length, 2);
  assert.equal(h.flushes(), 1, "pending text is flushed before the drag snapshot");
  h.undo();
  assert.equal(h.scene().start, 1); assert.equal(h.st.playhead, 1);
  assert.deepEqual(h.scene().cast, original.cast);
  assert.deepEqual(h.scene().placements, original.placements);
  assert.equal(activeNet(h.api.project, h.st.playhead).id, "net-g1");
  assert.equal(syncPending(h.api.project).count, 0);
});

test("drag preview can cross and return without losing cast or creating an Undo entry", t => {
  const p = fresh(), original = copy(p), h = harness(t, p);
  h.start(); h.move(4); assert.deepEqual(h.scene().cast, ["pa"]);
  h.move(1); assert.deepEqual(h.scene().cast, ["pa", "pb"]);
  h.finish(1);
  assert.equal(h.history.length, 0); assert.deepEqual(h.api.project, original);
});

test("long drags use their initial time scale instead of jumping when the horizon grows", t => {
  const h = harness(t, fresh());
  h.start(); h.move(8); assert.equal(h.scene().start, 8);
  h.move(9); assert.equal(h.scene().start, 9);
  h.finish(9); assert.equal(h.history.length, 1);
});

for (const event of ["pointercancel", "lostpointercapture"]) test(`${event} restores timing and selected cast without discarding unrelated edits`, t => {
  const p = fresh(), baseline = copy(p.scenes[0]), h = harness(t, p);
  h.start(); h.move(4); p.title = "An unrelated title edit";
  h.cancel(event);
  assert.equal(h.history.length, 0); assert.equal(p.title, "An unrelated title edit");
  assert.deepEqual(h.scene(), baseline); assert.equal(h.st.playhead, 1);
  assert.equal(syncPending(p).count, 0);
});

test("retiming duration changes interval context and ceil panel counts, preserving exact minimum and opposite edge", () => {
  const p = fresh(), scene = p.scenes[0], original = copy(scene);
  applySceneTiming(p, scene.id, sceneTimingAt(original, "resize-end", .1), original);
  assert.equal(scene.duration, 2.1); assert.equal(scenePanelCount(scene), 3);
  assert.ok(syncPending(p).graph > 0, "the newly included later snapshot requires Sync");
  assert.equal(activeNet(p, scene.start).id, "net-g1", "availability is anchored at the start, even when the interval spans nets");
  assert.deepEqual(scene.cast, original.cast); assert.equal(scene.draft, original.draft);
  const minimum = sceneTimingAt(original, "resize-start", 50);
  assert.equal(minimum.duration, .25); assert.equal(minimum.start + minimum.duration, original.start + original.duration);
  assert.equal(scenePanelCount(minimum), 1);
  assert.equal(sceneTimingAt(original, "move", 9999).start, 1000);
  assert.equal(sceneTimingAt(original, "resize-end", 9999).duration, 100);
  const precise = { start: 1, duration: 1.1004 };
  const resized = sceneTimingAt(precise, "resize-start", .1);
  assert.equal(resized.duration, 1.0004, "preserve authored fractional duration instead of rounding a second panel away");
  assert.equal(resized.start + resized.duration, precise.start + precise.duration);
  assert.equal(scenePanelCount(resized), 2);
});

test("a duration handle commits one retiming operation and Undo restores interval, prose and panel count", t => {
  const p = fresh(), original = copy(p.scenes[0]), h = harness(t, p);
  h.start("end"); h.move(1.1); h.finish(1.1);
  assert.equal(h.scene().duration, 2.1);
  assert.equal(h.history.length, 1);
  assert.equal(artPlan(h.api.project).filter(item => item.sceneId === original.id).length, 3);
  assert.ok(syncPending(h.api.project).graph > 0);
  assert.equal(h.scene().draft, original.draft); assert.equal(h.scene().dialogue, original.dialogue);
  h.undo();
  assert.equal(h.scene().duration, 2);
  assert.equal(artPlan(h.api.project).filter(item => item.sceneId === original.id).length, 2);
  assert.equal(syncPending(h.api.project).count, 0);
});

test("graph-authoritative Sync after a move revises the new scene context and settles only after Apply", async () => {
  const p = fresh(), scene = p.scenes[0], original = copy(scene);
  applySceneTiming(p, scene.id, { start: 4, duration: 2 }, original);
  const before = copy(p), calls = [];
  const plan = await prepareSync(p, { direction: "graph", revise: async (project, options) => {
    calls.push({ project: copy(project), options });
    return { scenes: options.sceneIds.map(id => ({ id, draft: "A greets C as an ally at the gate.", dialogue: "C: We can travel together." })) };
  } });
  assert.deepEqual(p, before, "planning never changes the author's writing");
  assert.ok(calls.some(call => call.options.sceneIds.includes(scene.id)));
  assert.equal(activeNet(calls[0].project, 4).relations[0].label, "Allies");
  const result = applySyncPlan(plan).project;
  assert.match(result.scenes.find(item => item.id === scene.id).draft, /ally/);
  assert.equal(syncPending(result).count, 0);
  assert.equal(scenePlayheadAfterTiming(4.5, { id: scene.id, start: 4 }, { id: scene.id, start: 1 }), 4.5, "Undo does not override a deliberately scrubbed playhead");
});
