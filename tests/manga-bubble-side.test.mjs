import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject, MAX_MANGA_ART_PER_SCENE } from "../src/model.js";
import { setMangaBubbleSide } from "../src/writing/manga-bubble-side.js";
import { artPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob, saveArtworkJob, artworkIsCurrent } from "../src/writing/art-job.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { syncEditState } from "../src/writing/sync-direction.js";
import { makePNG } from "../scripts/png.mjs";

const image = value => ({ name: "panel.png", type: "image/png", data: "data:image/png;base64," + makePNG(2, 2, () => [value, 80, 90]).toString("base64") });
function fixture() {
  const project = figureOneProject(); project.scenes = [project.scenes[0]];
  const history = [], api = { project, projectId: "book", commit(fn) { history.push(copy(project)); fn(); return true; } };
  let plan = artPlan(project, { rtl: false }), item = plan[0];
  saveArtworkJob(api, "book", captureArtworkJob(project, plan, item), image(100));
  plan = artPlan(project, { rtl: false }); item = plan[0];
  return { project, scene: project.scenes[0], api, history, plan, item, address: { scene: item.sceneId, panel: item.key, speaker: item.cast[0] } };
}

test("bubble sides persist through import without changing source writing, Sync or illustration freshness", () => {
  const { project, scene, plan, item, address } = fixture();
  const before = copy(project), source = captureArtworkJob(project, plan, item).source, sync = syncPending(project), direction = syncEditState(project);
  assert.ok(setMangaBubbleSide(project, address, "right"));
  assert.equal(scene.mangaBubbleSides[item.key][address.speaker], "right");
  assert.equal(scene.draft, before.scenes[0].draft); assert.equal(scene.dialogue, before.scenes[0].dialogue);
  assert.deepEqual(syncPending(project), sync);
  assert.deepEqual(syncEditState(project), direction);
  assert.equal(captureArtworkJob(project, artPlan(project, { rtl: false }), item).source, source);
  assert.ok(artworkIsCurrent(project, artPlan(project, { rtl: false }), item));
  const reopened = validateProject(copy(project));
  assert.deepEqual(reopened.scenes[0].mangaBubbleSides, scene.mangaBubbleSides);
  assert.ok(setMangaBubbleSide(project, address, "auto"));
  assert.equal(scene.mangaBubbleSides, undefined);
  assert.deepEqual(project, before, "Automatic removes only the display preference");
});

test("malformed, oversized and unknown-character side preferences are discarded", () => {
  const { project, scene, address } = fixture();
  scene.mangaBubbleSides = { valid: { [address.speaker]: "left", missing: "right", pb: "top" }, "bad key": { [address.speaker]: "right" }, broken: [], empty: {} };
  scene.mangaLettering = { old: { x: 99999, y: -99999 } };
  const reopened = validateProject(copy(project)).scenes[0];
  assert.deepEqual(reopened.mangaBubbleSides, { valid: { [address.speaker]: "left" } });
  assert.equal(reopened.mangaLettering, undefined);
  scene.mangaBubbleSides = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE + 1 }, (_, i) => [`k${i}`, { [address.speaker]: "left" }]));
  assert.equal(validateProject(copy(project)).scenes[0].mangaBubbleSides, undefined);
  delete scene.mangaBubbleSides;
  const before = copy(project);
  assert.equal(setMangaBubbleSide(project, { ...address, speaker: "missing" }, "left"), false);
  assert.equal(setMangaBubbleSide(project, { ...address, panel: "bad key" }, "left"), false);
  assert.equal(setMangaBubbleSide(project, address, "outside"), false);
  assert.deepEqual(project, before);
});

test("replacing one picture clears only its correction and Undo retains both old picture and correction", () => {
  const { project, scene, api, history, plan, item, address } = fixture();
  setMangaBubbleSide(project, address, "right");
  scene.mangaBubbleSides.otherpanel = { [address.speaker]: "left" };
  const previousImage = scene.mangaArt[item.key], oldSides = copy(scene.mangaBubbleSides);
  saveArtworkJob(api, "book", captureArtworkJob(project, plan, item), image(180));
  assert.notEqual(scene.mangaArt[item.key], previousImage);
  assert.equal(scene.mangaBubbleSides[item.key], undefined);
  assert.deepEqual(scene.mangaBubbleSides.otherpanel, oldSides.otherpanel);
  assert.equal(history.at(-1).scenes[0].mangaArt[item.key], previousImage);
  assert.deepEqual(history.at(-1).scenes[0].mangaBubbleSides, oldSides);
});
