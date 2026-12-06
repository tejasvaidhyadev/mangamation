import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject } from "../src/model.js";
import { syncEditState, changedSyncDirection, preferredSyncDirection } from "../src/writing/sync-direction.js";

test("the latest meaningful edit selects the direction, including dialogue", () => {
  const p = figureOneProject();
  let before = syncEditState(p);
  p.scenes[0].draft += " A door opened.";
  assert.equal(changedSyncDirection(before, syncEditState(p)), "writing");
  before = syncEditState(p);
  p.nets[0].relations[0].label = "Enemies";
  assert.equal(changedSyncDirection(before, syncEditState(p)), "graph");
  before = syncEditState(p);
  p.scenes[0].dialogue += "\nA: Wait!";
  assert.equal(changedSyncDirection(before, syncEditState(p)), "writing");
  before = syncEditState(p);
  p.scenes[0].action = "A closes the gate.";
  assert.equal(changedSyncDirection(before, syncEditState(p)), "graph");
});

test("graph layout, panel deletion, artwork, review metadata and array order do not reverse direction", () => {
  const p = figureOneProject(), before = syncEditState(p);
  p.nets[0].nodes[p.personas[0].id] = [80, 30];
  p.scenes[0].deletedPanelKeys = ["beat-1"];
  p.scenes[0].mangaArt = { beat: "asset" };
  p.writing = { syncDirection: "writing", suggestions: [] };
  p.nets.reverse(); p.personas.reverse(); p.scenes.reverse();
  p.nets[0].personaIds.reverse(); p.nets[0].relations.reverse();
  assert.equal(changedSyncDirection(before, syncEditState(p)), null);
});

test("a graph rename that also updates text remains graph-driven", () => {
  const p = figureOneProject(), old = copy(p);
  p.personas[0].name = "Alex";
  p.scenes[0].draft = "Alex enters.";
  assert.equal(changedSyncDirection(syncEditState(old), syncEditState(p)), "graph");
});

test("saved or explicitly selected direction survives reload, with clear legacy defaults", () => {
  const p = figureOneProject();
  assert.equal(preferredSyncDirection(p, { graph: 0, writing: 1 }), "writing");
  assert.equal(preferredSyncDirection(p, { graph: 1, writing: 1 }), "graph");
  p.writing = { syncDirection: "writing" };
  assert.equal(preferredSyncDirection(JSON.parse(JSON.stringify(p)), { graph: 1, writing: 1 }), "writing");
});
