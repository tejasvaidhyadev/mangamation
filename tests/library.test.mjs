import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { createStore, get } from "idb-keyval";
import { ProjectLibrary } from "../src/library.js";
import { newProject, exampleProject } from "../src/model.js";
const library = () =>
  new ProjectLibrary(createStore("test-" + crypto.randomUUID(), "projects"));

test("Creating and switching stories keeps independent persisted records", async () => {
  const lib = library();
  const a = await lib.create(exampleProject()),
    b = await lib.create(newProject());
  assert.equal((await lib.list()).length, 2);
  assert.equal((await lib.current()).id, b.id);
  await lib.activate(a.id);
  assert.equal((await lib.current()).project.title, "Beyond the village");
  b.project.title = "Edited";
  await lib.save(b.id, b.project, b.revision);
  assert.equal((await lib.open(a.id)).project.title, "Beyond the village");
  assert.equal((await lib.open(b.id)).project.title, "Edited");
});
test("Stale writers cannot overwrite newer changes and can recover by saving a copy", async () => {
  const lib = library(),
    first = await lib.create(newProject()),
    second = await lib.open(first.id);
  first.project.title = "Tab A";
  await lib.save(first.id, first.project, first.revision);
  second.project.title = "Tab B";
  await assert.rejects(
    () => lib.save(second.id, second.project, second.revision),
    /another tab/,
  );
  assert.equal((await lib.open(first.id)).project.title, "Tab A");
  const recovered = await lib.create(second.project);
  assert.equal(recovered.project.title, "Tab B");
  assert.equal((await lib.list()).length, 2);
});
test("Archiving is reversible and stale saves cannot resurrect archived projects", async () => {
  const lib = library(),
    record = await lib.create(newProject());
  await lib.archive(record.id);
  assert.equal((await lib.list()).length, 0);
  assert.equal((await lib.list({ archived: true })).length, 1);
  assert.equal(await lib.open(record.id), null);
  await assert.rejects(
    () => lib.save(record.id, record.project, record.revision),
    /another tab/,
  );
  await lib.archive(record.id, false);
  assert.equal((await lib.open(record.id)).project.title, "Untitled story");
});
test("Invalid records do not replace the last successfully saved story", async () => {
  const lib = library(),
    r = await lib.create(exampleProject());
  r.project.scenes[0].panels[0].duration = -1;
  await assert.rejects(
    () => lib.save(r.id, r.project, r.revision),
    /invalid panel/,
  );
  assert.equal((await lib.open(r.id)).project.scenes[0].panels[0].duration, 3);
});
test("Stored snapshots do not retain references to the live editor", async () => {
  const lib = library(),
    p = exampleProject(),
    r = await lib.create(p);
  p.title = "Unsaved";
  p.scenes[0].draft = "Unsaved";
  const raw = await get(`project:${r.id}`, lib.store);
  assert.equal(raw.project.title, "Beyond the village");
  assert.notEqual(raw.project.scenes[0].draft, "Unsaved");
});


test("storage-blocked browsers can edit, copy, switch and export stories in memory", async () => {
  const lib = new ProjectLibrary(() => { throw new Error("Storage blocked"); });
  await assert.rejects(lib.current(), /Storage blocked/);
  lib.useMemory();
  assert.equal(lib.sessionOnly, true);
  const first = await lib.create(exampleProject());
  first.project.title = "Session story";
  const saved = await lib.save(first.id, first.project, first.revision);
  const second = await lib.create(newProject());
  assert.equal((await lib.list()).length, 2);
  await lib.activate(first.id);
  assert.equal((await lib.current()).project.title, "Session story");
  assert.equal(JSON.parse(JSON.stringify(saved.project)).title, "Session story");
  first.project.title = "Not saved";
  assert.equal((await lib.open(first.id)).project.title, "Session story");
  await lib.archive(second.id);
  assert.equal((await lib.list()).length, 1);
});

const picture = (data = "AAAA", name = "drawing.png") => ({ name, data: `data:image/png;base64,${data}` });
const illustratedProject = () => {
  const project = exampleProject();
  project.assets["asset-portrait"] = picture();
  project.mangaCover = "asset-portrait";
  return project;
};

// Observe actual IndexedDB operations while keeping the real transaction rules.
function observedStore(base) {
  const calls = [];
  let failNewArtwork = false;
  const store = (mode, callback) => base(mode, (objectStore) => callback(new Proxy(objectStore, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (...args) => {
        calls.push({ method: property, args });
        if (failNewArtwork && property === "put" && String(args[1]).startsWith("project:"))
          throw new Error("Simulated storage failure");
        return value.apply(target, args);
      };
    },
  })));
  return { store, calls, failWrites() { failNewArtwork = true; } };
}

test("text and name edits reuse artwork; listing reads metadata without image rows", async () => {
  const observer = observedStore(createStore("test-" + crypto.randomUUID(), "projects"));
  const lib = new ProjectLibrary(observer.store);
  let saved = await lib.create(illustratedProject());
  const raw = await get(`project:${saved.id}`, lib.store);
  assert.equal(raw.assetStorage, 1);
  assert.equal(raw.project.assets["asset-portrait"].data, undefined);
  assert.equal(await get(raw.assetKeys["asset-portrait"], lib.store), picture().data);
  observer.calls.length = 0;
  saved.project.scenes[0].draft = "A paragraph was edited.";
  saved.project.assets["asset-portrait"].name = "renamed.png";
  saved = await lib.save(saved.id, saved.project, saved.revision);
  assert.equal(observer.calls.filter((c) => c.method === "add").length, 0);
  assert.equal(observer.calls.filter((c) => c.method === "put").length, 1);
  assert.equal(saved.project.assets["asset-portrait"].data, picture().data);
  observer.calls.length = 0;
  assert.equal((await lib.list())[0].title, saved.project.title);
  const query = observer.calls.find((c) => c.method === "getAll").args[0];
  assert.equal(query.includes(`project:${saved.id}`), true);
  assert.equal(query.includes(raw.assetKeys["asset-portrait"]), false);
  const freshTab = new ProjectLibrary(lib.store);
  const reopened = await freshTab.open(saved.id);
  assert.equal(reopened.project.assets["asset-portrait"].name, "renamed.png");
  assert.equal(reopened.project.assets["asset-portrait"].data, picture().data);
  observer.calls.length = 0;
  await freshTab.save(reopened.id, reopened.project, reopened.revision);
  assert.equal(observer.calls.filter((c) => c.method === "add").length, 0, "reopening restores the saved artwork keys");
});

test("legacy projects remain untouched until a successful atomic migration", async () => {
  const { set } = await import("idb-keyval");
  const lib = library();
  const legacy = { id: "old", revision: 7, updatedAt: "2026-01-01T00:00:00.000Z", archived: false, project: illustratedProject() };
  await set("project:old", legacy, lib.store);
  const opened = await lib.open("old");
  assert.deepEqual(opened.project.assets, legacy.project.assets);
  assert.deepEqual(await get("project:old", lib.store), legacy, "opening does not rewrite legacy data");
  opened.project.title = "Migrated";
  await assert.rejects(lib.save("old", opened.project, 6), /another tab/);
  assert.deepEqual(await lib.all(), [["project:old", legacy]], "stale migration leaves no orphan artwork");
  const saved = await lib.save("old", opened.project, 7);
  assert.equal(saved.revision, 8);
  assert.equal((await get("project:old", lib.store)).assetStorage, 1);
  assert.equal((await lib.open("old")).project.assets["asset-portrait"].data, picture().data);
  assert.equal((await lib.open("old")).project.mangaCover, "asset-portrait");
});

test("replacing artwork under the same ID preserves old snapshots and Undo can restore it", async () => {
  const { copy } = await import("../src/model.js");
  const lib = library();
  let saved = await lib.create(illustratedProject());
  const before = copy(saved.project);
  const original = await get(`project:${saved.id}`, lib.store);
  saved.project.assets["asset-portrait"] = picture("BBBB");
  saved = await lib.save(saved.id, saved.project, saved.revision);
  assert.equal((await lib.open(saved.id)).project.assets["asset-portrait"].data, picture("BBBB").data);
  assert.equal(await get(original.assetKeys["asset-portrait"], lib.store), picture().data, "old image rows are immutable");
  saved = await lib.save(saved.id, before, saved.revision);
  assert.equal((await lib.open(saved.id)).project.assets["asset-portrait"].data, picture().data);
  saved.project.assets["asset-portrait"].name = "Unsaved";
  assert.equal((await lib.open(saved.id)).project.assets["asset-portrait"].name, "drawing.png");
});

test("simultaneous tabs cannot mix image bytes or leave rejected writes behind", async () => {
  const firstTab = library();
  const initial = await firstTab.create(illustratedProject());
  const secondTab = new ProjectLibrary(firstTab.store);
  const a = await firstTab.open(initial.id), b = await secondTab.open(initial.id);
  a.project.title = "Tab A";
  a.project.assets["asset-portrait"] = picture("BBBB");
  b.project.title = "Tab B";
  b.project.assets["asset-portrait"] = picture("CCCC");
  const results = await Promise.allSettled([
    firstTab.save(a.id, a.project, a.revision),
    secondTab.save(b.id, b.project, b.revision),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(results.find((r) => r.status === "rejected").reason.message, /another tab/);
  const winner = results.find((r) => r.status === "fulfilled").value;
  const reopened = await firstTab.open(initial.id);
  assert.equal(reopened.project.title, winner.project.title);
  assert.equal(reopened.project.assets["asset-portrait"].data, winner.project.assets["asset-portrait"].data);
  assert.equal((await firstTab.all()).filter(([key]) => key.startsWith("artwork:")).length, 2);
});

test("a failed metadata write rolls back all new artwork and keeps the last revision", async () => {
  const observer = observedStore(createStore("test-" + crypto.randomUUID(), "projects"));
  const lib = new ProjectLibrary(observer.store);
  const saved = await lib.create(illustratedProject());
  const originalRecords = await lib.all();
  saved.project.assets["asset-portrait"] = picture("BBBB");
  saved.project.assets["asset-background"] = picture("CCCC");
  observer.failWrites();
  await assert.rejects(lib.save(saved.id, saved.project, saved.revision), /Simulated storage failure/);
  assert.deepEqual(await lib.all(), originalRecords);
  assert.equal((await lib.open(saved.id)).project.assets["asset-portrait"].data, picture().data);
});

test("missing artwork is reported without replacing or partially opening a saved story", async () => {
  const { del } = await import("idb-keyval");
  const lib = library();
  const saved = await lib.create(illustratedProject());
  const raw = await get(`project:${saved.id}`, lib.store);
  await del(raw.assetKeys["asset-portrait"], lib.store);
  await assert.rejects(lib.open(saved.id), /artwork is missing/);
  assert.deepEqual(await get(`project:${saved.id}`, lib.store), raw);
  assert.equal((await lib.list()).length, 1);
});
