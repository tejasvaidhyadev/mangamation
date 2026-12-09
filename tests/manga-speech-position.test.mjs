import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject, MAX_MANGA_ART_PER_SCENE } from "../src/model.js";
import { artPlan, chapterBeats } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { captureArtworkJob, saveArtworkJob, artworkIsCurrent } from "../src/writing/art-job.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { syncEditState } from "../src/writing/sync-direction.js";
import { speechPositionKey, setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { makePNG } from "../scripts/png.mjs";

function fixture() {
  const project = figureOneProject(); project.scenes = [project.scenes[0]];
  Object.assign(project.scenes[0], { duration: 1, draft: 'A says, “The key opens the roof.” A says, “Someone moved it.”', dialogue: "", notes: "" });
  const beat = chapterBeats(project)[0];
  assert.deepEqual(mangaLetteringEntries(beat, { personas: project.personas }).map(entry => entry.kind), ["dialogue", "dialogue"]);
  return { project, scene: project.scenes[0], target: { scene: beat.sceneId, panel: beat.key, speechIndex: 0, speaker: "pa" } };
}

test("speech positions distinguish two speech bubbles by the same person and round-trip without changing writing or generation", () => {
  const { project, scene, target } = fixture();
  let plan = artPlan(project, { rtl: false });
  const history = [], api = { project, projectId: "book", commit(fn) { history.push(copy(project)); fn(); return true; } };
  saveArtworkJob(api, "book", captureArtworkJob(project, plan, plan[0]), {
    name: "scene.png", data: "data:image/png;base64," + makePNG(2, 2, () => [40, 80, 100]).toString("base64"),
  });
  plan = artPlan(project, { rtl: false });
  const before = copy(project), sources = plan.map(item => captureArtworkJob(project, plan, item).source);
  const pending = syncPending(project), direction = syncEditState(project);
  api.commit(() => {
    assert.ok(setMangaSpeechPosition(project, target, { x: .15, y: .25 }));
    assert.ok(setMangaSpeechPosition(project, { ...target, speechIndex: 1 }, { x: .8, y: .7 }));
  });
  assert.deepEqual(scene.mangaSpeechPositions[target.panel], { s0: { x: .15, y: .25 }, s1: { x: .8, y: .7 } });
  assert.equal(scene.draft, before.scenes[0].draft); assert.equal(scene.dialogue, before.scenes[0].dialogue);
  assert.deepEqual(syncPending(project), pending); assert.deepEqual(syncEditState(project), direction);
  const after = artPlan(project, { rtl: false });
  assert.deepEqual(after.map(item => item.key), plan.map(item => item.key));
  assert.deepEqual(after.map(item => captureArtworkJob(project, after, item).source), sources);
  assert.ok(artworkIsCurrent(project, after, after[0]));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))).scenes[0].mangaSpeechPositions, scene.mangaSpeechPositions);
  assert.deepEqual(history.at(-1), before, "one commit provides a complete Undo snapshot");
  assert.ok(setMangaSpeechPosition(project, target, null));
  assert.deepEqual(scene.mangaSpeechPositions[target.panel], { s1: { x: .8, y: .7 } });
  assert.ok(setMangaSpeechPosition(project, { ...target, speechIndex: 1 }, null));
  assert.deepEqual(project, before, "automatic placement removes only these display preferences");
});

test("stale and non-speech targets or malformed positions cannot mutate the story", () => {
  const { project, target } = fixture(), before = copy(project);
  for (const invalid of [null, {}, { ...target, scene: "missing" }, { ...target, panel: "missing" },
    { ...target, panel: "__proto__" }, { ...target, speaker: "pb" }, { ...target, speechIndex: 9 }])
    assert.equal(setMangaSpeechPosition(project, invalid, { x: .5, y: .5 }), false);
  for (const invalid of [undefined, [], "center", { x: NaN, y: 0 }, { x: Infinity, y: 0 }, { x: -1, y: .5 }, { x: 1.1, y: .5 }, { x: "0", y: 0 }, { x: 0 }])
    assert.equal(setMangaSpeechPosition(project, target, invalid), false);
  assert.deepEqual(project, before);
  project.scenes[0].draft = 'A thinks, “The key opens the roof.”';
  assert.equal(setMangaSpeechPosition(project, { ...target, panel: chapterBeats(project)[0].key }, { x: .5, y: .5 }), false);
  for (const input of [-1, 256, 1.5, NaN, null, {}, "01", "1e2", "s1", "__proto__"])
    assert.equal(speechPositionKey(input), null);
  assert.equal(speechPositionKey("0"), "s0"); assert.equal(speechPositionKey(255), "s255");
});

test("import strips invalid entries, extra fields and unsafe keys while retaining valid normalized positions", () => {
  const { project, scene, target } = fixture();
  scene.mangaSpeechPositions = JSON.parse(`{"${target.panel}":{"s0":{"x":0.25,"y":0.75,"extra":"ignore","__proto__":{"polluted":true}},"s01":{"x":0,"y":0},"s256":{"x":0,"y":0},"s1":{"x":-1,"y":0},"s2":{"x":"0","y":0},"__proto__":{"x":0,"y":0}},"__proto__":{"s0":{"x":0,"y":0}},"constructor":{"s0":{"x":0,"y":0}},"bad key":{"s0":{"x":0,"y":0}},"empty":{},"broken":[]}`);
  scene.mangaSpeechPositions[target.panel].s3 = { x: NaN, y: Infinity };
  scene.mangaLettering = { old: { x: 99999, y: -99999 } };
  const reopened = validateProject(copy(project)).scenes[0];
  assert.deepEqual(reopened.mangaSpeechPositions, { [target.panel]: { s0: { x: .25, y: .75 } } });
  assert.equal(Object.getPrototypeOf(reopened.mangaSpeechPositions), Object.prototype);
  assert.equal({}.polluted, undefined); assert.equal(reopened.mangaLettering, undefined);
  scene.mangaSpeechPositions = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE + 1 }, (_, i) => [`k${i}`, { s0: { x: 0, y: 0 } }]));
  assert.equal(validateProject(copy(project)).scenes[0].mangaSpeechPositions, undefined);
  scene.mangaSpeechPositions = { [target.panel]: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`s${i}`, { x: 0, y: 0 }])) };
  assert.equal(validateProject(copy(project)).scenes[0].mangaSpeechPositions, undefined);
});

test("capacity rejection keeps every existing saved placement", () => {
  const { project, scene, target } = fixture();
  scene.mangaSpeechPositions = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE }, (_, i) => [`k${i}`, { s0: { x: 0, y: 0 } }]));
  const before = copy(project);
  assert.equal(setMangaSpeechPosition(project, target, { x: .4, y: .6 }), false);
  assert.deepEqual(project, before);
});



test("speech image anchors round-trip while legacy travel coordinates remain byte-for-byte compatible", () => {
  const { project, scene, target } = fixture();
  const originalPlan = artPlan(project, { rtl: false });
  const sources = originalPlan.map(item => captureArtworkJob(project, originalPlan, item).source);
  const position = { x: .2, y: .8, anchor: { x: .35, y: 1.2 } };
  assert.ok(setMangaSpeechPosition(project, target, position));
  assert.deepEqual(scene.mangaSpeechPositions[target.panel].s0, position);
  const afterPlan = artPlan(project, { rtl: false });
  assert.deepEqual(afterPlan.map(item => captureArtworkJob(project, afterPlan, item).source), sources, "image anchors never change generation inputs");
  const before = copy(project);
  assert.deepEqual(validateProject(copy(project)).scenes[0].mangaSpeechPositions, scene.mangaSpeechPositions);
  for (const anchor of [null, [], { x: NaN, y: 0 }, { x: -5, y: 0 }, { x: 0, y: 6 }, { x: "0", y: 0 }])
    assert.equal(setMangaSpeechPosition(project, target, { x: .2, y: .8, anchor }), false);
  assert.deepEqual(project, before, "invalid anchors do not mutate a saved placement");
  scene.mangaSpeechPositions[target.panel].s0.anchor = { x: .1, y: .2, extra: "strip" };
  assert.deepEqual(validateProject(copy(project)).scenes[0].mangaSpeechPositions[target.panel].s0,
    { x: .2, y: .8, anchor: { x: .1, y: .2 } });
  scene.mangaSpeechPositions[target.panel].s0.anchor = { x: Infinity, y: 0 };
  assert.deepEqual(validateProject(copy(project)).scenes[0].mangaSpeechPositions[target.panel].s0,
    { x: .2, y: .8 }, "malformed optional anchors fall back to valid legacy coordinates");
});


test("resetting a fitted speech restores only its own automatic text lane", () => {
  const { project, scene, target } = fixture();
  assert.ok(setMangaSpeechPosition(project, target, { x: .2, y: .3 }));
  scene.mangaFitOverlays = { [target.panel]: ["s0", "s1", "t0"], other: ["s0"] };
  const plan = artPlan(project, { rtl: false }), sources = plan.map(item => captureArtworkJob(project, plan, item).source);
  assert.ok(setMangaSpeechPosition(project, target, null));
  assert.deepEqual(scene.mangaFitOverlays, { [target.panel]: ["s1", "t0"], other: ["s0"] });
  assert.equal(scene.mangaSpeechPositions, undefined);
  const after = artPlan(project, { rtl: false });
  assert.deepEqual(after.map(item => captureArtworkJob(project, after, item).source), sources);
  scene.mangaFitOverlays = { [target.panel]: ["s0"] };
  assert.ok(setMangaSpeechPosition(project, target, null), "reset also repairs a fit marker whose placement is already absent");
  assert.equal(scene.mangaFitOverlays, undefined, "empty maps are removed");
});
