import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { personasInText, scenesWith, linkFor, edgeLinked, paragraphLinked, netChanges } from "../src/writing/writing-link.js";

const ids = (set) => [...set].sort();

test("names in text follow Sync's reading: the article 'A' is not persona A", () => {
  const p = figureOneProject();
  assert.deepEqual(ids(personasInText(p.personas, "A helps B back to their feet.")), ["pa", "pb"]);
  assert.deepEqual(ids(personasInText(p.personas, "A rival waits at the gate.")), []);
  assert.deepEqual(ids(personasInText(p.personas, "")), []);
});

test("a character links to the scenes they are cast in or named in", () => {
  const p = figureOneProject();
  assert.deepEqual(ids(scenesWith(p, ["pa"])), ["departure", "village-encounter"]); // cast in both
  assert.deepEqual(ids(scenesWith(p, ["pc"])), []); // C is in the graph only
  p.scenes[1].draft += "\n\nC watches them go.";
  assert.deepEqual(ids(scenesWith(p, ["pc"])), ["departure"]);
  const link = linkFor(p, { kind: "node", id: "pc" });
  assert.deepEqual(ids(link.personas), ["pc"]);
  assert.deepEqual(ids(link.scenes), ["departure"]);
});

test("a relationship links both people, the scenes they share and only paragraphs naming both", () => {
  const p = figureOneProject();
  p.scenes[1].draft = "The two leave the village.\n\nA waves at C.";
  const link = linkFor(p, { kind: "edge", id: "ab1" });
  assert.deepEqual(ids(link.personas), ["pa", "pb"]);
  assert.deepEqual(ids(link.scenes), ["departure", "village-encounter"]);
  assert.equal(paragraphLinked(p, link, "village-encounter", "A helps B back to their feet."), true);
  assert.equal(paragraphLinked(p, link, "departure", "A waves at C."), false);
  const rel = (id) => p.nets.flatMap((n) => n.relations).find((r) => r.id === id);
  assert.equal(edgeLinked(link, rel("ab2")), true, "the same pair in the next net");
  assert.equal(edgeLinked(link, rel("ac1")), false);
});

test("a scene links its cast and its own paragraphs; a paragraph links who it names", () => {
  const p = figureOneProject();
  const scene = linkFor(p, { kind: "scene", id: "departure" });
  assert.deepEqual(ids(scene.personas), ["pa", "pb"]);
  assert.equal(paragraphLinked(p, scene, "departure", "The two leave the village."), true);
  assert.equal(paragraphLinked(p, scene, "village-encounter", "A helps B back to their feet."), false);
  const para = linkFor(p, { kind: "para", sceneId: "departure", text: "C hands B a lantern." });
  assert.deepEqual(ids(para.personas), ["pb", "pc"]);
  assert.deepEqual(ids(para.scenes), ["departure"]);
  assert.equal(paragraphLinked(p, para, "village-encounter", "A helps B back to their feet."), false, "the source paragraph answers in the other panes");
  const rel = p.nets[0].relations.find((r) => r.id === "bc1");
  assert.equal(edgeLinked(para, rel), true);
});

test("unknown or missing sources link nothing", () => {
  const p = figureOneProject();
  for (const s of [null, { kind: "node", id: "nobody" }, { kind: "edge", id: "nope" }, { kind: "scene", id: "nope" }]) {
    const link = linkFor(p, s);
    assert.equal(link.personas.size + link.scenes.size, 0);
  }
});

test("net changes: a relabelled or reversed relationship and a new member pulse; the same net does not", () => {
  const p = figureOneProject();
  const [g1, g2] = p.nets;
  assert.deepEqual([...netChanges(g1, g2).pairs], [], "G1 and G2 agree in the example");
  g2.relations.find((r) => r.id === "ab2").label = "Allies";
  g2.relations.find((r) => r.id === "ac2").from = "pc";
  g2.relations.find((r) => r.id === "ac2").to = "pa";
  g2.personaIds.push("pd");
  const c = netChanges(g1, g2);
  assert.deepEqual([...c.pairs].sort(), ["pa:pb", "pa:pc"]);
  assert.deepEqual([...c.nodes], ["pd"]);
  assert.equal(netChanges(g2, g2).pairs.size, 0);
  assert.equal(netChanges(null, g2).pairs.size, 0);
});
