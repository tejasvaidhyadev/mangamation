import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { sceneActionChanged, syncEditState, changedSyncDirection } from "../src/writing/sync-direction.js";
import { divergence, planDirectionalUpdate } from "../src/writing/writing-plan.js";
import { prepareSync, applySyncPlan, syncPending } from "../src/writing/writing-sync.js";
import { reviseStory } from "../src/writing/writing-revise.js";
import { createWritingService, validateReviseRequest } from "../src/ai/writing-service.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p); ensureWriting(p);
  return p;
}
const departure = p => p.scenes.find(s => s.id === "departure");
const keep = (p, { sceneIds }) => ({ scenes: sceneIds.map(id => {
  const s = p.scenes.find(s => s.id === id);
  return { id, draft: s.draft, dialogue: s.dialogue };
}) });

test("action-only edits survive reopening and share the graph count, badge and preview scope", () => {
  const p = fresh();
  p.writing.syncDirection = "writing";
  const before = syncEditState(p);
  departure(p).action = "A waits at the gate instead of leaving.";
  p.writing.syncDirection = changedSyncDirection(before, syncEditState(p));
  const restored = validateProject(copy(p), { restoreSuggestions: true });
  assert.equal(sceneActionChanged(departure(restored)), true);
  assert.deepEqual(syncPending(restored), { graph: 1, paragraphs: 0, writing: 0, count: 1 });
  const scope = planDirectionalUpdate(restored);
  assert.equal(scope.direction, "graph");
  assert.deepEqual(scope.sceneIds, ["departure"]);
  assert.deepEqual(scope.graphSceneIds, ["departure"]);
  assert.deepEqual(scope.writingSceneIds, []);
  assert.equal(divergence(restored).get("departure").pending, 1);
  assert.equal(divergence(restored).get("departure").unsynced, 0);
});

test("action Sync sends the separate event outline, applies atomically and settles its durable baseline", async () => {
  const p = fresh();
  departure(p).action = "A waits at the gate instead of leaving.";
  const before = copy(p), sourceDraft = departure(p).draft;
  let requests = 0;
  const service = createWritingService({ getClient: () => ({ responses: { create: async request => {
    requests++;
    const body = JSON.parse(request.input);
    const target = body.scenes.find(s => s.id === "departure");
    assert.equal(target.action, departure(p).action);
    assert.equal(target.actionChanged, true);
    assert.equal(target.draft, sourceDraft, "the action is not appended as a synthetic prose edit");
    assert.deepEqual(body.targetSceneIds, ["departure"]);
    assert.match(request.instructions, /updated event outline/);
    return { status: "completed", output: [], output_text: JSON.stringify({ scenes: [
      { id: "departure", draft: "A stays beneath the gate, watching the empty road.", dialogue: "A: I will wait here." },
    ] }) };
  } } }) });
  const plan = await prepareSync(p, { direction: "graph", revise: (context, options) => reviseStory(context, options, service.revise) });
  assert.equal(requests, 1);
  assert.deepEqual(plan.conflicts, [], "an action-only edit is not a simultaneous prose edit");
  assert.deepEqual(p, before);
  const next = applySyncPlan(plan).project;
  assert.deepEqual(next.nets, p.nets);
  assert.equal(departure(next).sync.action, departure(p).action);
  assert.match(departure(next).draft, /stays beneath the gate/);
  assert.equal(syncPending(next).count, 0);
  assert.equal(syncPending(before).count, 1, "Undo's original snapshot remains pending");
});

test("clearing an action remains a reviewable change and a failed rewrite does not settle it", async () => {
  const p = fresh();
  departure(p).action = "";
  const before = copy(p);
  assert.equal(syncPending(p).count, 1);
  await assert.rejects(prepareSync(p, { direction: "graph", revise: async () => { throw new Error("offline"); } }), /offline/);
  assert.deepEqual(p, before);
  assert.equal(sceneActionChanged(departure(p)), true);
  const next = applySyncPlan(await prepareSync(p, { direction: "graph", revise: keep })).project;
  assert.equal(departure(next).sync.action, "");
  assert.equal(departure(next).draft, departure(p).draft);
  assert.equal(syncPending(next).count, 0);
});

test("explicit writing direction keeps authored prose when an action also changed", async () => {
  const p = fresh();
  departure(p).action = "A waits at the gate.";
  departure(p).draft = "A leaves the gate and walks home.";
  const plan = await prepareSync(p, { direction: "writing", infer: async () => ({ newPersonas: [], relations: [] }), revise: keep });
  assert.equal(plan.conflicts.length, 1);
  const next = applySyncPlan(plan).project;
  assert.equal(departure(next).draft, departure(p).draft);
  assert.equal(next.writing.syncDirection, "writing");
  assert.equal(syncPending(next).count, 0);
});

test("legacy scenes acquire an action baseline without becoming pending", () => {
  const p = fresh();
  for (const s of p.scenes) delete s.sync.action;
  initializeSync(p);
  assert.equal(departure(p).sync.action, departure(p).action);
  assert.equal(syncPending(p).count, 0);
});

test("the revision service bounds action outlines and validates their change marker", () => {
  const p = fresh(), s = departure(p);
  const body = { direction: "graph", personas: p.personas, nets: p.nets, scenes: [s], targetSceneIds: [s.id], changes: [] };
  assert.equal(validateReviseRequest(body).scenes[0].action, s.action);
  assert.equal(validateReviseRequest({ ...body, scenes: [{ ...s, action: "x".repeat(20000) }] }).scenes[0].action.length, 20000);
  assert.throws(() => validateReviseRequest({ ...body, scenes: [{ ...s, action: "x".repeat(20001) }] }));
  assert.throws(() => validateReviseRequest({ ...body, scenes: [{ ...s, actionChanged: "true" }] }), /action change marker/);
});
