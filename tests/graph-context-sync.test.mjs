import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, reconcileScenes, setRelation, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting, renamePersona } from "../src/writing/writing-model.js";
import { syncEditState, changedSyncDirection } from "../src/writing/sync-direction.js";
import { sceneGraphSource, settleSyncContext, syncContextChanges } from "../src/writing/sync-context.js";
import { divergence, planDirectionalUpdate, previewSummary } from "../src/writing/writing-plan.js";
import { prepareSync, applySyncPlan, syncPending, syncFingerprint } from "../src/writing/writing-sync.js";
import { reviseStory } from "../src/writing/writing-revise.js";
import { createWritingService } from "../src/ai/writing-service.js";

function fresh(changeBeforeBaseline = () => {}) {
  const project = figureOneProject();
  changeBeforeBaseline(project);
  initializeSync(project);
  ensureWriting(project);
  return project;
}
const note = (id, text, personaId) => ({ id, kind: "note", text, x: 30, y: 30, color: "yellow",
  link: personaId ? { kind: "persona", id: personaId } : null });
const keep = input => ({ scenes: input.targetSceneIds.map(id => {
  const s = input.scenes.find(s => s.id === id);
  return { id, draft: s.draft, dialogue: s.dialogue };
}) });
function mockService(handler = keep) {
  const calls = [];
  const service = createWritingService({ getClient: () => ({ responses: { create: async (request, options) => {
    const input = JSON.parse(request.input);
    calls.push({ input, request, options });
    return { status: "completed", output: [], output_text: JSON.stringify(await handler(input, options)) };
  } } }) });
  return { calls, revise: (p, options) => reviseStory(p, options, service.revise) };
}
const noChange = (p, { sceneIds }) => ({ scenes: sceneIds.map(id => {
  const s = p.scenes.find(s => s.id === id);
  return { id, draft: s.draft, dialogue: s.dialogue };
}) });

test("role and full description edits trigger only affected intervals and settle one complete AI rewrite", async () => {
  const p = fresh(p => {
    const n = p.nets[1];
    n.personaIds = n.personaIds.filter(id => id !== "pc");
    n.relations = n.relations.filter(r => r.from !== "pc" && r.to !== "pc");
    delete n.nodes.pc;
  });
  const beforeDirection = syncEditState(p);
  const c = p.personas.find(p => p.id === "pc");
  c.role = "Mapmaker";
  c.description = "A careful mapmaker. ".repeat(90) + "Keeps the village map in a brass tube.";
  assert.ok(c.description.length > 600);
  assert.equal(changedSyncDirection(beforeDirection, syncEditState(p)), "graph");
  assert.equal(syncPending(p).graph, 1);
  assert.deepEqual(planDirectionalUpdate(p).sceneIds, ["village-encounter"]);
  assert.match(divergence(p).get("village-encounter").pendingItems[0].label, /guidance/);
  const source = copy(p);
  const model = mockService(input => {
    assert.equal(input.direction, "graph");
    assert.equal(input.personas.find(p => p.id === "pc").description, c.description);
    assert.equal(input.scenes[0].contextChanged, true);
    return { scenes: [{ id: "village-encounter", draft: "A steadies B by the gate, remembering C’s carefully drawn route.", dialogue: "B: Thank you. Shall we follow that road?" }] };
  });
  const plan = await prepareSync(p, { direction: "graph", revise: model.revise,
    infer: () => { throw new Error("Graph authority must not infer from old prose."); } });
  assert.deepEqual(p, source);
  const result = applySyncPlan(plan);
  assert.deepEqual(result.project.nets, p.nets);
  assert.deepEqual(result.textEdits, ["village-encounter"]);
  assert.equal(result.project.scenes[0].draft, "A steadies B by the gate, remembering C’s carefully drawn route.");
  assert.equal(result.project.scenes[0].dialogue, "B: Thank you. Shall we follow that road?");
  assert.equal(result.project.scenes[1].draft, p.scenes[1].draft);
  assert.equal(syncPending(result.project).count, 0);
  await prepareSync(result.project, { direction: "graph", revise: model.revise });
  assert.equal(model.calls.length, 1, "a second Sync does not request the same revision");
  assert.deepEqual(applySyncPlan(plan), result, "the reviewed result is stable for atomic history application");
});

test("connecting, reassigning and deleting a note each trigger its scene with the exact named provider context", async () => {
  const p = fresh(p => { p.scenes[1].board = { notes: [note("map", "Carries a folded map.")], images: [] }; });
  const previous = syncEditState(p);
  p.scenes[1].board.notes[0].link = { kind: "persona", id: "pb" };
  assert.equal(changedSyncDirection(previous, syncEditState(p)), "graph");
  assert.deepEqual(syncContextChanges(p), ["departure"]);
  const model = mockService();
  const plan = await prepareSync(p, { direction: "graph", revise: model.revise });
  const target = model.calls[0].input.scenes.find(s => s.id === "departure");
  assert.match(target.boardContext, /Note for B: Carries a folded map\./);
  assert.doesNotMatch(target.boardContext, /Note for A/);
  assert.equal(target.contextChanged, true);
  assert.deepEqual(target.cast, ["pa", "pb"]);
  assert.match(model.calls[0].request.instructions, /must not become a trait or action of another/);
  const next = applySyncPlan(plan).project;
  next.scenes[1].board.notes[0].link.id = "pa";
  assert.deepEqual(syncContextChanges(next), ["departure"]);
  const reassigned = applySyncPlan(await prepareSync(next, { direction: "graph", revise: model.revise })).project;
  assert.match(model.calls[1].input.scenes.find(s => s.id === "departure").boardContext, /Note for A/);
  reassigned.scenes[1].board.notes = [];
  assert.deepEqual(planDirectionalUpdate(reassigned).sceneIds, ["departure"]);
});

test("authored setting, visual guidance and cast edits trigger Graph without phantom changes from light planner copies", () => {
  for (const edit of [s => { s.notes = "The map is torn in half."; }, s => { s.settingDescription = "A narrow stone bridge."; },
    s => { s.background = "rooftop"; }, s => { s.cast = ["pa"]; }]) {
    const p = fresh();
    const before = syncEditState(p);
    edit(p.scenes[1]);
    assert.equal(changedSyncDirection(before, syncEditState(p)), "graph");
    assert.deepEqual(planDirectionalUpdate(p).sceneIds, ["departure"]);
    assert.equal(syncPending(p).count, 1);
  }
  const p = fresh(p => { p.scenes[1].board = { notes: [note("coat", "Keeps a blue coat.", "pb")], images: [] }; });
  const baseline = copy(p);
  assert.equal(syncPending(p).count, 0);
  assert.equal(previewSummary(p, {}, { ai: true }).inSync, true);
  assert.deepEqual(p, baseline, "planning never mutates the live context or its baseline");
});

test("layout, image bytes, cast ordering and artwork do not trigger prose revision", () => {
  const p = fresh(p => { p.scenes[1].board = { notes: [note("map", "Carries a map.", "pb")], images: [] }; });
  const before = syncEditState(p);
  p.scenes[1].board.notes[0].x = 60;
  p.scenes[1].board.notes[0].color = "blue";
  p.scenes[1].placements[0].x = 70;
  p.scenes[1].cast.reverse();
  p.scenes[1].mangaArt = { generated: "asset" };
  p.assets = { asset: { data: "data:image/png;base64,QUJD", name: "image.png" } };
  assert.equal(changedSyncDirection(before, syncEditState(p)), null);
  assert.equal(syncPending(p).count, 0);
});

test("context pending and the saved Graph direction survive validated export and reopening", () => {
  const p = fresh();
  p.scenes[1].notes = "Show the sealed letter in B’s hand.";
  p.writing.syncDirection = "graph";
  const reopened = validateProject(JSON.parse(JSON.stringify(p)), { restoreSuggestions: true });
  initializeSync(reopened);
  assert.deepEqual(syncContextChanges(reopened), ["departure"]);
  assert.equal(planDirectionalUpdate(reopened).direction, "graph");
  assert.equal(syncPending(reopened).count, 1);
  const legacy = copy(p);
  for (const s of legacy.scenes) delete s.sync.graphSource;
  initializeSync(legacy);
  assert.equal(syncPending(legacy).count, 0, "legacy projects take a current baseline once");
});

test("retiming a scene across a reviewed graph boundary revises the new interval even without net edits", async () => {
  const p = fresh(p => setRelation(p, p.nets[1], "pa", "pb", "Allies"));
  p.scenes[0].start = 3.3;
  p.scenes[0].duration = 0.5;
  assert.deepEqual(planDirectionalUpdate(p).sceneIds, ["village-encounter"]);
  const model = mockService();
  const result = applySyncPlan(await prepareSync(p, { direction: "graph", revise: model.revise }));
  assert.deepEqual(model.calls[0].input.targetSceneIds, ["village-encounter"]);
  assert.equal(model.calls[0].input.nets.find(n => n.id === "net-g2").relations.find(r => r.from === "pa" && r.to === "pb").label, "Allies");
  assert.equal(syncPending(result.project).count, 0);
});

test("rename and removal remain pending after automatic text replacement and cast reconciliation", async () => {
  const p = fresh();
  renamePersona(p, "pa", "Aiko");
  assert.deepEqual(syncContextChanges(p), ["village-encounter", "departure"]);
  const renamed = applySyncPlan(await prepareSync(p, { direction: "graph", revise: noChange })).project;
  const n = renamed.nets[1];
  n.personaIds = n.personaIds.filter(id => id !== "pb");
  n.relations = n.relations.filter(r => r.from !== "pb" && r.to !== "pb");
  delete n.nodes.pb;
  reconcileScenes(renamed);
  assert.deepEqual(planDirectionalUpdate(renamed).sceneIds, ["departure"]);
  const model = mockService();
  const result = applySyncPlan(await prepareSync(renamed, { direction: "graph", revise: model.revise }));
  assert.ok(model.calls[0].input.changes.some(c => c.type === "persona_removed" && c.personaId === "pb"));
  assert.ok(model.calls[0].input.nets.find(n => n.id === "net-g1").personaIds.includes("pb"));
  assert.ok(!model.calls[0].input.nets.find(n => n.id === "net-g2").personaIds.includes("pb"));
  assert.equal(result.project.scenes[0].draft, renamed.scenes[0].draft);
  assert.equal(syncPending(result.project).count, 0);
});

test("context-only revisions preserve atomicity on failure, cancellation and edits while awaiting a result", async () => {
  const p = fresh();
  p.scenes[1].notes = "B carries a sealed letter.";
  const source = copy(p);
  await assert.rejects(() => prepareSync(p, { direction: "graph", revise: () => { throw new Error("Unavailable"); } }), /Unavailable/);
  assert.deepEqual(p, source);
  assert.equal(syncPending(p).count, 1);
  const abort = new AbortController();
  await assert.rejects(() => prepareSync(p, { direction: "graph", signal: abort.signal, revise: (context, options) => {
    abort.abort();
    return noChange(context, options);
  } }), /cancelled/);
  assert.deepEqual(p, source);
  const plan = await prepareSync(p, { direction: "graph", revise: (context, options) => {
    p.scenes[1].notes = "B carries a torn letter.";
    return noChange(context, options);
  } });
  assert.equal(plan.fingerprint, syncFingerprint(source));
  assert.notEqual(plan.fingerprint, syncFingerprint(p), "the view rejects this stale plan before its atomic commit");
  assert.equal(p.scenes[1].draft, source.scenes[1].draft);
});

test("writing remains authoritative over conflicting context and newly inferred graph intervals settle without echoes", async () => {
  const p = fresh();
  p.scenes[1].notes = "A refuses to cooperate.";
  p.scenes[1].draft = "A and B become allies.\n\nLater, A and B become rivals.";
  const model = mockService(input => {
    assert.equal(input.direction, "writing");
    assert.deepEqual(input.changes, []);
    return keep(input);
  });
  const plan = await prepareSync(p, { direction: "writing", revise: model.revise,
    infer: async (_, [para]) => ({ newPersonas: [], relations: [{ from: "pa", to: "pb", label: para.text.includes("rivals") ? "Rivals" : "Allies" }] }) });
  const result = applySyncPlan(plan);
  assert.ok(result.project.nets.length > p.nets.length, "later relationship gets its own timed net");
  assert.equal(result.project.scenes[1].draft, p.scenes[1].draft);
  assert.equal(syncPending(result.project).count, 0);
  assert.deepEqual(syncContextChanges(result.project), []);
});

test("legacy rule plans cannot swallow scene guidance they never verbalized", async () => {
  const p = fresh();
  p.scenes[1].notes = "B carries a letter.";
  setRelation(p, p.nets[1], "pa", "pb", "Allies");
  const next = applySyncPlan(await prepareSync(p)).project;
  assert.deepEqual(syncContextChanges(next), ["departure"]);
  assert.equal(syncPending(next).count, 1);
  settleSyncContext(next);
  assert.equal(sceneGraphSource(next, next.scenes[1]), next.scenes[1].sync.graphSource);
});
