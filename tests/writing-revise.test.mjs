import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, activeNet, copy } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { prepareSync, applySyncPlan, syncPending } from "../src/writing/writing-sync.js";
import { reviseStory } from "../src/writing/writing-revise.js";
import { createWritingService, validateReviseRequest } from "../src/ai/writing-service.js";

function story(extraScenes = 0) {
  const p = figureOneProject();
  for (let i = 0; i < extraScenes; i++) p.scenes.push({
    ...copy(p.scenes[1]), id: `later-${i}`, title: `Later ${i + 1}`, start: 5 + i * 2,
    draft: `A and B follow the road through scene ${i + 1}.`,
  });
  initializeSync(p);
  ensureWriting(p);
  return p;
}
const g2 = p => p.nets.find(n => n.id === "net-g2");
const ab = net => net.relations.find(r => r.from === "pa" && r.to === "pb");
function service(handler, seen = []) {
  return createWritingService({ getClient: () => ({ responses: { create: async (request, options) => {
    const input = JSON.parse(request.input);
    seen.push({ request, input, options });
    const output = await handler(input, options, request);
    return { status: "completed", output: [], output_text: JSON.stringify(output) };
  } } }) });
}
const unchanged = input => ({ scenes: input.targetSceneIds.map(id => {
  const scene = input.scenes.find(s => s.id === id);
  return { id, draft: scene.draft, dialogue: scene.dialogue };
}) });

test("graph Sync sends validated actual changes in bounded scene batches and carries revised transitions forward", async () => {
  const p = story(3);
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const original = copy(p);
  const seen = [];
  const svc = service(input => {
    const id = input.targetSceneIds[0];
    const scene = input.scenes.find(s => s.id === id);
    return { scenes: [{ id, draft: `${scene.draft} A offers B a hand in ${id}.`, dialogue: scene.dialogue }] };
  }, seen);
  const plan = await prepareSync(p, { direction: "graph", revise: (context, options) => reviseStory(context, options, svc.revise) });

  assert.deepEqual(seen.map(s => s.input.targetSceneIds), [["departure"], ["later-0"], ["later-1"], ["later-2"]]);
  assert.deepEqual(seen.map(s => s.input.scenes.map(scene => scene.id)), [
    ["village-encounter", "departure", "later-0"],
    ["departure", "later-0", "later-1"],
    ["later-0", "later-1", "later-2"],
    ["later-1", "later-2"],
  ]);
  assert.ok(seen.every(s => s.input.direction === "graph" && s.input.scenes.length <= 3));
  assert.ok(seen.every(s => s.input.changes.some(change => change.type === "relation_changed" && change.label === "Allies" && change.time === 3)));
  assert.equal(seen[0].input.changes[0].sceneId, "departure");
  assert.equal(seen[2].input.changes[0].sceneId, undefined, "a change's host is omitted when outside this batch, so validation has no unknown scene reference");
  assert.match(seen[1].input.scenes[0].draft, /offers B a hand in departure/);
  assert.match(seen[2].input.scenes[0].draft, /offers B a hand in later-0/);
  assert.equal(seen[0].input.scenes[2].draft, original.scenes[2].draft, "future context remains the original source until its own rewrite");
  assert.deepEqual(p, original, "batching and all proposed rewrites leave the source unchanged");
  const result = applySyncPlan(plan);
  assert.deepEqual(result.project.nets, p.nets);
  assert.equal(result.textEdits.length, 4);
  assert.equal(syncPending(result.project).count, 0);
  assert.equal(result.project.scenes[0].draft, p.scenes[0].draft, "context-only scenes are not rewritten");
  assert.ok(seen.every(s => s.request.store === false && s.options.maxRetries === 0));
});

test("scene rewriting sends board text with character and setting context, excluding media and unrelated private fields", async () => {
  const p = story();
  p.assets = { image: { data: "data:image/png;base64,QUJD", name: "PRIVATE_ASSET_NAME" } };
  p.apiKey = "PRIVATE_KEY_SENTINEL";
  p.library = [{ title: "PRIVATE_LIBRARY_SENTINEL" }];
  p.scenes[1].notes = "Keep the hands visible. ".repeat(250);
  p.scenes[1].settingDescription = "A sheltered village courtyard after rain.";
  p.scenes[1].backgroundImage = "setting-image";
  p.scenes[1].board = {
    notes: [{ kind: "prop", text: "Carries a folded map.", link: { kind: "persona", id: "pa" } }],
    images: [
      { id: "setting-image", asset: "image", caption: "Moss grows between the courtyard stones." },
      { id: "private-image", asset: "image", caption: "PRIVATE_BOARD_SENTINEL", referenceOnly: true },
    ],
  };
  p.scenes[1].mangaArt = { beat: "image" };
  p.personas[0].privateMemo = "PRIVATE_PERSONA_SENTINEL";
  p.nets[1].privateMemo = "PRIVATE_GRAPH_SENTINEL";
  const original = copy(p);
  const seen = [];
  const svc = service(unchanged, seen);
  await reviseStory(p, { direction: "graph", sceneIds: ["departure"], changes: [] }, svc.revise);
  const payload = seen[0].request.input;
  assert.doesNotMatch(payload, /PRIVATE_|data:image|mangaArt|apiKey|"assets"|"board"|"nodes"|"placements"/);
  assert.deepEqual(Object.keys(seen[0].input.scenes[0]).sort(), ["action", "actionChanged", "boardContext", "cast", "contextChanged", "dialogue", "draft", "duration", "expressions", "id", "notes", "start", "title"]);
  const target = seen[0].input.scenes.find(scene => scene.id === "departure");
  assert.match(target.boardContext, /Setting: A sheltered village courtyard after rain/);
  assert.ok(target.boardContext.includes(`Prop for ${p.personas.find(person => person.id === "pa").name}: Carries a folded map.`));
  assert.match(target.boardContext, /Image reference: Moss grows between the courtyard stones/);
  assert.equal(target.notes, original.scenes[1].notes, "full notes stay separate from the bounded board context");
  assert.match(seen[0].request.instructions, /boardContext.*author's scene guidance/);
  assert.deepEqual(Object.keys(seen[0].input.personas[0]).sort(), ["description", "id", "name", "role"]);
  assert.deepEqual(p, original);
});

test("board guidance is complete above the former truncation limit, and overflow is rejected before a model call", async () => {
  const p = story();
  p.scenes[1].board = { notes: Array.from({ length: 6 }, () => ({ kind: "note", text: "Detail ".repeat(270) + "ENDNOTE" })) };
  const seen = [];
  const svc = service(unchanged, seen);
  await reviseStory(p, { direction: "graph", sceneIds: ["departure"] }, svc.revise);
  const request = seen[0].input;
  const target = request.scenes.find(scene => scene.id === "departure");
  assert.ok(target.boardContext.length > 8000);
  assert.equal(target.boardContext.match(/ENDNOTE/g).length, 6, "every note survives in full");
  assert.throws(() => validateReviseRequest({ ...request, scenes: request.scenes.map(scene =>
    scene.id === target.id ? { ...scene, boardContext: "x".repeat(120001) } : scene) }), /too much guidance/i);
  p.scenes[1].board.notes = Array.from({ length: 60 }, () => ({ kind: "note", text: "x".repeat(2000) }));
  await assert.rejects(() => reviseStory(p, { direction: "graph", sceneIds: ["departure"] }, svc.revise), /too much guidance/i);
  assert.equal(seen.length, 1, "invalid oversized guidance makes no model request");
  const legacy = { ...request, scenes: request.scenes.map(({ boardContext, ...scene }) => scene) };
  assert.ok(validateReviseRequest(legacy).scenes.every(scene => scene.boardContext === ""));
});

test("writing-authority Sync passes the reconciled graph and preserved dialogue through the rewrite service", async () => {
  const p = story();
  p.scenes[1].draft = "A and B are allies.";
  p.scenes[1].dialogue = "A: We can make it together.";
  setRelation(p, g2(p), "pa", "pb", "Enemies");
  const original = copy(p);
  const seen = [];
  const svc = service(unchanged, seen);
  const plan = await prepareSync(p, {
    direction: "writing",
    infer: async (_, [para]) => ({ newPersonas: [], relations: para.field === "dialogue" ? [] : [
      { from: "pa", to: "pb", label: "Allies", operation: "relabel", mutual: true, evidence: "are allies" },
    ] }),
    revise: (context, options) => reviseStory(context, options, svc.revise),
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].input.direction, "writing");
  assert.equal(ab(seen[0].input.nets.find(n => n.id === "net-g2")).label, "Allies");
  assert.deepEqual(seen[0].input.changes, []);
  assert.equal(seen[0].input.scenes.find(s => s.id === "departure").dialogue, original.scenes[1].dialogue);
  const result = applySyncPlan(plan);
  assert.equal(ab(activeNet(result.project, 3)).label, "Allies");
  assert.equal(result.project.scenes[1].draft, original.scenes[1].draft);
  assert.equal(result.project.scenes[1].dialogue, original.scenes[1].dialogue);
  assert.deepEqual(p, original);
});

test("rewrite graph context includes the active net and the first following transition", async () => {
  const p = story(1);
  p.nets.push({ ...copy(g2(p)), id: "future", time: 20, label: "Later change" });
  const seen = [];
  const svc = service(unchanged, seen);
  await reviseStory(p, { direction: "graph", sceneIds: ["departure"], changes: [] }, svc.revise);
  assert.deepEqual(seen[0].input.nets.map(n => [n.id, n.time]), [["net-g1", 0], ["net-g2", 3], ["future", 20]]);
});

test("cancelling a later rewrite rejects the complete Sync and preserves all earlier scenes", async () => {
  const p = story(2);
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const original = copy(p);
  const controller = new AbortController();
  let calls = 0;
  const svc = service((input, options) => {
    assert.equal(options.signal, controller.signal);
    calls++;
    if (calls === 2) controller.abort();
    const output = unchanged(input);
    output.scenes[0].draft = "A and B walk together.";
    return output;
  });
  await assert.rejects(() => prepareSync(p, { direction: "graph", revise: (context, options) =>
    reviseStory(context, options, svc.revise, controller.signal) }), /cancelled/);
  assert.equal(calls, 2, "no later request starts after cancellation");
  assert.deepEqual(p, original, "even a completed earlier scene remains only a proposal");
  assert.equal(svc.status().busy, false);
});

test("an already cancelled rewrite starts no request, and unknown or repeated targets are rejected", async () => {
  const p = story();
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const svc = service(input => { calls++; return unchanged(input); });
  await assert.rejects(() => reviseStory(p, { direction: "graph", sceneIds: ["departure"] }, svc.revise, controller.signal), /cancelled/);
  for (const sceneIds of [["missing"], ["departure", "departure"]])
    await assert.rejects(() => reviseStory(p, { direction: "graph", sceneIds }, svc.revise), /unknown or repeated/);
  assert.equal(calls, 0);
});

test("a missing target response rejects the full plan after an earlier batch succeeded", async () => {
  const p = story(2);
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const original = copy(p);
  let calls = 0;
  const svc = service(input => {
    calls++;
    return calls === 2 ? { scenes: [] } : unchanged(input);
  });
  await assert.rejects(() => prepareSync(p, { direction: "graph", revise: (context, options) =>
    reviseStory(context, options, svc.revise) }), /skipped|repeated/);
  assert.equal(calls, 2);
  assert.deepEqual(p, original);
});
