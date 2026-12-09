import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject, MAX_MANGA_ART_PER_SCENE } from "../src/model.js";
import { addArtwork, removeUnusedArtwork } from "../src/media.js";
import { MAX_PROJECT_ARTWORK_FILES } from "../src/project-limits.js";
import { chapterBeats, artPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { syncEditState } from "../src/writing/sync-direction.js";
import { isMangaThoughtTarget, setMangaThoughtImage, uploadMangaThoughtImage } from "../src/writing/manga-thought-image.js";
import { makePNG } from "../scripts/png.mjs";

const image = value => ({ name: `thought-${value}.png`, data: "data:image/png;base64," + makePNG(2, 2, () => [value, 80, 90]).toString("base64") });
function fixture() {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft: 'A thinks, “The key opens the roof.”', dialogue: "", notes: "" });
  p.assets = { "asset-thought": image(20), "asset-other": image(40) };
  const beat = chapterBeats(p)[0];
  return { p, scene: p.scenes[0], target: { scene: beat.sceneId, panel: beat.key, speaker: "pa" } };
}
function apiFor(p, flush) {
  return { project: p, projectId: "book", history: [], commit(fn) {
    flush?.(this.project);
    const before = copy(this.project);
    try { fn(); validateProject(this.project); }
    catch { this.project = before; return false; }
    if (JSON.stringify(before) === JSON.stringify(this.project)) return false;
    this.history.push(before); return true;
  } };
}

test("a thought image round-trips without changing its full source, Sync state, panel keys or image requests", () => {
  const { p, scene, target } = fixture(), before = copy(p);
  const plan = artPlan(p, { rtl: false }), source = captureArtworkJob(p, plan, plan[0]).source;
  const pending = syncPending(p), direction = syncEditState(p);
  assert.ok(isMangaThoughtTarget(p, target));
  assert.ok(setMangaThoughtImage(p, target, "asset-thought"));
  assert.equal(scene.mangaThoughtImages[target.panel].pa, "asset-thought");
  assert.equal(scene.draft, before.scenes[0].draft); assert.equal(scene.dialogue, before.scenes[0].dialogue);
  assert.deepEqual(syncPending(p), pending); assert.deepEqual(syncEditState(p), direction);
  const afterPlan = artPlan(p, { rtl: false });
  assert.deepEqual(afterPlan, plan, "display-only thought assignment does not become a main-picture request");
  assert.equal(captureArtworkJob(p, afterPlan, afterPlan[0]).source, source);
  const imported = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(imported.scenes[0].mangaThoughtImages, scene.mangaThoughtImages);
  assert.ok(setMangaThoughtImage(p, target, "asset-thought"), "same selection is a no-op");
  assert.ok(setMangaThoughtImage(p, target, null)); assert.deepEqual(p, before);
});

test("stale panels, ordinary speech, unknown thinkers and non-raster assets cannot receive a thought image", () => {
  const { p, target } = fixture();
  p.assets["asset-unsafe"] = { name: "unsafe.svg", data: "data:image/svg+xml,<svg/>" };
  const before = copy(p);
  for (const address of [{ ...target, panel: "missing" }, { ...target, speaker: "pb" }, { ...target, scene: "missing" }, { ...target, panel: "__proto__" }])
    assert.equal(setMangaThoughtImage(p, address, "asset-thought"), false);
  for (const asset of ["missing", "asset-unsafe", undefined, {}]) assert.equal(setMangaThoughtImage(p, target, asset), false);
  assert.deepEqual(p, before);
  p.scenes[0].draft = 'A says, “The key opens the roof.”';
  const spoken = { ...target, panel: chapterBeats(p)[0].key };
  assert.equal(isMangaThoughtTarget(p, spoken), false);
  assert.equal(setMangaThoughtImage(p, spoken, "asset-thought"), false);
});

test("import removes malformed, dangling and oversized thought image maps without rejecting the story", () => {
  const { p, scene, target } = fixture();
  scene.mangaThoughtImages = { [target.panel]: { pa: "asset-thought", missing: "asset-other", pb: "absent" },
    "bad key": { pa: "asset-other" }, broken: [], empty: {}, badvalue: { pa: {} } };
  const imported = validateProject(copy(p));
  assert.deepEqual(imported.scenes[0].mangaThoughtImages, { [target.panel]: { pa: "asset-thought" } });
  scene.mangaThoughtImages = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE + 1 }, (_, i) => [`k${i}`, { pa: "asset-thought" }]));
  assert.equal(validateProject(copy(p)).scenes[0].mangaThoughtImages, undefined);
  scene.mangaThoughtImages = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE }, (_, i) => [`k${i}`, { pa: "asset-thought" }]));
  const before = copy(p); assert.equal(setMangaThoughtImage(p, target, "asset-thought"), false); assert.deepEqual(p, before);
});

test("artwork cleanup and later uploads retain images used only by a thought cloud", () => {
  const { p, target } = fixture();
  setMangaThoughtImage(p, target, "asset-thought");
  removeUnusedArtwork(p);
  assert.deepEqual(Object.keys(p.assets), ["asset-thought"]);
  const added = addArtwork(p, image(80));
  assert.ok(p.assets["asset-thought"]); assert.ok(p.assets[added]);
  setMangaThoughtImage(p, target, null); removeUnusedArtwork(p);
  assert.deepEqual(p.assets, {});
});

test("uploading a thought image and assigning it is one undoable save, including a same-image no-op", async () => {
  const { p, target } = fixture(), api = apiFor(p), before = copy(p), upload = image(100);
  assert.ok(await uploadMangaThoughtImage(api, target, {}, { read: async () => upload }));
  const id = api.project.scenes[0].mangaThoughtImages[target.panel].pa;
  assert.equal(api.project.assets[id].data, upload.data);
  assert.equal(api.history.length, 1); assert.deepEqual(api.history[0], before);
  assert.equal(api.project.scenes[0].draft, before.scenes[0].draft);
  assert.ok(await uploadMangaThoughtImage(api, target, {}, { read: async () => upload }));
  assert.equal(api.history.length, 1, "identical upload creates no extra Undo");
  api.project = api.history.pop(); assert.deepEqual(api.project, before);
});

test("late uploads cannot overwrite a new image choice, another project or changed source text", async () => {
  for (const change of [
    (api, target) => setMangaThoughtImage(api.project, target, "asset-other"),
    api => { api.projectId = "another-book"; },
    api => { api.project.scenes[0].draft = 'A thinks, “This is a different memory.”'; },
  ]) {
    const { p, target } = fixture(), api = apiFor(p);
    let finish; const reading = new Promise(resolve => { finish = resolve; });
    const uploading = uploadMangaThoughtImage(api, target, {}, { read: () => reading });
    change(api, target); const before = copy(api.project); finish(image(120));
    await assert.rejects(uploading, /thought changed/);
    assert.deepEqual(api.project, before); assert.equal(api.history.length, 0);
  }
});

test("upload rejects changes flushed during commit and surfaces capacity failures without partial writes", async () => {
  const f = fixture(), api = apiFor(f.p, p => { p.scenes[0].draft = 'A thinks, “A new clue.”'; });
  await assert.rejects(uploadMangaThoughtImage(api, f.target, {}, { read: async () => image(140) }), /thought changed/);
  assert.equal(api.project.scenes[0].mangaThoughtImages, undefined); assert.equal(api.history.length, 0);
  const g = fixture(); g.p.assets = {}; g.scene.mangaArt = {};
  for (let i = 0; i < MAX_PROJECT_ARTWORK_FILES; i++) { g.p.assets[`asset-kept${i}`] = image(i); g.scene.mangaArt[`k${i}`] = `asset-kept${i}`; }
  const full = apiFor(g.p), before = copy(g.p);
  await assert.rejects(uploadMangaThoughtImage(full, g.target, {}, { read: async () => ({ name: "new-thought.png", data: "data:image/png;base64," + "N".repeat(2000) }) }), new RegExp(`${MAX_PROJECT_ARTWORK_FILES} artwork files`));
  assert.deepEqual(full.project, before); assert.equal(full.history.length, 0);
});
