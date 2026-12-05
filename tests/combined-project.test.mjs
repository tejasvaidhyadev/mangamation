import test from "node:test";
import assert from "node:assert/strict";
import { exampleProject, copy, validateProject, buildPanels } from "../src/model.js";
import { initializeSync, refreshChangedPanels, refreshPanels } from "../src/sync.js";
import { initializeSyncTimeline, syncTimelineChanges } from "../src/writing/sync-timeline.js";
import { removeUnusedArtwork } from "../src/media.js";

const image = name => ({ name, data: "data:image/png;base64,AAAA" });

test("current and earlier local image assignments survive project export and import", () => {
  const p = exampleProject(), scene = p.scenes[0];
  p.assets = { "asset-local": image("old-setting.png"), "asset-board": image("station.png"), "asset-art": image("panel.png") };
  scene.settingImage = "asset-local";
  scene.settingDescription = "An open station platform";
  scene.board = { notes: [], images: [{ id: "img-station", asset: "asset-board", caption: "Station", x: 1, y: 2, referenceOnly: true }] };
  scene.backgroundImage = "img-station";
  scene.mangaArt = { page1: "asset-art", page2: null };
  scene.mangaArtSources = { page1: "art-v2-1234567890abcdef:abcdef1234567890" };
  scene.deletedPanelKeys = ["panel3"];
  const imported = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(imported.scenes[0].settingImage, "asset-local");
  assert.equal(imported.scenes[0].backgroundImage, "img-station");
  assert.equal(imported.scenes[0].board.images[0].referenceOnly, true);
  assert.deepEqual(imported.scenes[0].mangaArt, scene.mangaArt);
  assert.deepEqual(imported.scenes[0].mangaArtSources, scene.mangaArtSources);
  assert.deepEqual(imported.scenes[0].deletedPanelKeys, ["panel3"]);
  removeUnusedArtwork(imported);
  assert.deepEqual(Object.keys(imported.assets).sort(), Object.keys(p.assets).sort());
});

test("reviewed timeline and chosen direction survive import even when temporary suggestions are discarded", () => {
  const p = exampleProject();
  initializeSync(p);
  initializeSyncTimeline(p);
  p.writing.syncDirection = "writing";
  const original = copy(p.writing.syncTimeline);
  p.nets[1].time += 0.5;
  const imported = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(imported.writing.syncDirection, "writing");
  assert.deepEqual(imported.writing.syncTimeline, original);
  assert.equal(syncTimelineChanges(imported).count, 1);
  assert.equal(imported.scenes[0].sync.dialogue, p.scenes[0].dialogue);
});

test("legacy dialogue is initialized once and later edits remain detectable", () => {
  const p = exampleProject();
  initializeSync(p);
  const scene = p.scenes[0], reviewed = scene.dialogue;
  delete scene.sync.dialogue;
  initializeSync(p);
  assert.equal(scene.sync.dialogue, reviewed);
  scene.dialogue = "Aiko: Let's stay here.";
  initializeSync(p);
  assert.equal(scene.sync.dialogue, reviewed);
  validateProject(p, { restoreSuggestions: true });
});

test("long valid scene actions remain valid when a reviewed snapshot is initialized", () => {
  const p = exampleProject();
  p.scenes[0].action = "A long event outline. ".repeat(800);
  validateProject(p);
  initializeSync(p);
  assert.equal(p.scenes[0].sync.action, p.scenes[0].action);
  validateProject(p, { restoreSuggestions: true });
});

test("timeline duration determines saved panel count without dropping or repeating text", () => {
  const p = exampleProject(), scene = p.scenes[0];
  scene.draft = "Aiko arrives.\n\nRen: Welcome.\n\nThe gate closes.";
  for (const [duration, count] of [[1, 1], [2.5, 3], [10, 10], [100, 100]]) {
    scene.duration = duration;
    scene.panels = buildPanels(p, scene);
    assert.equal(scene.panels.length, count);
    const captions = scene.panels.map(panel => panel.caption).join(" ");
    const dialogue = scene.panels.map(panel => panel.dialogue).join(" ");
    assert.equal(captions.match(/Aiko arrives/g)?.length, 1);
    assert.equal(captions.match(/The gate closes/g)?.length, 1);
    assert.equal(dialogue.match(/Ren: Welcome/g)?.length, 1);
    validateProject(p, { restoreSuggestions: true });
  }
});

test("resizing a scene refreshes its stored panels and preserves other scenes", () => {
  const p = exampleProject();
  p.scenes.forEach(scene => refreshPanels(p, scene));
  const before = copy(p);
  p.scenes[0].duration = 10;
  refreshChangedPanels(before, p);
  assert.equal(p.scenes[0].panels.length, 10);
  assert.deepEqual(p.scenes.slice(1), before.scenes.slice(1));
});

test("invalid optional integration metadata is dropped without discarding valid board content", () => {
  const p = exampleProject(), scene = p.scenes[0];
  p.assets = { "asset-one": image("ref.png") };
  scene.board = { notes: [], images: [{ id: "img-one", asset: "asset-one", caption: "Aiko", x: 1, y: 2, referenceOnly: "yes" }] };
  scene.settingImage = "missing";
  scene.backgroundImage = "asset-one"; // latest schema requires the board-image ID
  scene.mangaArt = { one: "asset-one" };
  scene.mangaArtSources = { one: "not-a-signature" };
  scene.deletedPanelKeys = ["panel1", "panel1", "<bad>"];
  p.writing = { syncDirection: "both", syncTimeline: [{ id: "n", time: Infinity }] };
  const imported = validateProject(p, { restoreSuggestions: true }), clean = imported.scenes[0];
  assert.equal(clean.board.images.length, 1);
  assert.equal(clean.board.images[0].referenceOnly, undefined);
  assert.equal(clean.settingImage, undefined);
  assert.equal(clean.backgroundImage, undefined);
  assert.deepEqual(clean.deletedPanelKeys, ["panel1"]);
  assert.deepEqual(clean.mangaArtSources, {});
  assert.equal(imported.writing.syncDirection, undefined);
  assert.equal(imported.writing.syncTimeline, undefined);
});
