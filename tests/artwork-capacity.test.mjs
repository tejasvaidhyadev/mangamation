import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createStore } from "idb-keyval";
import { ProjectLibrary } from "../src/library.js";
import { copy, makeScene, newProject, validateProject } from "../src/model.js";
import { addArtwork, artworkCapacity, assertArtworkCapacity, ArtworkCapacityError, removeUnusedArtwork } from "../src/media.js";
import { MAX_PROJECT_ARTWORK_FILES, MAX_PROJECT_ARTWORK_BYTES, MAX_PROJECT_FILE_BYTES } from "../src/project-limits.js";

const picture = (index, size) => {
  const header = "data:image/png;base64,";
  const identity = Buffer.from(String(index).padStart(8, "0")).toString("base64").replace(/=/g, "A");
  return { name: `image-${index}.png`, data: header + identity + (size ? "A".repeat(size - header.length - identity.length) : "") };
};

// All files have valid references, within each scene's 100-panel bound.
function referencedProject(count, size) {
  const project = newProject();
  for (let i = 0; i < count; i++) {
    if (i % 100 === 0) project.scenes.push(makeScene(project.scenes.length * 2));
    const id = `asset-picture-${i}`;
    project.assets[id] = picture(i, size);
    project.scenes.at(-1).panels.push({ id: `panel-${i}`, shot: "wide", motion: "still", duration: 1, caption: "", dialogue: "", artwork: id });
  }
  return project;
}

function keepPicture(project, id) {
  if (!project.scenes.length || project.scenes.at(-1).panels.length === 100)
    project.scenes.push(makeScene(project.scenes.length * 2));
  project.scenes.at(-1).panels.push({ id: `panel-new-${project.scenes.at(-1).panels.length}`, shot: "wide", motion: "still", duration: 1, caption: "", dialogue: "", artwork: id });
}

test("more than 120 referenced pictures survive validation, export and persisted reopen", async () => {
  const project = referencedProject(160);
  const exported = JSON.stringify(project);
  assert.ok(Buffer.byteLength(exported) < MAX_PROJECT_FILE_BYTES);
  const imported = validateProject(JSON.parse(exported));
  assert.equal(Object.keys(imported.assets).length, 160);
  assert.deepEqual(imported.assets, project.assets);
  const library = new ProjectLibrary(createStore("capacity-" + crypto.randomUUID(), "projects"));
  const saved = await library.create(imported);
  const reopened = await new ProjectLibrary(library.store).open(saved.id);
  assert.deepEqual(reopened.project.assets, project.assets);
  assert.deepEqual(reopened.project.scenes, project.scenes);
});

test("the shared file-count boundary permits exactly the limit and rejects excess atomically", () => {
  const project = referencedProject(MAX_PROJECT_ARTWORK_FILES - 1);
  const last = picture(MAX_PROJECT_ARTWORK_FILES);
  assert.equal(artworkCapacity(project).availableFiles, 1);
  assertArtworkCapacity(project);
  const id = addArtwork(project, last);
  keepPicture(project, id);
  assert.equal(Object.keys(project.assets).length, MAX_PROJECT_ARTWORK_FILES);
  assert.equal(artworkCapacity(project).availableFiles, 0);
  assert.equal(Object.keys(validateProject(project).assets).length, MAX_PROJECT_ARTWORK_FILES);
  const before = copy(project);
  assert.throws(() => assertArtworkCapacity(project), ArtworkCapacityError);
  assert.throws(() => addArtwork(project, picture(MAX_PROJECT_ARTWORK_FILES + 1)), new RegExp(`supports ${MAX_PROJECT_ARTWORK_FILES} artwork files`));
  assert.deepEqual(project, before);
  assert.equal(addArtwork(project, last), id, "identical artwork needs no extra file slot");
  assert.deepEqual(project, before);
  const invalid = copy(project);
  invalid.assets["asset-excess"] = picture("excess");
  assert.throws(() => validateProject(invalid), /too many artwork files/);
});

test("capacity preflight is read-only and preserves every kind of used image", () => {
  const project = newProject(), scene = makeScene(); project.scenes.push(scene);
  for (let i = 0; i < 7; i++) project.assets[`asset-picture-${i}`] = picture(i);
  project.mangaCover = "asset-picture-0";
  scene.board = { notes: [], images: [{ id: "pin", asset: "asset-picture-1", caption: "Portrait", x: 0, y: 0 }] };
  scene.settingImage = "asset-picture-2";
  scene.mangaArt = { panel: "asset-picture-3" };
  scene.mangaArtFits = { panel: { sourceAsset: "asset-picture-4", sourceStamp: "source", targetAspect: 1 } };
  scene.mangaThoughtImages = { panel: { person: "asset-picture-5" } };
  const before = copy(project);
  const capacity = assertArtworkCapacity(project, { additionalFiles: 2 });
  assert.equal(capacity.files, 6);
  assert.equal(capacity.bytes, Object.values(project.assets).slice(0, 6).reduce((sum, asset) => sum + asset.data.length, 0));
  assert.deepEqual(project, before, "preflight must not prune or mutate before a request succeeds");
  const newId = addArtwork(project, picture(8));
  assert.equal(project.assets["asset-picture-6"], undefined, "only the unreferenced image was reclaimed");
  for (let i = 0; i < 6; i++) assert.deepEqual(project.assets[`asset-picture-${i}`], before.assets[`asset-picture-${i}`]);
  assert.ok(project.assets[newId]);
});

test("the 120 MB byte budget remains independent of the larger file limit", () => {
  const project = referencedProject(32, MAX_PROJECT_ARTWORK_BYTES / 32);
  const capacity = artworkCapacity(project);
  assert.equal(capacity.bytes, MAX_PROJECT_ARTWORK_BYTES);
  assert.ok(capacity.availableFiles > 0);
  assert.equal(capacity.availableBytes, 0);
  assert.equal(Object.keys(validateProject(project).assets).length, 32, "exact byte boundary imports successfully");
  const before = copy(project);
  assert.throws(() => assertArtworkCapacity(project), /120 MB project limit/);
  assert.throws(() => addArtwork(project, picture(33)), /120 MB project limit/);
  assert.deepEqual(project, before);
  const invalid = copy(project);
  invalid.assets["asset-picture-0"].data += "A";
  assert.throws(() => validateProject(invalid), /120 MB project limit/);
});

test("the actual default book can retain 18 more original/fit pairs beyond the old count cap", async () => {
  const original = JSON.parse(await readFile(new URL("../docs/default-project.mangamation.json", import.meta.url), "utf8"));
  const project = validateProject(original, { restoreSuggestions: true });
  const initial = artworkCapacity(project), scene = project.scenes[0];
  const retained = copy(original); removeUnusedArtwork(retained);
  assert.equal(initial.files, Object.keys(retained.assets).length);
  const originals = {}, fitted = {};
  for (let i = 0; i < 18; i++) {
    const key = `extra${i}`;
    const sourceId = addArtwork(project, picture(`source-${i}`, 300_000 + i));
    scene.mangaArt[key] = sourceId;
    scene.mangaArtFits[key] = { sourceAsset: sourceId, sourceStamp: `source-${i}`, targetAspect: 1.25 };
    const fittedId = addArtwork(project, picture(`fit-${i}`, 400_000 + i));
    scene.mangaArt[key] = fittedId;
    originals[key] = sourceId; fitted[key] = fittedId;
  }
  assert.equal(artworkCapacity(project).files, initial.files + 36);
  assert.ok(artworkCapacity(project).files > 120);
  assert.ok(artworkCapacity(project).bytes < MAX_PROJECT_ARTWORK_BYTES);
  const exported = JSON.stringify(project);
  assert.ok(Buffer.byteLength(exported) < MAX_PROJECT_FILE_BYTES);
  const reopened = validateProject(JSON.parse(exported), { restoreSuggestions: true });
  for (const [id, asset] of Object.entries(retained.assets)) assert.deepEqual(reopened.assets[id], asset, `existing artwork ${id}`);
  for (const key of Object.keys(originals)) {
    assert.equal(reopened.scenes[0].mangaArtFits[key].sourceAsset, originals[key]);
    assert.equal(reopened.scenes[0].mangaArt[key], fitted[key]);
    assert.deepEqual(reopened.assets[originals[key]], project.assets[originals[key]]);
    assert.deepEqual(reopened.assets[fitted[key]], project.assets[fitted[key]]);
  }
  assert.equal(reopened.title, original.title);
  assert.deepEqual(reopened.personas, original.personas);
  assert.deepEqual(reopened.nets, original.nets);
  assert.deepEqual(reopened.scenes.map(s => s.draft), original.scenes.map(s => s.draft));
});
