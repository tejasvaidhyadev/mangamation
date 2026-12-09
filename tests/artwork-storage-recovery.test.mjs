import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { addArtwork } from "../src/media.js";
import { MAX_PROJECT_ARTWORK_BYTES, MAX_PROJECT_ARTWORK_FILES, MAX_PROJECT_FILE_BYTES } from "../src/project-limits.js";
import { artPlan, mangaBuildPlan, chapterBeats } from "../src/writing/manga-render.js";
import { artworkIsCurrent, captureArtworkJob, saveArtworkJob } from "../src/writing/art-job.js";

const image = (name, size = 100, character = "A") => ({
  name: name + ".png",
  data: "data:image/png;base64," + character.repeat(size),
});

// Keep pressure fixtures just below the configured budget without exceeding
// the separate four-megabyte limit on an individual embedded image.
const pressureSizes = remaining => {
  const total = MAX_PROJECT_ARTWORK_BYTES - remaining;
  const count = Math.ceil(total / 3_800_000);
  return Array.from({ length: count }, (_, i) =>
    Math.floor(total / count) + (i < total % count ? 1 : 0));
};
const capacityError = new RegExp(`${MAX_PROJECT_ARTWORK_BYTES / 1_000_000} MB project limit`);

function story() {
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; p.assets = {};
  Object.assign(scene, { cast: [], placements: [], draft: "Rain falls beside the empty gate.", dialogue: "", notes: "", duration: 1, panels: [] });
  return p;
}

function keepEveryReference(p) {
  const scene = p.scenes[0];
  for (const name of ["portrait", "board", "background", "setting", "legacy", "old-panel", "cover"])
    p.assets["asset-" + name] = image(name, 100, name[0].toUpperCase());
  scene.board = { notes: [], images: [
    { id: "img-portrait", asset: "asset-portrait", caption: "A", x: 0, y: 0, link: { kind: "persona", id: "pa" } },
    { id: "img-board", asset: "asset-board", caption: "Board only", x: 0, y: 0, referenceOnly: true },
    { id: "img-background", asset: "asset-background", caption: "Place", x: 0, y: 0, referenceOnly: true },
  ] };
  scene.backgroundImage = "img-background";
  scene.settingImage = "asset-setting";
  scene.panels = [{ id: "old-panel", shot: "wide", duration: 1, motion: "still", caption: "", dialogue: "", artwork: "asset-legacy" }];
  scene.mangaArt = { obsoleteButRetained: "asset-old-panel" };
  p.mangaCover = "asset-cover";
  return Object.keys(p.assets);
}

function transactionalAPI(p, { flush } = {}) {
  return { project: p, projectId: "storage-story", history: [], errors: [], commit(fn) {
    flush?.(this.project);
    const before = copy(this.project);
    try {
      fn();
      validateProject(this.project, { restoreSuggestions: true });
    } catch (error) {
      this.project = before;
      this.errors.push(error.message);
      return false;
    }
    this.history.push(before);
    return true;
  } };
}

function targetJob(p) {
  const plan = artPlan(p, { rtl: false });
  return captureArtworkJob(p, plan, plan[0]);
}

test("adding artwork reclaims only unreferenced files before the file-count check", () => {
  const p = story(), kept = keepEveryReference(p), assetMap = p.assets;
  for (let i = kept.length; i < MAX_PROJECT_ARTWORK_FILES; i++) p.assets[`asset-unused-${i}`] = image(`unused-${i}`, 100 + i);
  const before = copy(p);
  const added = addArtwork(p, image("new", 500, "Z"));
  assert.equal(p.assets, assetMap, "existing asset-map identity is preserved");
  assert.deepEqual(Object.keys(p.assets).sort(), [...kept, added].sort());
  for (const id of kept) assert.deepEqual(p.assets[id], before.assets[id], id);
  assert.deepEqual(p.scenes, before.scenes, "old generated keys, board assignments, and legacy pointers are not rewritten");
  assert.equal(p.mangaCover, before.mangaCover);
});

test("redrawing the same key near the artwork limit frees older orphan images and remains one undoable save", () => {
  const p = story(), kept = keepEveryReference(p), scene = p.scenes[0];
  const key = artPlan(p, { rtl: false })[0].key;
  p.assets["asset-current"] = image("current", 300_000, "C");
  scene.mangaArt[key] = "asset-current";
  for (const [i, size] of pressureSizes(2_000_000).entries())
    p.assets[`asset-orphan-${i}`] = image(`orphan-${i}`, size, "O");
  const result = image("redraw", 3_000_000, "R"), before = copy(p);
  assert.ok(Object.values(p.assets).reduce((n, asset) => n + asset.data.length, 0) + result.data.length > MAX_PROJECT_ARTWORK_BYTES);
  const api = transactionalAPI(p);
  saveArtworkJob(api, api.projectId, targetJob(p), result);
  const firstId = scene.mangaArt[key];
  assert.equal(p.assets[firstId].data, result.data);
  assert.ok(!Object.keys(p.assets).some(id => id.startsWith("asset-orphan-")));
  assert.ok(p.assets["asset-current"], "the target's live previous image is not discarded before replacement");
  assert.equal(api.history.length, 1);
  assert.deepEqual(api.history[0], before, "one Undo restores both the old image and the pre-cleanup asset store");
  for (const id of kept) assert.ok(p.assets[id], id);

  const again = image("redraw-again", 2_000_000, "S");
  saveArtworkJob(api, api.projectId, targetJob(p), again);
  assert.equal(p.assets["asset-current"], undefined, "the previously replaced image is reclaimed on the next add");
  assert.ok(p.assets[firstId], "the newly replaced image remains available until a subsequent add");
  assert.equal(p.assets[scene.mangaArt[key]].data, again.data);
  for (const id of kept) assert.ok(p.assets[id], id);
  const plan = artPlan(p, { rtl: false });
  assert.ok(artworkIsCurrent(p, plan, plan[0]));
  const reopened = validateProject(copy(p));
  for (const id of kept) assert.ok(reopened.assets[id], `reopened ${id}`);
  const reopenedPlan = artPlan(reopened, { rtl: false });
  assert.ok(artworkIsCurrent(reopened, reopenedPlan, reopenedPlan[0]));
  assert.equal(api.history.length, 2);
});

test("reusing identical artwork keeps its ID without an assets-only cleanup mutation", () => {
  const p = story();
  p.assets = { "asset-reuse": image("existing"), "asset-unused": image("unused", 200) };
  const before = copy(p);
  assert.equal(addArtwork(p, { ...p.assets["asset-reuse"], name: "renamed.png" }), "asset-reuse");
  assert.deepEqual(p, before);
});

test("a 43-image book crosses the old 30 MB cap and reopens with every saved image intact", () => {
  const p = story(), scene = p.scenes[0]; scene.mangaArt = {};
  for (let i = 0; i < 38; i++) {
    const asset = `asset-saved-${i}`;
    p.assets[asset] = image(`saved-${i}`, 780_000 + i * 4, "S");
    scene.mangaArt[`saved${i}`] = asset;
  }
  const saved = { ...p.assets }, source = targetJob(p).source, draft = scene.draft;
  for (let i = 0; i < 5; i++) {
    const asset = addArtwork(p, image(`remaining-${i}`, 900_000 + i * 4, "R"));
    if (i === 4) p.mangaCover = asset;
    else scene.mangaArt[`remaining${i}`] = asset;
  }
  const size = Object.values(p.assets).reduce((n, asset) => n + asset.data.length, 0);
  assert.ok(size > 30_000_000 && size < MAX_PROJECT_ARTWORK_BYTES);
  assert.equal(Object.keys(p.assets).length, 43);
  for (const [id, asset] of Object.entries(saved)) assert.deepEqual(p.assets[id], asset);
  const exported = JSON.stringify(p);
  assert.ok(Buffer.byteLength(exported) < MAX_PROJECT_FILE_BYTES, "the larger book fits the import gate");
  const reopened = validateProject(JSON.parse(exported));
  assert.deepEqual(reopened.assets, p.assets);
  assert.deepEqual(reopened.scenes[0].mangaArt, scene.mangaArt);
  assert.equal(reopened.mangaCover, p.mangaCover);
  assert.equal(reopened.scenes[0].draft, draft);
  assert.equal(targetJob(reopened).source, source, "the storage change does not change an image request");
});

test("42 fitted panels retain their originals, cover and photo references through export and reopen", () => {
  const p = story(), scene = p.scenes[0], draft = scene.draft;
  scene.mangaArt = {}; scene.mangaArtFits = {};
  scene.board = { notes: [], pos: {}, images: [] };
  for (let i = 0; i < 3; i++) {
    const asset = addArtwork(p, image(`photo-${i}`, 800_000 + i * 4, "P"));
    scene.board.images.push({ id: `photo${i}`, asset, caption: "Character reference", x: 0, y: 0, referenceOnly: true });
  }
  p.mangaCover = addArtwork(p, image("cover", 1_000_000, "C"));
  const referenceIds = scene.board.images.map(pin => pin.asset), cover = p.mangaCover;
  const sources = {}, fitted = {};
  for (let i = 0; i < 42; i++) {
    const key = `panel${i}`;
    const original = image(`original-${i}`, 900_000 + i * 4, "O");
    const sourceAsset = addArtwork(p, original);
    scene.mangaArt[key] = sourceAsset;
    scene.mangaArtFits[key] = { sourceAsset, sourceStamp: `source-${i}`, targetAspect: 1.25 };
    const extension = image(`fitted-${i}`, 1_100_000 + i * 4, "F");
    scene.mangaArt[key] = addArtwork(p, extension);
    sources[sourceAsset] = original;
    fitted[scene.mangaArt[key]] = extension;
  }
  assert.equal(Object.keys(p.assets).length, 88, "42 original + 42 fitted + cover + three photos");
  const size = Object.values(p.assets).reduce((n, asset) => n + asset.data.length, 0);
  assert.ok(size > 60_000_000 && size < MAX_PROJECT_ARTWORK_BYTES,
    "the complete fitted book crosses the previous limit but stays inside the current budget");
  validateProject(p);
  const exported = JSON.stringify(p);
  assert.ok(Buffer.byteLength(exported) < MAX_PROJECT_FILE_BYTES);
  const reopened = validateProject(JSON.parse(exported));
  assert.equal(Object.keys(reopened.assets).length, 88);
  for (const [id, asset] of Object.entries({ ...sources, ...fitted }))
    assert.deepEqual(reopened.assets[id], asset, `pixels retained for ${id}`);
  for (const id of [...referenceIds, cover]) assert.deepEqual(reopened.assets[id], p.assets[id]);
  assert.deepEqual(reopened.scenes[0].mangaArtFits, scene.mangaArtFits);
  assert.deepEqual(reopened.scenes[0].mangaArt, scene.mangaArt);
  assert.deepEqual(reopened.scenes[0].board.images, scene.board.images);
  assert.equal(reopened.mangaCover, cover);
  assert.equal(reopened.scenes[0].draft, draft);
});

test("when all remaining artwork is referenced, a capacity failure keeps the exact reason and rolls back", () => {
  const p = story(), scene = p.scenes[0];
  scene.mangaArt = {};
  for (const [i, size] of pressureSizes(2_000_000).entries()) {
    const id = `asset-live-${i}`;
    p.assets[id] = image(`live-${i}`, size, String.fromCharCode(65 + i % 26));
    scene.mangaArt[`retained${i}`] = id;
  }
  scene.board = { notes: [], pos: {}, images: Object.keys(p.assets).map((asset, i) => ({ id: `pin${i}`, asset, caption: "Pinned drawing", x: 0, y: 0, referenceOnly: true })) };
  p.assets["asset-unused"] = image("unused", 100_000, "Z");
  const before = copy(p), api = transactionalAPI(p);
  assert.throws(() => saveArtworkJob(api, api.projectId, targetJob(p), image("too-large", 2_100_000, "X")),
    capacityError);
  assert.deepEqual(api.project, before);
  assert.equal(api.history.length, 0);
  assert.match(api.errors[0], capacityError);
  // The helper itself is atomic even without the app's commit rollback.
  assert.throws(() => addArtwork(p, image("too-large", 2_100_000, "X")), capacityError);
  assert.deepEqual(p, before);
  const oversized = copy(p);
  oversized.assets["asset-too-large"] = image("too-large", 2_100_000, "X");
  assert.throws(() => validateProject(oversized), capacityError);
});

test("the shared file limit still rejects new artwork when every file is referenced", () => {
  const p = story(), scene = p.scenes[0]; scene.mangaArt = {};
  for (let i = 0; i < MAX_PROJECT_ARTWORK_FILES; i++) {
    const id = `asset-live-${i}`;
    p.assets[id] = image(`live-${i}`, 100 + i);
    scene.mangaArt[`retained${i}`] = id;
  }
  scene.board = { notes: [], pos: {}, images: Object.keys(p.assets).map((asset, i) => ({ id: `pin${i}`, asset, caption: "Pinned drawing", x: 0, y: 0, referenceOnly: true })) };
  const before = copy(p), api = transactionalAPI(p);
  assert.throws(() => saveArtworkJob(api, api.projectId, targetJob(p), image("new", 500, "Z")), new RegExp(`supports ${MAX_PROJECT_ARTWORK_FILES} artwork files`));
  assert.deepEqual(api.project, before);
  assert.equal(api.history.length, 0);
});

test("storage pressure retires obsolete versions but preserves current, hidden and multiply referenced illustrations", () => {
  const p = story(), scene = p.scenes[0]; scene.duration = 3;
  const planned = chapterBeats(p), target = planned[0], hidden = planned[1];
  scene.deletedPanelKeys = [hidden.key];
  scene.mangaArt = {};
  const kept = ["current", "hidden", "portrait", "thought", "cover", "shared"];
  for (const [i, name] of kept.entries()) p.assets[`asset-${name}`] = image(name, 300_000 + i * 4, String.fromCharCode(65 + i));
  scene.mangaArt[target.key] = "asset-current";
  scene.mangaArt[hidden.key] = "asset-hidden";
  scene.mangaArt.obsoleteshared = "asset-shared";
  scene.board = { notes: [], pos: {}, images: [
    { id: "portrait", asset: "asset-portrait", caption: "A", x: 0, y: 0, link: { kind: "persona", id: "pa" } },
    { id: "shared", asset: "asset-shared", caption: "Keep this reference", x: 0, y: 0, referenceOnly: true },
  ] };
  scene.mangaThoughtImages = { [hidden.key]: { pa: "asset-thought" } };
  p.mangaCover = "asset-cover";
  for (const [i, size] of pressureSizes(2_000_000).entries()) {
    p.assets[`asset-obsolete-${i}`] = image(`obsolete-${i}`, size, String.fromCharCode(65 + i % 26));
    scene.mangaArt[`obsolete${i}`] = `asset-obsolete-${i}`;
  }
  const before = copy(p), api = transactionalAPI(p);
  saveArtworkJob(api, api.projectId, targetJob(p), image("new", 2_000_000, "X"));
  assert.equal(api.history.length, 1); assert.deepEqual(api.history[0], before);
  for (const name of kept.filter(name => name !== "current")) assert.ok(p.assets[`asset-${name}`], name);
  assert.equal(scene.mangaArt[hidden.key], "asset-hidden", "Restore keeps its original picture");
  assert.ok(!Object.keys(scene.mangaArt).some(key => key.startsWith("obsolete")));
  assert.ok(!Object.keys(p.assets).some(key => key.startsWith("asset-obsolete-")));
  assert.equal(scene.mangaArt.obsoleteshared, undefined);
  assert.ok(p.assets["asset-shared"], "retiring an old key never deletes its board-pinned image");
  assert.ok(artworkIsCurrent(p, artPlan(p, { rtl: false }), artPlan(p, { rtl: false })[0]));
  validateProject(copy(p));
});

test("a nearly full book can replace a live image without requiring room for both versions", () => {
  const p = story(), scene = p.scenes[0], key = artPlan(p, { rtl: false })[0].key;
  scene.board = { notes: [], pos: {}, images: [] };
  const pinnedSizes = pressureSizes(3_000_000);
  for (const [i, size] of pinnedSizes.entries()) {
    const asset = `asset-pinned-${i}`; p.assets[asset] = image(`pinned-${i}`, size, String.fromCharCode(65 + i % 26));
    scene.board.images.push({ id: `pin${i}`, asset, caption: "Pinned", x: 0, y: 0, referenceOnly: true });
  }
  p.assets.old = image("old", 2_000_000, "O"); scene.mangaArt = { [key]: "old" };
  const before = copy(p), api = transactionalAPI(p), oldSource = targetJob(p).source;
  saveArtworkJob(api, api.projectId, targetJob(p), image("replacement", 2_000_000, "R"));
  assert.equal(p.assets.old, undefined);
  assert.equal(targetJob(p).source, oldSource, "capacity recovery does not rewrite effective request references");
  assert.deepEqual(api.history[0], before); assert.equal(api.history.length, 1);
  assert.equal(Object.keys(p.assets).length, pinnedSizes.length + 1);
});

test("the 400-version evictor preserves a hidden panel even when it is the oldest saved key", () => {
  const p = story(), scene = p.scenes[0]; scene.duration = 3;
  const beats = chapterBeats(p), hidden = beats[1]; scene.deletedPanelKeys = [hidden.key];
  p.assets["asset-old"] = image("old", 500, "O");
  scene.mangaArt = { [hidden.key]: "asset-old", [beats[0].key]: "asset-old",
    ...Object.fromEntries(Array.from({ length: 398 }, (_, i) => [`obsolete${i}`, "asset-old"])) };
  const api = transactionalAPI(p), plan = artPlan(p, { rtl: false }), target = plan.find(item => item.key === beats[2].key);
  saveArtworkJob(api, api.projectId, captureArtworkJob(p, plan, target), image("new", 600, "N"));
  assert.equal(Object.keys(scene.mangaArt).length, 400);
  assert.equal(scene.mangaArt[hidden.key], "asset-old");
  assert.equal(scene.mangaArt.obsolete0, undefined);
  assert.ok(scene.mangaArt[target.key]);
});

test("more than three remaining panels and the cover finish despite retired-version storage pressure", () => {
  const p = story(), scene = p.scenes[0];
  Object.assign(scene, { duration: 5, cast: ["pa"], placements: [{ id: "pa", x: 30, y: 50, scale: 1 }], draft: "A waits beside the old gate." });
  p.assets["asset-portrait"] = image("portrait", 200_000, "P");
  scene.board = { notes: [], pos: {}, images: [{ id: "portrait", asset: "asset-portrait", caption: "A", x: 0, y: 0, link: { kind: "persona", id: "pa" } }] };
  scene.mangaArt = {};
  for (const [i, size] of pressureSizes(2_000_000).entries()) {
    const asset = `asset-old-${i}`; p.assets[asset] = image(`old-${i}`, size, String.fromCharCode(65 + i % 26));
    scene.mangaArt[`obsolete${i}`] = asset;
  }
  p.assets["asset-cover"] = image("cover", 500_000, "C"); p.mangaCover = "asset-cover";
  const before = copy(p), api = transactionalAPI(p), targets = mangaBuildPlan(p, { rtl: false });
  assert.equal(targets.length, 6, "five scene images plus a separate cover");
  const sources = new Map(targets.map(item => [item.key, captureArtworkJob(p, targets, item).source]));
  for (const [i, target] of targets.entries()) {
    const plan = mangaBuildPlan(p, { rtl: false }), item = plan.find(value => value.key === target.key);
    assert.equal(captureArtworkJob(p, plan, item).source, sources.get(item.key), "assigned reference stays stable throughout the queue");
    try { saveArtworkJob(api, api.projectId, captureArtworkJob(p, plan, item), image(`generated${i}`, 800_000 + i * 4, "Z")); }
    catch (error) { assert.fail(`Queue item ${i}: ${error.message}; ${api.errors.join("; ")}`); }
  }
  assert.equal(api.history.length, 6);
  assert.deepEqual(api.history[0], before);
  const plan = mangaBuildPlan(p, { rtl: false });
  assert.ok(plan.every(item => artworkIsCurrent(p, plan, item)), "the full queue, including cover, is current");
  assert.equal(p.assets["asset-portrait"].data, before.assets["asset-portrait"].data);
  assert.ok(!Object.keys(scene.mangaArt).some(key => key.startsWith("obsolete")));
  validateProject(copy(p));
});

test("a stale edit flushed inside commit keeps its specific error and never saves pixels", () => {
  const p = story(), job = targetJob(p);
  const api = transactionalAPI(p, { flush(project) { project.scenes[0].notes = "Wide shot of a red gate."; } });
  assert.throws(() => saveArtworkJob(api, api.projectId, job, image("late")), /panel changed while its image was drawing/);
  assert.deepEqual(api.project.assets, {});
  assert.equal(api.project.scenes[0].notes, "Wide shot of a red gate.");
  assert.equal(api.history.length, 0);
});
