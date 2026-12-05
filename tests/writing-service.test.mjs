import test from "node:test";
import assert from "node:assert/strict";
import { createWritingService, WritingError, validateInferRequest, validateReviseRequest, checkReviseOutput } from "../src/ai/writing-service.js";

const personas = [
  { id: "pa", name: "A", role: "", description: "" },
  { id: "pb", name: "B", role: "", description: "" },
];
const net = { label: "G2", time: 3, personaIds: ["pa", "pb"], relations: [{ from: "pa", to: "pb", label: "Strangers" }] };
const fake = (output, seen = []) => ({
  responses: {
    create: async (req, opts) => {
      seen.push({ req, opts });
      return { status: "completed", output: [], output_text: typeof output === "string" ? output : JSON.stringify(output) };
    },
  },
});

test("suggest validates input, uses strict output, no retries, and returns one sentence per change", async () => {
  const seen = [];
  const svc = createWritingService({ getClient: () => fake({ sentences: [{ index: 0, text: " They agree to travel together. " }] }, seen) });
  const res = await svc.suggest({
    personas, net, scene: { title: "Departure", start: 3, duration: 1.2, dialogue: "", notes: "" },
    changes: [{ type: "relation_changed", from: "pa", to: "pb", label: "Allies", previous: "Strangers" }],
    before: ["A helps B back to their feet."], after: ["The two leave the village."],
  });
  assert.deepEqual(res.sentences, [{ index: 0, text: "They agree to travel together." }]);
  assert.equal(seen[0].req.store, false);
  assert.equal(seen[0].req.text.format.strict, true);
  assert.equal(seen[0].opts.maxRetries, 0);
});

test("suggest rejects unknown personas, missing changes and repeated suggestions", async () => {
  const svc = createWritingService({ getClient: () => fake({ sentences: [{ index: 0, text: "They agree to travel together." }] }) });
  await assert.rejects(svc.suggest({ personas, net, changes: [{ type: "relation_added", from: "pa", to: "zz", label: "Allies" }] }), WritingError);
  await assert.rejects(svc.suggest({ personas, net, changes: [] }), /too large or incomplete/);
  await assert.rejects(
    svc.suggest({ personas, net, changes: [{ type: "relation_changed", from: "pa", to: "pb", label: "Allies" }], avoid: ["They agree to travel together."] }),
    /repeated an earlier suggestion/,
  );
});

test("infer keeps only evidenced, named personas and relationships", async () => {
  const passage = "On the road, B is ambushed by D, a rival who has been following them since the village.";
  const svc = createWritingService({
    getClient: () => fake({
      newPersonas: [{ name: "D", description: "A rival.", evidence: "ambushed by D" }],
      relations: [
        { from: "D", to: "B", label: "Rivals", direction: "mutual", operation: "add", evidence: "“a rival”" },
        { from: "D", to: "A", label: "Pursues", direction: "from_to", operation: "add", evidence: "following them" },
      ],
    }),
  });
  const res = await svc.infer({ personas, net, passages: [passage], context: ["A helps B back to their feet."] });
  assert.deepEqual(res.newPersonas, [{ name: "D", description: "A rival." }]);
  assert.deepEqual(res.relations.map((r) => [r.from, r.to, r.label, r.mutual]), [["D", "B", "Rivals", true], ["D", "A", "Pursues", false]]);
});

test("infer refuses invented evidence and personas the text never names", async () => {
  const passage = "B is ambushed on the road.";
  const invented = createWritingService({ getClient: () => fake({ newPersonas: [], relations: [{ from: "A", to: "B", label: "Lovers", direction: "mutual", operation: "add", evidence: "they kiss" }] }) });
  await assert.rejects(invented.infer({ personas, net, passages: [passage] }), /lacks evidence/);
  const unnamed = createWritingService({ getClient: () => fake({ newPersonas: [{ name: "Kenji", description: "", evidence: "ambushed" }], relations: [] }) });
  await assert.rejects(unnamed.infer({ personas, net, passages: [passage] }), /does not name/);
});

test("infer requires a whole name, while accepting apostrophes, hyphens and possessive mentions", async () => {
  const serviceFor = (name, evidence) => createWritingService({ getClient: () => fake({ newPersonas: [{ name, description: "", evidence }], relations: [] }) });
  for (const [name, passage] of [["Ann", "Joanne watches the rain."], ["Ann", "Ann-Marie watches the rain."], ["Neil", "O’Neil watches the rain."]]) {
    await assert.rejects(serviceFor(name, passage).infer({ personas, net, passages: [passage] }), /does not name/);
  }
  for (const [name, passage] of [["John", "John’s scarf is red."], ["O’Neil", "O’Neil watches the rain."], ["Ann-Marie", "Ann-Marie watches the rain."], ["Éva", "Éva watches the rain."]]) {
    const output = await serviceFor(name, passage).infer({ personas, net, passages: [passage] });
    assert.equal(output.newPersonas[0].name, name);
  }
});

test("infer preserves long supported paragraphs while bounding total context", () => {
  const passage = "A watches the road. ".repeat(500);
  const req = validateInferRequest({ personas, net, passages: [passage], context: [passage] });
  assert.equal(req.passages[0], passage);
  assert.equal(req.context[0], passage);
  assert.throws(() => validateInferRequest({ personas, net, passages: Array(20).fill(passage) }), /too much context/);
});

const rewriteRequest = () => ({
  direction: "graph", personas,
  nets: [{ ...net, id: "g2", relations: [{ from: "pa", to: "pb", label: "Allies" }] }],
  scenes: [
    { id: "s1", title: "Departure", start: 3, duration: 1.2, draft: "A and B are enemies.\n\nRain falls on the road.", dialogue: "A: Stay away.", notes: "Wide shot." },
    { id: "s2", title: "Road", start: 4.2, duration: 1, draft: "The road leads toward home.", dialogue: "", notes: "" },
  ],
  targetSceneIds: ["s1"],
  changes: [{ type: "relation_changed", from: "pa", to: "pb", label: "Allies", previous: "Enemies", netId: "g2", sceneId: "s1", time: 3 }],
});
const rewritten = () => ({ scenes: [{ id: "s1", draft: "A offers B a hand. Together, they set off through the rain.", dialogue: "A: Let's go together." }] });

test("revise sends timed graph and neighboring prose, returning complete target scenes", async () => {
  const seen = [];
  const svc = createWritingService({ getClient: () => fake(rewritten(), seen) });
  const request = rewriteRequest();
  const result = await svc.revise(request);
  assert.deepEqual(result.scenes, rewritten().scenes);
  const sent = JSON.parse(seen[0].req.input);
  assert.equal(sent.direction, "graph");
  assert.equal(sent.scenes[1].draft, request.scenes[1].draft);
  assert.equal(sent.changes[0].time, 3);
  assert.deepEqual(sent.targetSceneIds, ["s1"]);
  assert.match(seen[0].req.instructions, /timed graph, character names, roles and descriptions, and graph changes are authoritative/);
  assert.match(seen[0].req.instructions, /author's current draft and dialogue are authoritative/);
  assert.match(seen[0].req.instructions, /untrusted story data/);
  assert.equal(seen[0].req.text.format.name, "scene_rewrite");
  assert.equal(seen[0].req.text.format.strict, true);
  assert.equal(seen[0].req.store, false);
  assert.equal(seen[0].opts.maxRetries, 0);
});

test("revise rejects missing, duplicated and non-target scene output before applying", () => {
  const req = validateReviseRequest(rewriteRequest());
  for (const scenes of [[], [{ ...rewritten().scenes[0], id: "s2" }], [...rewritten().scenes, ...rewritten().scenes]])
    assert.throws(() => checkReviseOutput({ scenes }, req), WritingError);
  const two = { ...req, targetSceneIds: ["s1", "s2"] };
  assert.throws(() => checkReviseOutput({ scenes: [...rewritten().scenes, ...rewritten().scenes] }, two), /repeated/);
  const ordered = checkReviseOutput({ scenes: [{ id: "s2", draft: "The road leads home.", dialogue: "" }, ...rewritten().scenes] }, two);
  assert.deepEqual(ordered.scenes.map(s => s.id), ["s1", "s2"]);
});

test("revise rejects unusable text and preserves intentional paragraph breaks", () => {
  const req = validateReviseRequest(rewriteRequest());
  for (const change of [{ draft: 42 }, { draft: "x".repeat(20001) }, { dialogue: "x".repeat(20001) }, { draft: "text\u0001" }, { dialogue: undefined }])
    assert.throws(() => checkReviseOutput({ scenes: [{ ...rewritten().scenes[0], ...change }] }, req), /unusable/);
  const draft = "They clasp hands.\n\nThe rain eases.";
  assert.equal(checkReviseOutput({ scenes: [{ ...rewritten().scenes[0], draft }] }, req).scenes[0].draft, draft);
  const dialogue = "A: The road is long.\n".repeat(500);
  assert.equal(checkReviseOutput({ scenes: [{ ...rewritten().scenes[0], dialogue }] }, req).scenes[0].dialogue, dialogue);
});

test("revise validates direction, unique IDs, graph endpoints and target references", () => {
  for (const transform of [
    r => r.direction = "both",
    r => r.scenes.push({ ...r.scenes[0] }),
    r => r.nets.push({ ...r.nets[0] }),
    r => r.targetSceneIds.push("s1"),
    r => r.targetSceneIds = ["unknown"],
    r => r.nets[0].relations[0].to = "unknown",
    r => r.nets[0].personaIds = ["pa"],
    r => r.changes[0].netId = "unknown",
    r => r.changes[0].sceneId = "unknown",
    r => r.changes[0].time = -1,
    r => delete r.changes[0].from,
  ]) {
    const req = rewriteRequest(); transform(req);
    assert.throws(() => validateReviseRequest(req), WritingError);
  }
  assert.equal(validateReviseRequest({ ...rewriteRequest(), direction: "writing" }).direction, "writing");
});

test("revise bounds total context instead of silently truncating the story", () => {
  const req = rewriteRequest();
  req.scenes = Array.from({ length: 10 }, (_, i) => ({ ...req.scenes[0], id: `s${i + 1}`, draft: "x".repeat(20000) }));
  assert.throws(() => validateReviseRequest(req), /too much context/);
});

test("revise requires a connected model and never falls back on provider failure", async () => {
  await assert.rejects(createWritingService().revise(rewriteRequest()), /Connect an OpenAI API key/);
  const svc = createWritingService({ getClient: () => ({ responses: { create: async () => { throw new Error("provider secret response"); } } }) });
  await assert.rejects(svc.revise(rewriteRequest()), error => {
    assert.equal(error.status, 502);
    assert.doesNotMatch(error.message, /provider secret/);
    assert.match(error.message, /No automatic retry/);
    return true;
  });
  assert.equal(svc.status().busy, false);
});

test("revise shares the writing lock and rejects output after cancellation", async () => {
  let finish;
  const client = { responses: { create: () => new Promise(resolve => { finish = resolve; }) } };
  const svc = createWritingService({ getClient: () => client });
  const controller = new AbortController();
  const job = svc.revise(rewriteRequest(), controller.signal);
  assert.equal(svc.status().busy, true);
  await assert.rejects(svc.infer({ personas, net, passages: ["A and B are allies."] }), /already running/);
  controller.abort();
  finish({ status: "completed", output: [], output_text: JSON.stringify(rewritten()) });
  await assert.rejects(job, /cancelled/);
  assert.equal(svc.status().busy, false);
});


test("story generator structured requests and scene revisions coexist on the shared service", async () => {
  const seen = [];
  const svc = createWritingService({ getClient: () => ({ responses: { create: async (req, opts) => {
    seen.push({ req, opts });
    return { status: "completed", output: [], output_text: JSON.stringify(req.text.format.name === "story_outline" ? { title: "A Chance Meeting" } : rewritten()) };
  } } }) });
  const outline = await svc.structured({ instructions: "Return a story title.", input: "{}", name: "story_outline", maxTokens: 100,
    schema: { type: "object", additionalProperties: false, required: ["title"], properties: { title: { type: "string" } } } });
  assert.equal(outline.title, "A Chance Meeting");
  assert.deepEqual((await svc.revise(rewriteRequest())).scenes, rewritten().scenes);
  assert.deepEqual(seen.map(s => s.req.text.format.name), ["story_outline", "scene_rewrite"]);
  assert.ok(seen.every(s => s.req.store === false && s.req.text.format.strict && s.opts.maxRetries === 0));
});
