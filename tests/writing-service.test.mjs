import test from "node:test";
import assert from "node:assert/strict";
import { createWritingService, WritingError } from "../server/writing-service.mjs";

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

test("chat requires a key and a final user message; errors are sanitized", async () => {
  const none = createWritingService({ getClient: () => null });
  await assert.rejects(none.chat({ messages: [{ role: "user", content: "Hi" }] }), (e) => e.status === 503);
  const svc = createWritingService({ getClient: () => fake("Here is a scene.") });
  await assert.rejects(svc.chat({ messages: [{ role: "assistant", content: "Hi" }] }), /Write a message first/);
  assert.equal((await svc.chat({ messages: [{ role: "user", content: "Write scene one." }], draft: "" })).reply, "Here is a scene.");
  const failing = createWritingService({ getClient: () => ({ responses: { create: async () => { const e = new Error("secret provider body"); e.status = 500; throw e; } } }) });
  await assert.rejects(failing.chat({ messages: [{ role: "user", content: "x" }] }), (e) => !/secret/.test(e.message) && e.status === 502);
});
