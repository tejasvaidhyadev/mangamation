import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, activeNet, copy, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting, graphChanges, unsyncedParagraphs } from "../src/writing/writing-model.js";
import { prepareSync, applySyncPlan, syncPending, syncFingerprint } from "../src/writing/writing-sync.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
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

test("one sync writes a graph edit into the draft without echoing it back", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const before = copy(p);
  const next = await synced(p);
  assert.deepEqual(p, before);
  assert.match(departure(next).draft, /travel together/);
  assert.match(departure(next).draft, /The two leave the village/);
  settled(next);
  assert.deepEqual(await synced(next), next, "repeating Sync changes nothing");
});

test("one sync reads changed writing into a graph at that passage's story time", async () => {
  const p = fresh();
  departure(p).draft = "A and B are rivals.";
  const next = await synced(p);
  assert.equal(ab(g2(next)).label, "Strangers", "earlier time remains intact");
  assert.equal(ab(activeNet(next, 4)).label, "Rivals");
  assert.equal(departure(next).draft, "A and B are rivals.");
  settled(next);
});

test("independent graph and text edits are both applied in the same result", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  departure(p).draft += "\n\nB protects C.";
  const plan = await prepareSync(p);
  assert.equal(plan.conflicts.length, 0);
  const next = applySyncPlan(plan).project;
  assert.match(departure(next).draft, /travel together/);
  assert.match(departure(next).draft, /B protects C/);
  assert.ok(activeNet(next, 4.2).relations.some(r => r.from === "pb" && r.to === "pc" && r.label === "Protects"));
  settled(next);
});

test("simultaneous contradictory edits require a choice and do not partially apply", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Enemies");
  departure(p).draft = "A and B are allies. The moon rises.";
  const before = copy(p);
  const plan = await prepareSync(p);
  assert.equal(plan.conflicts.length, 1);
  assert.throws(() => applySyncPlan(plan), /Choose which version/);
  assert.deepEqual(p, before);
  const key = plan.conflicts[0].key;
  const writing = applySyncPlan(plan, { [key]: "writing" }).project;
  assert.equal(ab(g2(writing)).label, "Allies");
  assert.equal(departure(writing).draft, "A and B are allies. The moon rises.");
  settled(writing);
  const graph = applySyncPlan(plan, { [key]: "graph" }).project;
  assert.equal(ab(g2(graph)).label, "Enemies");
  assert.doesNotMatch(departure(graph).draft, /are allies/);
  assert.match(departure(graph).draft, /turn against each other/);
  assert.match(departure(graph).draft, /The moon rises/);
  settled(graph);
});

test("graph edits replace explicit relationship wording, retaining unrelated prose and dialogue", async () => {
  const p = fresh();
  const scene = departure(p);
  scene.draft = "A and B are strangers. Rain falls.\n\nB: Were we ever friends?";
  scene.sync.draft = scene.draft;
  const dialogue = scene.dialogue;
  setRelation(p, g2(p), "pa", "pb", "Rivals");
  const next = await synced(p);
  assert.doesNotMatch(departure(next).draft, /are strangers/);
  assert.equal((departure(next).draft.match(/rivals/g) || []).length, 1);
  assert.match(departure(next).draft, /Rain falls/);
  assert.match(departure(next).draft, /B: Were we ever friends\?/);
  assert.equal(departure(next).dialogue, dialogue);
});

test("edits in different scenes keep separate inference times and new characters are not duplicated", async () => {
  const p = fresh();
  p.scenes[0].draft += "\n\nB protects D.";
  departure(p).draft += "\n\nD betrays B.";
  const next = await synced(p);
  const ds = next.personas.filter(q => q.name === "D");
  assert.equal(ds.length, 1);
  const d = ds[0].id;
  assert.ok(activeNet(next, 2.8).relations.some(r => r.from === "pb" && r.to === d && r.label === "Protects"));
  assert.ok(activeNet(next, 4.2).relations.some(r => r.from === d && r.to === "pb" && r.label === "Betrays"));
  settled(next);
});

test("a direction-only relationship change is preserved", async () => {
  const p = fresh();
  departure(p).draft = "C mentors A.";
  const next = await synced(p);
  const r = activeNet(next, 4).relations.find(r => r.label === "Mentor");
  assert.equal(r.from, "pc");
  assert.equal(r.to, "pa");
  settled(next);
});

test("removing a relationship in the graph removes its explicit text without recreating the edge", async () => {
  const p = fresh();
  departure(p).draft = "A and B are strangers. Rain falls.";
  departure(p).sync.draft = departure(p).draft;
  g2(p).relations = g2(p).relations.filter(r => r.id !== "ab2");
  const next = await synced(p);
  assert.equal(ab(g2(next)), undefined);
  assert.equal(departure(next).draft, "Rain falls.");
  settled(next);
});

test("draft deletion is acknowledged without deleting a graph relationship", async () => {
  const p = fresh();
  departure(p).draft = "";
  assert.equal(syncPending(p).writing, 1);
  const next = await synced(p);
  assert.equal(departure(next).draft, "");
  assert.ok(ab(g2(next)));
  settled(next);
});

test("a rephrased paragraph does not reverse a graph edit when its relationship is unchanged", async () => {
  const p = fresh();
  departure(p).draft = "A and B are strangers. Rain falls.";
  departure(p).sync.draft = departure(p).draft;
  departure(p).draft = "A and B are strangers. Snow falls.";
  setRelation(p, g2(p), "pa", "pb", "Friends");
  const plan = await prepareSync(p);
  assert.equal(plan.conflicts.length, 0);
  const next = applySyncPlan(plan).project;
  assert.equal(ab(g2(next)).label, "Friends");
  assert.doesNotMatch(departure(next).draft, /strangers/);
  assert.match(departure(next).draft, /Snow falls/);
  settled(next);
});

test("model failures retain a usable offline plan and async planning never mutates live edits", async () => {
  const p = fresh();
  departure(p).draft = "A and B are rivals.";
  const original = copy(p);
  const fingerprint = syncFingerprint(p);
  const plan = await prepareSync(p, { infer: async () => { throw new Error("offline"); } });
  assert.ok(plan.warnings.length);
  assert.deepEqual(p, original);
  assert.equal(plan.fingerprint, fingerprint);
  departure(p).draft += " The author keeps writing.";
  assert.notEqual(syncFingerprint(p), plan.fingerprint);
  assert.equal(plan.source.scenes.find(s => s.id === "departure").draft, original.scenes.find(s => s.id === "departure").draft);
  assert.equal(ab(activeNet(applySyncPlan(plan).project, 4)).label, "Rivals");
});

test("older scene baselines without explicit persona IDs still sync added personas", async () => {
  const p = fresh();
  for (const s of p.scenes) delete s.sync.personaIds;
  const next = await synced(p);
  settled(next);
});

test("contradictory statements in one passage cannot silently choose the first relationship", async () => {
  const p = fresh();
  departure(p).draft = "A and B are rivals. A and B are allies.";
  const before = copy(p);
  await assert.rejects(() => prepareSync(p), /different relationships/);
  assert.deepEqual(p, before);
});

test("a directed graph edit replaces writing and cannot leave the former direction behind", async () => {
  const p = fresh();
  departure(p).draft = "A mentors C.\n\nC: Keep going.";
  departure(p).sync.draft = departure(p).draft;
  const relation = g2(p).relations.find(r => r.id === "ac2");
  [relation.from, relation.to] = [relation.to, relation.from];
  const next = await synced(p);
  assert.match(departure(next).draft, /C has been guiding A/);
  assert.doesNotMatch(departure(next).draft, /A mentors C/);
  assert.match(departure(next).draft, /C: Keep going/);
  settled(next);
});

test("later sync replaces previously approved model wording, including after save/import", async () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const first = await prepareSync(p, { suggest: async () => ["They choose to face tomorrow side by side."] });
  const next = validateProject(copy(applySyncPlan(first).project), { restoreSuggestions: true });
  assert.equal(next.writing.linkedText.length, 1);
  setRelation(next, g2(next), "pa", "pb", "Rivals");
  const final = await synced(next);
  assert.doesNotMatch(departure(final).draft, /side by side/);
  assert.match(departure(final).draft, /rivals/);
  assert.equal(final.writing.linkedText.length, 1);
  settled(final);
});

test("fixing punctuation or spacing does not mark a paragraph as not yet in the graph", async () => {
  const p = fresh();
  const village = p.scenes.find(s => s.id === "village-encounter");
  village.draft = "A arrives in the village, and meets B at the old gate!\n\nA  helps B back to their feet.";
  assert.deepEqual(unsyncedParagraphs(p), []);
  village.draft = "A arrives in the village and meets B at the new gate.\n\nA helps B back to their feet.";
  assert.deepEqual(unsyncedParagraphs(p).map(x => x.index), [0], "a changed word still counts");
  village.draft = "a arrives in the village and meets B at the old gate.\n\nA helps B back to their feet.";
  assert.equal(unsyncedParagraphs(p).length, 1, "case is not punctuation");
  // A punctuation-only edit is still an edit: Sync records it as the new baseline.
  village.draft = "A arrives in the village and meets B at the old gate…\n\nA helps B back to their feet.";
  assert.equal(syncPending(p).writing, 1);
  const next = await synced(p);
  assert.equal(next.scenes.find(s => s.id === "village-encounter").sync.draft, village.draft);
  settled(next);
});
