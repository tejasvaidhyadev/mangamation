import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { changedSyncDirection, syncEditState } from "../src/writing/sync-direction.js";
import { sceneExpressions, sceneGraphContext, syncContextChanges } from "../src/writing/sync-context.js";
import { divergence, planDirectionalUpdate } from "../src/writing/writing-plan.js";
import { applySyncPlan, prepareSync, syncFingerprint, syncPending } from "../src/writing/writing-sync.js";
import { reviseStory } from "../src/writing/writing-revise.js";
import { createWritingService } from "../src/ai/writing-service.js";

const departure = p => p.scenes.find(s => s.id === "departure");
function fresh(expressions) {
  const p = figureOneProject();
  if (expressions) departure(p).expressions = expressions;
  initializeSync(p);
  ensureWriting(p);
  return p;
}
const keep = request => ({ scenes: request.targetSceneIds.map(id => {
  const s = request.scenes.find(s => s.id === id);
  return { id, draft: s.draft, dialogue: s.dialogue };
}) });
function mocked(handler = keep) {
  const calls = [];
  const service = createWritingService({ getClient: () => ({ responses: { create: async (request, options) => {
    const input = JSON.parse(request.input);
    calls.push({ input, request, options });
    const response = await handler(input, options);
    return { status: "completed", output: [], output_text: JSON.stringify(response) };
  } } }) });
  return { calls, service, revise: signal => (p, options) => reviseStory(p, options, service.revise, signal) };
}

test("an expression-only edit selects Graph, rewrites its whole scene and settles across reopening", async () => {
  const p = fresh();
  p.writing.syncDirection = "writing";
  const prior = syncEditState(p);
  departure(p).expressions = { pb: "sad" };
  p.writing.syncDirection = changedSyncDirection(prior, syncEditState(p));
  assert.equal(p.writing.syncDirection, "graph");
  assert.deepEqual(syncPending(p), { graph: 1, paragraphs: 0, writing: 0, count: 1 });
  assert.deepEqual(planDirectionalUpdate(p).sceneIds, ["departure"]);
  assert.equal(divergence(p).get("departure").pending, 1);
  const restoredPending = validateProject(JSON.parse(JSON.stringify(p)), { restoreSuggestions: true });
  initializeSync(restoredPending);
  assert.deepEqual(syncContextChanges(restoredPending), ["departure"]);
  const original = copy(p);
  const model = mocked(input => {
    assert.equal(input.direction, "graph");
    assert.deepEqual(input.targetSceneIds, ["departure"]);
    const s = input.scenes.find(s => s.id === "departure");
    assert.deepEqual(s.expressions, [{ personaId: "pb", expression: "sad" }]);
    assert.equal(input.personas.find(persona => persona.id === "pb").name, "B");
    assert.equal(s.contextChanged, true);
    assert.equal(s.draft, original.scenes[1].draft, "the expression is separate guidance, never a synthetic sentence appended to the draft");
    assert.deepEqual(input.changes, [], "a sad face does not fabricate a relationship edit");
    return { scenes: [{ id: "departure", draft: "B lowers their eyes as the village disappears behind the trees. A slows to walk beside them.", dialogue: "B: I thought leaving would feel easier." }] };
  });
  const plan = await prepareSync(p, { direction: "graph", revise: model.revise(),
    infer: () => { throw new Error("Expressions must not infer new relationships."); } });
  assert.deepEqual(p, original, "the live story and its baseline remain untouched until Apply");
  assert.equal(plan.conflicts.length, 0);
  const result = applySyncPlan(plan);
  assert.deepEqual(result.project.nets, p.nets);
  assert.deepEqual(result.textEdits, ["departure"]);
  assert.match(departure(result.project).draft, /lowers their eyes/);
  assert.equal(departure(result.project).dialogue, "B: I thought leaving would feel easier.");
  assert.equal(result.project.scenes[0].draft, p.scenes[0].draft);
  assert.equal(syncPending(original).count, 1, "Undo's original snapshot still has the pending expression edit");
  const reopened = validateProject(JSON.parse(JSON.stringify(result.project)), { restoreSuggestions: true });
  initializeSync(reopened);
  assert.equal(syncPending(reopened).count, 0);
  await prepareSync(reopened, { direction: "graph", revise: model.revise() });
  assert.equal(model.calls.length, 1, "Sync does not request the same expression rewrite twice");
});

test("clearing to Auto removes explicit guidance, while Calm remains explicit neutral guidance", async () => {
  const p = fresh({ pb: "sad" });
  const prior = syncEditState(p);
  delete departure(p).expressions;
  assert.equal(changedSyncDirection(prior, syncEditState(p)), "graph");
  assert.equal(syncPending(p).count, 1);
  const model = mocked();
  const automatic = applySyncPlan(await prepareSync(p, { direction: "graph", revise: model.revise() })).project;
  assert.deepEqual(model.calls[0].input.scenes.find(s => s.id === "departure").expressions, []);
  assert.equal(departure(automatic).draft, departure(p).draft, "clearing an override does not require erasing the story");
  assert.equal(syncPending(automatic).count, 0);
  departure(automatic).expressions = { pb: "neutral" };
  assert.equal(syncPending(automatic).count, 1);
  const calm = applySyncPlan(await prepareSync(automatic, { direction: "graph", revise: model.revise() })).project;
  assert.deepEqual(model.calls[1].input.scenes.find(s => s.id === "departure").expressions, [{ personaId: "pb", expression: "neutral" }]);
  assert.equal(syncPending(calm).count, 0);
  assert.match(model.calls[1].request.instructions, /neutral|Calm/);
  assert.match(model.calls[1].request.instructions, /Auto/);
});

test("only known, available staged characters contribute expression guidance, in stable order", async () => {
  const p = fresh();
  const original = syncEditState(p);
  departure(p).expressions = { pc: "angry", ghost: "sad", pa: "invalid-face" };
  assert.deepEqual(sceneExpressions(p, departure(p)), []);
  assert.equal(changedSyncDirection(original, syncEditState(p)), null);
  assert.equal(syncPending(p).count, 0, "hidden or invalid values never trigger a prose rewrite");
  departure(p).expressions = { pb: "grin", pa: "neutral", pc: "sad" };
  assert.deepEqual(sceneExpressions(p, departure(p)), [
    { personaId: "pa", expression: "neutral" }, { personaId: "pb", expression: "grin" },
  ]);
  const beforeReorder = syncEditState(p);
  departure(p).cast.reverse();
  departure(p).expressions = { pc: "sad", pa: "neutral", pb: "grin" };
  assert.equal(changedSyncDirection(beforeReorder, syncEditState(p)), null);
  const model = mocked();
  await prepareSync(p, { direction: "graph", revise: model.revise() });
  assert.deepEqual(model.calls[0].input.scenes.find(s => s.id === "departure").expressions,
    [{ personaId: "pa", expression: "neutral" }, { personaId: "pb", expression: "grin" }]);
  const unavailable = copy(p);
  unavailable.nets[1].personaIds = unavailable.nets[1].personaIds.filter(id => id !== "pb");
  assert.deepEqual(sceneExpressions(unavailable, departure(unavailable)), [{ personaId: "pa", expression: "neutral" }],
    "a stale cast entry cannot attach an expression to a character unavailable at this scene's time");
});

test("settled expressions survive the lightweight planners without phantom divergence", () => {
  for (const expressions of [undefined, {}, { pa: "neutral", pb: "sad" }]) {
    const p = fresh(expressions);
    const source = copy(p);
    assert.equal(syncPending(p).count, 0);
    assert.deepEqual(planDirectionalUpdate(p).sceneIds, []);
    assert.ok([...divergence(p).values()].every(d => d.pending === 0));
    assert.deepEqual(p, source);
  }
  const p = fresh();
  assert.ok(!Object.hasOwn(sceneGraphContext(p, departure(p)), "expressions"), "expression-free snapshots retain their existing hash input when upgrading");
  departure(p).expressions = {};
  assert.equal(syncPending(p).count, 0);
});

test("invalid, duplicate, unknown or off-stage provider expressions reject before any model request", async () => {
  const p = fresh();
  const scene = departure(p);
  const body = { direction: "graph", personas: p.personas, nets: p.nets, scenes: [scene], targetSceneIds: [scene.id], changes: [] };
  const model = mocked();
  for (const expressions of [
    [{ personaId: "pb", expression: "invented" }],
    [{ personaId: "pb", expression: "sad" }, { personaId: "pb", expression: "angry" }],
    [{ personaId: "ghost", expression: "sad" }],
    [{ personaId: "pc", expression: "sad" }],
    [{ expression: "sad" }],
    { pb: "sad" },
  ]) await assert.rejects(() => model.service.revise({ ...body, scenes: [{ ...scene, expressions }] }));
  assert.equal(model.calls.length, 0);
  assert.equal(model.service.status().busy, false);
});

test("selected Writing authority preserves the author's emotion and dialogue despite a conflicting expression", async () => {
  const p = fresh();
  departure(p).expressions = { pb: "angry" };
  departure(p).draft = "B laughs with relief as the village falls behind them.";
  departure(p).dialogue = "B: I am happy we chose this road.";
  const original = copy(p);
  let inference = 0;
  const model = mocked(input => {
    assert.equal(input.direction, "writing");
    assert.deepEqual(input.scenes.find(s => s.id === "departure").expressions, [{ personaId: "pb", expression: "angry" }]);
    return keep(input);
  });
  const plan = await prepareSync(p, { direction: "writing", revise: model.revise(),
    infer: async () => { inference++; return { newPersonas: [], relations: [] }; } });
  assert.ok(inference > 0);
  assert.equal(plan.conflicts.length, 1, "the chosen authority resolves the conflict within the review");
  const result = applySyncPlan(plan);
  assert.equal(departure(result.project).draft, departure(p).draft);
  assert.equal(departure(result.project).dialogue, departure(p).dialogue);
  assert.deepEqual(result.project.nets, p.nets);
  assert.equal(syncPending(result.project).count, 0);
  assert.deepEqual(p, original);
  assert.match(model.calls[0].request.instructions, /author's current draft and dialogue are authoritative/);
});

test("expression revision failure and cancellation never settle or partially replace the live story", async () => {
  const p = fresh();
  departure(p).expressions = { pb: "sad" };
  const before = copy(p);
  const failed = mocked(() => { throw new Error("Revision unavailable"); });
  await assert.rejects(() => prepareSync(p, { direction: "graph", revise: failed.revise() }), /did not finish/);
  assert.deepEqual(p, before);
  assert.equal(syncPending(p).count, 1);
  const controller = new AbortController();
  const cancelled = mocked(input => { controller.abort(); return keep(input); });
  await assert.rejects(() => prepareSync(p, { direction: "graph", signal: controller.signal, revise: cancelled.revise(controller.signal) }), /cancel/i);
  assert.deepEqual(p, before);
  assert.equal(syncPending(p).count, 1);
  assert.equal(cancelled.service.status().busy, false);
});

test("changing the expression while a rewrite is pending retains the original stale-check fingerprint", async () => {
  const p = fresh();
  departure(p).expressions = { pb: "sad" };
  const before = copy(p);
  const model = mocked(input => {
    departure(p).expressions.pb = "smile";
    const output = keep(input);
    output.scenes[0].draft = "B lowers their eyes and watches the road.";
    return output;
  });
  const plan = await prepareSync(p, { direction: "graph", revise: model.revise() });
  assert.equal(plan.fingerprint, syncFingerprint(before));
  assert.notEqual(plan.fingerprint, syncFingerprint(p), "the existing review/arrow guard rejects this stale proposal");
  assert.equal(departure(p).draft, departure(before).draft);
  assert.equal(departure(p).expressions.pb, "smile");
  assert.equal(syncPending(p).count, 1);
});
