import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, activeNet, copy, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting, graphChanges, unsyncedParagraphs, renamePersona, pruneWriting } from "../src/writing/writing-model.js";
import { prepareSync, applySyncPlan, applyOneWay, syncPending, syncFingerprint } from "../src/writing/writing-sync.js";
import { initializeSyncTimeline, syncTimelineChanges } from "../src/writing/sync-timeline.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  initializeSyncTimeline(p);
  return p;
}
const departure = p => p.scenes.find(s => s.id === "departure");
const g2 = p => p.nets.find(n => n.id === "net-g2");
const ab = net => net.relations.find(r => [r.from, r.to].includes("pa") && [r.from, r.to].includes("pb"));
async function synced(p, resolutions) {
  const plan = await prepareSync(p);
  return applySyncPlan(plan, resolutions).project;
}
function settled(p) {
  assert.equal(syncPending(p).count, 0);
  assert.deepEqual(graphChanges(p), []);
  assert.deepEqual(unsyncedParagraphs(p), []);
  validateProject(p, { restoreSuggestions: true });
}

const keepScenes = (p, { sceneIds }) => ({ scenes: sceneIds.map(id => {
  const { draft, dialogue } = p.scenes.find(s => s.id === id);
  return { id, draft, dialogue };
}) });
const inferRelation = label => ({ newPersonas: [], relations: [{ from: "pa", to: "pb", label }] });

test("AI graph direction keeps the graph authoritative and revises whole scenes and dialogue", async () => {
  const p = fresh();
  departure(p).draft = "A and B are allies. The moon rises.";
  departure(p).dialogue = "B: We will always be friends.";
  setRelation(p, g2(p), "pa", "pb", "Enemies");
  const original = copy(p);
  let inferCalls = 0;
  const plan = await prepareSync(p, { direction: "graph", infer: async () => { inferCalls++; },
    revise: async (context, request) => {
      assert.equal(request.direction, "graph");
      assert.deepEqual(request.sceneIds, ["departure"]);
      assert.equal(ab(g2(context)).label, "Enemies");
      assert.ok(request.changes.some(c => c.label === "Enemies"));
      return { scenes: [{ id: "departure", draft: "B turns away from A as moonlight spills across the empty road.", dialogue: "B: Stay away from me." }] };
    } });
  assert.equal(inferCalls, 0, "contradictory text must never modify the source graph");
  assert.equal(plan.conflicts.length, 1, "both edited sides trigger a review, already resolved by the chosen source");
  assert.equal(plan.direction, "graph");
  assert.equal(plan.usedModel, true);
  assert.deepEqual(p, original, "planning never changes the live story");
  const result = applySyncPlan(plan);
  assert.deepEqual(result.project.nets, p.nets);
  assert.deepEqual(result.project.personas, p.personas);
  assert.equal(result.project.scenes[0].draft, p.scenes[0].draft);
  assert.equal(departure(result.project).dialogue, "B: Stay away from me.");
  assert.deepEqual(result.textEdits, ["departure"]);
  assert.equal(result.project.writing.syncDirection, "graph");
  settled(result.project);
  assert.deepEqual(applySyncPlan(plan), result, "the review applies the same stable combined result every time");
});

test("AI writing direction overrides a conflicting graph even when the relationship wording was unchanged", async () => {
  const p = fresh();
  departure(p).draft = "A and B are strangers. Rain falls.";
  departure(p).sync.draft = departure(p).draft;
  departure(p).draft = "A and B are strangers. Snow falls.";
  setRelation(p, g2(p), "pa", "pb", "Friends");
  const original = copy(p);
  let readSource = false;
  const plan = await prepareSync(p, { direction: "writing", infer: async (_, paras) => {
    assert.match(paras[0].text, /are strangers/);
    readSource = true;
    return inferRelation("Strangers");
  }, revise: async (context, request) => {
    assert.equal(request.direction, "writing");
    assert.equal(ab(g2(context)).label, "Strangers", "rewriting receives the already reconciled graph");
    assert.deepEqual(request.changes, [], "discarded graph edits must not steer the prose");
    return keepScenes(context, request);
  } });
  assert.equal(readSource, true);
  const result = applySyncPlan(plan);
  assert.equal(ab(g2(result.project)).label, "Strangers");
  assert.equal(departure(result.project).draft, departure(p).draft);
  assert.equal(result.graphEdits.length, 1);
  assert.equal(result.graphEdits[0].time, 3, "the conflicting graph point is replaced at its own time");
  assert.equal(result.project.writing.syncDirection, "writing");
  assert.deepEqual(p, original);
  settled(result.project);
});

test("AI writing direction keeps later relationship developments at their passage time", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Enemies");
  departure(p).draft = "A and B are allies.\n\nA and B are rivals.";
  const plan = await prepareSync(p, { direction: "writing", infer: async (_, [para]) =>
    inferRelation(para.text.includes("allies") ? "Allies" : "Rivals"), revise: async (context, request) => keepScenes(context, request) });
  const next = applySyncPlan(plan).project;
  assert.equal(ab(g2(next)).label, "Allies");
  assert.equal(ab(activeNet(next, 4.1)).label, "Rivals");
  assert.equal(plan.result.graphEdits[1].time, 3.8);
  settled(next);
});

test("AI graph direction revises every overlapping scene and leaves earlier intervals alone", async () => {
  const p = fresh();
  const later = { ...copy(departure(p)), id: "later", title: "Later", start: 5 };
  p.scenes.push(later);
  setRelation(p, g2(p), "pa", "pb", "Allies");
  let targets;
  const plan = await prepareSync(p, { direction: "graph", revise: async (context, request) => {
    targets = request.sceneIds;
    return keepScenes(context, request);
  } });
  assert.deepEqual(targets, ["departure", "later"]);
  assert.equal(applySyncPlan(plan).project.scenes[0].draft, p.scenes[0].draft);
});

test("AI graph direction includes a scene when the changed net starts midway through it", async () => {
  const p = fresh();
  const middle = { ...copy(p.nets[0]), id: "middle", time: 2, label: "Mid-scene" };
  p.nets.push(middle);
  graphChanges(p); // Establish the last reviewed state for a net without its own scene.
  setRelation(p, middle, "pa", "pb", "Allies");
  let targets;
  await prepareSync(p, { direction: "graph", revise: async (context, request) => {
    targets = request.sceneIds;
    return keepScenes(context, request);
  } });
  assert.deepEqual(targets, ["village-encounter"]);
});

test("directional Sync requires AI and never substitutes offline prose after an AI failure", async () => {
  const p = fresh();
  departure(p).draft = "A and B are rivals.";
  const original = copy(p);
  await assert.rejects(() => prepareSync(p, { direction: "graph" }), /Connect OpenAI/);
  await assert.rejects(() => prepareSync(p, { direction: "writing", revise: keepScenes }), /Connect OpenAI/);
  let revised = false;
  await assert.rejects(() => prepareSync(p, { direction: "writing", infer: async () => { throw new Error("Inference unavailable"); },
    revise: async () => { revised = true; } }), /Inference unavailable/);
  assert.equal(revised, false);
  await assert.rejects(() => prepareSync(p, { direction: "writing", infer: async () => inferRelation("Rivals"),
    revise: async () => { throw new Error("Rewrite unavailable"); } }), /Rewrite unavailable/);
  assert.deepEqual(p, original, "even inferred graph changes remain unapplied when the later rewrite fails");
});

test("directional Sync rejects incomplete, duplicate and out-of-scope scene revisions", async () => {
  const p = fresh();
  departure(p).draft += " The wind rises.";
  const original = copy(p);
  for (const scenes of [
    [],
    [{ id: "village-encounter", draft: "Overwritten", dialogue: "" }],
    [{ id: "departure", draft: "Changed", dialogue: "" }, { id: "departure", draft: "Again", dialogue: "" }],
    [{ id: "departure", draft: "Changed", dialogue: "x".repeat(20001) }],
  ]) await assert.rejects(() => prepareSync(p, { direction: "graph", revise: async () => ({ scenes }) }), /every scene|invalid scene/);
  assert.deepEqual(p, original);
});

test("directional Sync retains the request fingerprint while the author edits during rewriting", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const fingerprint = syncFingerprint(p);
  let release;
  const response = new Promise(resolve => { release = resolve; });
  const pending = prepareSync(p, { direction: "graph", revise: async () => response });
  departure(p).draft += " The author adds another thought.";
  release({ scenes: [{ id: "departure", draft: "A and B walk together beneath the trees.", dialogue: "" }] });
  const plan = await pending;
  assert.equal(plan.fingerprint, fingerprint);
  assert.notEqual(syncFingerprint(p), plan.fingerprint);
  assert.doesNotMatch(departure(plan.source).draft, /another thought/);
  assert.match(departure(p).draft, /another thought/);
});

test("dialogue-only changes are pending writing and are read by directional AI Sync", async () => {
  const p = fresh();
  departure(p).sync.dialogue = "";
  departure(p).dialogue = "A: B, we are rivals now.";
  assert.equal(syncPending(p).writing, 1);
  let readDialogue = false;
  const plan = await prepareSync(p, { direction: "writing", infer: async (_, [para]) => {
    assert.equal(para.field, "dialogue");
    assert.equal(para.text, departure(p).dialogue);
    readDialogue = true;
    return inferRelation("Rivals");
  }, revise: async (context, request) => keepScenes(context, request) });
  const next = applySyncPlan(plan).project;
  assert.equal(readDialogue, true);
  assert.equal(ab(g2(next)).label, "Rivals");
  assert.equal(departure(next).sync.dialogue, departure(p).dialogue);
  settled(next);
});

test("directional review does not require a manual timing acknowledgement", async () => {
  const p = fresh();
  departure(p).sync.draft = "Rain falls.\n\nThe sun rises.";
  departure(p).draft = "The sun rises.\n\nRain falls.";
  const plan = await prepareSync(p, { direction: "writing", infer: async () => ({ newPersonas: [], relations: [] }),
    revise: async (context, request) => keepScenes(context, request) });
  assert.equal(plan.timingReviews.length, 1);
  const next = applySyncPlan(plan).project;
  assert.equal(departure(next).draft, departure(p).draft);
  assert.deepEqual(next.nets, p.nets);
  settled(next);
});

test("moving and deleting a reviewed mid-scene graph transition triggers AI Sync", async () => {
  const p = fresh();
  const middle = { ...copy(p.nets[0]), id: "middle", time: 1.8, label: "Middle" };
  p.nets.push(middle);
  graphChanges(p);
  setRelation(p, middle, "pa", "pb", "Friends");
  const baseline = applySyncPlan(await prepareSync(p, { direction: "graph", revise: keepScenes })).project;
  settled(baseline);
  baseline.nets.find(n => n.id === "middle").time = 2.5;
  assert.equal(syncPending(baseline).graph, 1);
  assert.deepEqual(syncTimelineChanges(baseline).sceneIds, ["village-encounter"]);
  let movedTargets;
  const moved = applySyncPlan(await prepareSync(baseline, { direction: "graph", revise: (project, options) => {
    movedTargets = options.sceneIds;
    assert.deepEqual(options.changes, [], "timing-only edits do not invent relationship change types");
    assert.equal(project.nets.find(n => n.id === "middle").time, 2.5);
    return keepScenes(project, options);
  } })).project;
  assert.deepEqual(movedTargets, ["village-encounter"]);
  settled(moved);
  moved.nets = moved.nets.filter(n => n.id !== "middle");
  pruneWriting(moved);
  assert.equal(syncPending(moved).graph, 1);
  const deleted = applySyncPlan(await prepareSync(moved, { direction: "graph", revise: (project, options) => {
    assert.deepEqual(options.sceneIds, ["village-encounter"]);
    assert.ok(!project.nets.some(n => n.id === "middle"));
    return keepScenes(project, options);
  } })).project;
  settled(deleted);
  assert.ok(!deleted.writing.syncTimeline.some(n => n.id === "middle"));
});

test("timeline movement rewrites both sides of a scene boundary only when their active interval changed", async () => {
  const p = fresh();
  g2(p).time = 3.5;
  assert.deepEqual(syncTimelineChanges(p).sceneIds, ["departure"]);
  g2(p).time = 2.5;
  assert.deepEqual(syncTimelineChanges(p).sceneIds, ["village-encounter"]);
  // A last net removed from the timeline affects every following scene.
  const later = { ...copy(departure(p)), id: "later", title: "Later", start: 7 };
  p.scenes.push(later);
  p.nets = p.nets.filter(n => n.id !== "net-g2");
  pruneWriting(p);
  assert.deepEqual(syncTimelineChanges(p).sceneIds, ["departure", "later"]);
});

test("reviewed timeline survives reload and import, including deleted-net references", () => {
  const p = fresh();
  p.nets = p.nets.filter(n => n.id !== "net-g2");
  pruneWriting(p);
  for (const restoreSuggestions of [false, true]) {
    const restored = validateProject(copy(p), { restoreSuggestions });
    assert.deepEqual(restored.writing.syncTimeline, p.writing.syncTimeline);
    assert.equal(syncTimelineChanges(restored).count, 1);
    assert.deepEqual(syncTimelineChanges(restored).sceneIds, ["departure"]);
  }
  for (const syncTimeline of [[], [{ id: "bad id", time: 0 }], [{ id: "net-g1", time: -1 }],
    [{ id: "net-g1", time: 0 }, { id: "net-g1", time: 1 }],
    Array.from({ length: 101 }, (_, i) => ({ id: `net-${i}`, time: i }))]) {
    const malformed = copy(p); malformed.writing.syncTimeline = syncTimeline;
    assert.equal(validateProject(malformed, { restoreSuggestions: true }).writing.syncTimeline, undefined);
  }
});

test("legacy timeline initialization records the current state once without flagging unchanged stories", () => {
  const p = fresh();
  delete p.writing.syncTimeline;
  initializeSyncTimeline(p);
  assert.equal(syncTimelineChanges(p).count, 0);
  g2(p).time = 3.5;
  initializeSyncTimeline(p);
  assert.equal(syncTimelineChanges(p).count, 1, "subsequent initialization must not erase a pending timing edit");
});

test("a sync plan retains its original fingerprint when the author edits during inference", async () => {
  const p = fresh();
  departure(p).draft = "A and B are rivals.";
  const before = copy(p);
  const fingerprint = syncFingerprint(p);
  let release;
  const response = new Promise(resolve => { release = resolve; });
  const pending = prepareSync(p, { infer: async () => response });

  // This edit happens while inference is outstanding, not after the plan returns.
  departure(p).draft += " The author keeps writing.";
  release({ newPersonas: [], relations: [] });
  const plan = await pending;

  assert.equal(plan.fingerprint, fingerprint);
  assert.notEqual(plan.fingerprint, syncFingerprint(p), "the UI must reject this stale review");
  assert.equal(departure(plan.source).draft, departure(before).draft);
  assert.match(departure(p).draft, /The author keeps writing/);
});

test("a sync plan retains its original fingerprint when the author edits during suggestions", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const fingerprint = syncFingerprint(p);
  let release;
  const response = new Promise(resolve => { release = resolve; });
  const pending = prepareSync(p, { suggest: async () => response });

  departure(p).draft += " The rain stops.";
  release(["A and B choose to travel together."]);
  const plan = await pending;

  assert.equal(plan.fingerprint, fingerprint);
  assert.notEqual(plan.fingerprint, syncFingerprint(p), "the UI must reject this stale review");
  assert.doesNotMatch(departure(plan.source).draft, /The rain stops/);
  assert.match(departure(p).draft, /The rain stops/);
});




test("directional arrows apply their authoritative result without conflict choices", async () => {
  for (const direction of ["graph", "writing"]) {
    const p = fresh();
    setRelation(p, g2(p), "pa", "pb", "Enemies");
    departure(p).draft = "A and B are allies.";
    const original = copy(p);
    const plan = await prepareSync(p, { direction, infer: async () => inferRelation("Allies"),
      revise: async (context, options) => direction === "graph"
        ? { scenes: options.sceneIds.map(id => ({ id, draft: "A and B turn against one another.", dialogue: "A: Go away." })) }
        : keepScenes(context, options),
    });
    assert.ok(plan.conflicts.length, "the UI can open a review for simultaneous source edits");
    const result = applyOneWay(plan, direction === "writing" ? "text" : "graph");
    assert.equal(ab(g2(result.project)).label, direction === "graph" ? "Enemies" : "Allies");
    assert.equal(result.project.writing.syncDirection, direction);
    assert.deepEqual(p, original);
    assert.deepEqual(applyOneWay(plan, direction === "writing" ? "text" : "graph"), result, "review and arrow apply the same undoable copy");
    assert.throws(() => applyOneWay(plan, direction === "graph" ? "text" : "graph"), /source changed/);
  }
});

test("cancellation during inference rejects the complete directional plan before rewriting", async () => {
  const p = fresh(); departure(p).draft = "A and B are allies.";
  const original = copy(p), controller = new AbortController();
  let revisions = 0;
  await assert.rejects(prepareSync(p, { direction: "writing", signal: controller.signal,
    infer: async () => { controller.abort(); return inferRelation("Allies"); },
    revise: async (...args) => { revisions++; return keepScenes(...args); },
  }), /cancelled/);
  assert.equal(revisions, 0); assert.deepEqual(p, original);
  await assert.rejects(prepareSync(p, { direction: "graph", signal: controller.signal,
    revise: async () => { revisions++; },
  }), /cancelled/);
  assert.equal(revisions, 0);
});
