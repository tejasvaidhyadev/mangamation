import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "idb-keyval";
import { ProjectLibrary } from "../src/library.js";
import { figureOneProject, newProject, proposeWriting, copy } from "../src/model.js";
import { openStartupProject } from "../src/startup-project.js";

const library = () => new ProjectLibrary(createStore("startup-" + crypto.randomUUID(), "projects"));
const unexpected = () => { throw new Error("This fallback must not run"); };

function illustratedStory() {
  const project = figureOneProject();
  project.title = "Saved illustrated story";
  project.assets = {
    "asset-panel": { name: "Saved panel.png", data: "data:image/png;base64,YQ==" },
    "asset-cover": { name: "Saved cover.png", data: "data:image/png;base64,Yg==" },
  };
  project.scenes[0].mangaArt = { panel1: "asset-panel" };
  project.mangaCover = "asset-cover";
  return project;
}

test("startup returns the active saved story with its artwork without touching either fallback", async () => {
  const lib = library();
  const other = await lib.create(newProject());
  const saved = await lib.create(illustratedStory());
  const records = await lib.all();
  const opened = await openStartupProject(lib, { readLegacy: unexpected, createDefault: unexpected });
  assert.deepEqual(opened, saved);
  assert.deepEqual(await lib.all(), records, "startup does not revise, duplicate or replace saved records");
  assert.equal((await lib.open(other.id)).project.title, "Untitled story");
  assert.deepEqual(opened.project.assets, saved.project.assets);
  assert.equal(opened.project.scenes[0].mangaArt.panel1, "asset-panel");
  assert.equal(opened.project.mangaCover, "asset-cover");
});

test("legacy data takes priority over the starter and restores pending review state", async () => {
  const lib = library(), legacy = illustratedStory();
  const suggestion = proposeWriting(legacy, legacy.scenes[0]);
  assert.ok(suggestion);
  const opened = await openStartupProject(lib, {
    readLegacy: () => JSON.stringify(legacy), createDefault: unexpected,
  });
  assert.equal(opened.project.title, legacy.title);
  assert.deepEqual(opened.project.suggestions, legacy.suggestions);
  assert.deepEqual(opened.project.assets, legacy.assets);
  assert.equal((await lib.current()).id, opened.id);
  assert.equal((await lib.list()).length, 1);
});

test("fresh libraries get independent starter records and leave the supplied template intact", async () => {
  const template = illustratedStory(), original = copy(template);
  const firstLib = library(), secondLib = library();
  const first = await openStartupProject(firstLib, { createDefault: () => template });
  const second = await openStartupProject(secondLib, { readLegacy: () => null, createDefault: () => template });
  assert.notEqual(first.id, second.id);
  first.project.title = "My edited story";
  first.project.assets["asset-panel"].name = "My drawing.png";
  await firstLib.save(first.id, first.project, first.revision);
  assert.deepEqual((await secondLib.current()).project, original);
  assert.deepEqual(template, original);
  const reopened = await openStartupProject(firstLib, { createDefault: unexpected });
  assert.equal(reopened.project.title, "My edited story");
  assert.equal((await firstLib.list()).length, 1);
});

test("inaccessible optional legacy storage still permits creating the starter", async () => {
  const lib = library();
  const opened = await openStartupProject(lib, {
    readLegacy: () => { throw new Error("Legacy storage denied"); },
    createDefault: () => illustratedStory(),
  });
  assert.equal(opened.project.title, "Saved illustrated story");
  assert.equal((await lib.current()).id, opened.id);
});

test("malformed and invalid legacy projects surface without silently replacing them", async () => {
  for (const legacy of ["{broken", JSON.stringify({ version: 2, title: "Incomplete" })]) {
    const lib = library();
    await assert.rejects(openStartupProject(lib, {
      readLegacy: () => legacy, createDefault: unexpected,
    }));
    assert.equal((await lib.list()).length, 0);
    assert.equal(await lib.current(), null);
  }
});

test("library read failures propagate before optional legacy or starter work", async () => {
  const failure = new Error("Library read failed");
  await assert.rejects(openStartupProject({
    current: async () => { throw failure; }, create: unexpected,
  }, { readLegacy: unexpected, createDefault: unexpected }), error => error === failure);
});

test("starter and library creation failures propagate to the app recovery path", async () => {
  const factoryFailure = new Error("Starter could not load");
  await assert.rejects(openStartupProject({ current: async () => null, create: unexpected }, {
    createDefault: async () => { throw factoryFailure; },
  }), error => error === factoryFailure);
  const writeFailure = new Error("Library write failed");
  await assert.rejects(openStartupProject({
    current: async () => null,
    create: async () => { throw writeFailure; },
  }, { createDefault: newProject }), error => error === writeFailure);
});
