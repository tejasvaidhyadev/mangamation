import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, copy } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { prepareSync, applySyncPlan } from "../src/writing/writing-sync.js";
import { planWritingUpdate, planGraphUpdate, divergence, previewSummary, planDirectionalUpdate } from "../src/writing/writing-plan.js";
import { logEvent, summary, studyLog } from "../src/writing/study-log.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  return p;
}
const scene = (p, id) => p.scenes.find((s) => s.id === id);
const g2 = (p) => p.nets.find((n) => n.id === "net-g2");
const plans = (p) => ({ writing: planWritingUpdate(p), graph: planGraphUpdate(p) });

test("planning never changes the project, even one that was never synced", () => {
  for (const make of [figureOneProject, fresh]) {
    const p = make();
    setRelation(p, g2(p), "pa", "pb", "Allies");
    scene(p, "village-encounter").draft += "\n\nA meets Daichi at the well.";
    p.nets.push({ ...copy(g2(p)), id: "net-mid", time: 1.5 }); // a net inside a running scene (own baseline)
    const before = copy(p);
    const { writing, graph } = plans(p);
    divergence(p, { writing, graph });
    divergence(p);
    previewSummary(p, { writing, graph });
    assert.deepEqual(p, before);
  }
});

test("changing A–B to Allies gives exactly one pending change, inserted in Departure", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const { writing, graph } = plans(p);
  assert.equal(writing.length, 1);
  const [item] = writing;
  assert.equal(item.kind, "insert");
  assert.equal(item.sceneId, "departure", "the earliest scene under G2");
  assert.deepEqual(item.targets, [{ kind: "insert", sceneId: "departure", before: 0 }]);
  assert.equal(item.label, "+ A–B Strangers → Allies");
  assert.equal(graph.passages.length, 0);
  const d = divergence(p, { writing, graph });
  assert.deepEqual([d.get("departure").pending, d.get("departure").unsynced], [1, 0]);
  assert.deepEqual([d.get("village-encounter").pending, d.get("village-encounter").unsynced], [0, 0]);
  assert.deepEqual(previewSummary(p, { writing, graph }).lines, ["Graph → writing: the graph guides this update", "AI revises prose and dialogue in 1 scene: Departure"]);
});

test("a sentence typed into the draft that names a new character counts as unsynced", () => {
  const p = fresh();
  scene(p, "departure").draft += "\n\nA meets Daichi at the well.";
  const { writing, graph } = plans(p);
  assert.equal(writing.length, 0);
  assert.deepEqual(graph.passages.map((x) => [x.sceneId, x.index, x.text]), [["departure", 1, "A meets Daichi at the well."]]);
  assert.deepEqual(graph.scenes[0].paragraphs[0].sentences, [[0, 27]]);
  const d = divergence(p, { writing, graph });
  assert.equal(d.get("departure").unsynced, 1);
  assert.deepEqual(d.get("departure").unsyncedItems, [{ index: 1 }]);
  const s = previewSummary(p, { writing, graph }, { ai: false });
  assert.deepEqual(s.lines, ["Writing → graph: your writing guides this update", "AI revises prose and dialogue in 1 scene: Departure"]);
  assert.match(s.extra[0], /Connect OpenAI.*No offline/);
  assert.ok(previewSummary(p, { writing, graph }, { ai: true }).extra.some(t => /Conflicts follow this direction/.test(t)));
});

test("an existing statement is rewritten, and Sync rewrites exactly that sentence", async () => {
  const p = fresh();
  scene(p, "departure").draft = "A and B are strangers. The two leave the village.";
  const synced = applySyncPlan(await prepareSync(p)).project; // the draft states G2 as it is
  setRelation(synced, g2(synced), "pa", "pb", "Allies");
  const [item] = planWritingUpdate(synced);
  assert.equal(item.kind, "rewrite");
  assert.equal(item.label, "↻ A–B Strangers → Allies");
  assert.deepEqual(item.targets, [{ kind: "rewrite", sceneId: "departure", index: 0, sentence: "A and B are strangers." }]);
  const result = applySyncPlan(await prepareSync(synced));
  assert.deepEqual(result.textEdits, ["departure"]);
  assert.doesNotMatch(scene(result.project, "departure").draft, /strangers/);
  assert.match(scene(result.project, "departure").draft, /The two leave the village\./);
});

test("a removed relationship removes its sentence; preview and Sync agree", async () => {
  const p = fresh();
  scene(p, "departure").draft = "A and B are strangers. The two leave the village.";
  const synced = applySyncPlan(await prepareSync(p)).project;
  g2(synced).relations = g2(synced).relations.filter((r) => !(r.from === "pa" && r.to === "pb"));
  const [item] = planWritingUpdate(synced);
  assert.equal(item.kind, "remove");
  assert.equal(item.targets[0].sentence, "A and B are strangers.");
  const next = applySyncPlan(await prepareSync(synced)).project;
  assert.equal(scene(next, "departure").draft, "The two leave the village.");
});

test("Sync reads exactly the paragraphs and writes into exactly the scenes the preview shows", async () => {
  const cases = [
    (p) => setRelation(p, g2(p), "pa", "pb", "Allies"),
    (p) => { setRelation(p, g2(p), "pa", "pc", "Rivals"); setRelation(p, g2(p), "pb", "pc", "Friends"); },
    (p) => { scene(p, "village-encounter").draft += "\n\nB distrusts C."; scene(p, "departure").draft += "\n\nA meets Daichi."; },
  ];
  for (const edit of cases) {
    const p = fresh();
    edit(p);
    const { writing, graph } = plans(p);
    const plan = await prepareSync(p);
    assert.deepEqual(plan.edits.map((e) => [e.para.sceneId, e.para.index]), graph.passages.map((x) => [x.sceneId, x.index]));
    assert.deepEqual(plan.graph.map((c) => c.key), writing.map((x) => x.change.key));
    const result = applySyncPlan(plan);
    const previewed = new Set(writing.flatMap((x) => x.targets.filter((t) => t.kind !== "keep").map((t) => t.sceneId)));
    assert.deepEqual(new Set(result.textEdits), previewed);
  }
});

test("in sync: nothing pending, and the summary says so", () => {
  const p = fresh();
  const { writing, graph } = plans(p);
  assert.deepEqual([writing.length, graph.passages.length, graph.editedOnly.length], [0, 0, 0]);
  assert.equal(previewSummary(p, { writing, graph }).inSync, true);
  assert.ok([...divergence(p).values()].every((d) => !d.unsynced && !d.pending));
});

test("a deletion alone has nothing to read but is still reported", () => {
  const p = fresh();
  scene(p, "village-encounter").draft = "A arrives in the village and meets B at the old gate.";
  const { writing, graph } = plans(p);
  assert.deepEqual([writing.length, graph.passages.length], [0, 0]);
  assert.deepEqual(graph.editedOnly, ["village-encounter"]);
  const s = previewSummary(p, { writing, graph });
  assert.equal(s.inSync, false);
  assert.match(s.lines[1], /AI revises.*Village encounter/);
});

test("planning is fast enough to run on every hover", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  scene(p, "departure").draft += "\n\nA meets Daichi.";
  divergence(p); // warm up
  const runs = 50, t = performance.now();
  for (let i = 0; i < runs; i++) divergence(p);
  assert.ok((performance.now() - t) / runs < 10, "under 10 ms per plan");
});

test("the study log counts previews, badges and Sync reviews", () => {
  const before = summary();
  logEvent("preview_shown", { action: "sync", trigger: "hover" });
  logEvent("badge_clicked", { scene: "departure", badge: "pending" });
  logEvent("sync_opened", {});
  logEvent("sync_applied", {});
  const after = summary();
  for (const k of ["previews_shown", "badge_clicks", "syncs_opened", "syncs_applied"]) assert.equal(after[k], before[k] + 1, k);
  assert.equal(studyLog().events.at(-4).trigger, "hover");
});


test("hover scope matches full-scene AI targets across graph intervals and dialogue edits", async () => {
  const p = fresh();
  const later = { ...copy(scene(p, "departure")), id: "later", start: 5, title: "Road" };
  p.scenes.push(later);
  setRelation(p, g2(p), "pa", "pb", "Allies");
  scene(p, "village-encounter").dialogue += "\nA: Wait.";
  const before = copy(p), scope = planDirectionalUpdate(p, { direction: "graph" });
  const plan = await prepareSync(p, { direction: "graph", revise: async (context, options) => {
    assert.deepEqual(options.sceneIds, scope.sceneIds);
    return { scenes: options.sceneIds.map(id => { const s = context.scenes.find(x => x.id === id); return { id, draft: s.draft, dialogue: s.dialogue }; }) };
  } });
  assert.deepEqual(scope.sceneIds, ["village-encounter", "departure", "later"]);
  const summary = previewSummary(p, plans(p), { ai: true, direction: "graph" });
  assert.match(summary.lines.join(" "), /prose and dialogue in 3 scenes/);
  assert.doesNotMatch(summary.lines.join(" "), /new sentence|removed sentence|insert/);
  assert.deepEqual(p, before);
  assert.equal(applySyncPlan(plan).project.writing.syncDirection, "graph");
});
