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
