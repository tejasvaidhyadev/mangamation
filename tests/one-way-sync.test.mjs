// The arrows between the panes: one side of Sync, applied without the review.
import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, copy } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { prepareSync, applyOneWay, applySyncPlan, syncPending } from "../src/writing/writing-sync.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  return p;
}
const scene = (p, id) => p.scenes.find((s) => s.id === id);
const g2 = (p) => p.nets.find((n) => n.id === "net-g2");
const relation = (p, net, a, b) => net(p).relations.find((r) => [r.from, r.to].sort().join() === [a, b].sort().join())?.label;

test("→ writes a graph change into the draft and leaves typed text for ←", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  scene(p, "village-encounter").draft += "\n\nA meets Daichi at the well.";
  assert.deepEqual([syncPending(p).graph, syncPending(p).paragraphs], [1, 1]);
  const before = copy(p);
  const plan = await prepareSync(p);
  const { project: next, textEdits } = applyOneWay(plan, "graph");
  assert.deepEqual(p, before, "the project itself is not changed");
  assert.deepEqual(textEdits, ["departure"]);
  assert.notEqual(scene(next, "departure").draft, scene(p, "departure").draft, "a sentence is written");
  assert.equal(scene(next, "village-encounter").draft, scene(p, "village-encounter").draft, "typed text is kept as typed");
  const left = syncPending(next);
  assert.equal(left.graph, 0, "the graph change is written");
  assert.equal(left.paragraphs, 1, "the typed paragraph still waits for ←");
  assert.equal(relation(next, g2, "pa", "pb"), "Allies");
});

test("← reads typed text into the graph and leaves the author's graph edit for →", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  scene(p, "village-encounter").draft += "\n\nA meets Daichi at the well.";
  const plan = await prepareSync(p);
  const { project: next, graphEdits } = applyOneWay(plan, "text");
  assert.ok(next.personas.some((q) => q.name === "Daichi"), "the new character is in the graph");
  assert.equal(graphEdits.length, 1);
  assert.equal(scene(next, "departure").draft, scene(p, "departure").draft, "no sentence is written");
  const left = syncPending(next);
  assert.equal(left.paragraphs, 0, "the paragraph is read");
  assert.equal(left.graph, 1, "A–B Allies still waits for →");
  // and → then finishes the job
  const rest = applyOneWay(await prepareSync(next), "graph").project;
  assert.deepEqual([syncPending(rest).graph, syncPending(rest).paragraphs], [0, 0]);
});

test("both sides changed the same relationship: no one-way apply, the review decides", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  scene(p, "departure").draft += "\n\nA and B are enemies now.";
  const plan = await prepareSync(p);
  assert.ok(plan.conflicts.length >= 1);
  for (const way of ["graph", "text"]) assert.throws(() => applyOneWay(plan, way), /Choose which version to keep in Sync/);
  // the full review still resolves it
  const choices = Object.fromEntries(plan.conflicts.map((c) => [c.key, "graph"]));
  assert.equal(syncPending(applySyncPlan(plan, choices).project).count, 0);
});

test("nothing pending: one-way apply changes nothing that Sync tracks", async () => {
  const p = fresh();
  for (const way of ["graph", "text"]) {
    const next = applyOneWay(await prepareSync(p), way).project;
    assert.equal(syncPending(next).count, 0);
    assert.deepEqual(next.scenes.map((s) => s.draft), p.scenes.map((s) => s.draft));
    assert.deepEqual(next.nets, p.nets);
  }
});
