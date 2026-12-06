import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { chapterBeats, artPlan, mangaBuildPlan, characterReferenceFor, visibleFaceIds } from "../src/writing/manga-render.js";
import { aiRequestFor } from "../src/writing/manga-ai-plan.js";
import { assignedCharacterReference } from "../src/writing/identity-references.js";
import { makePNG } from "../scripts/png.mjs";

const png = n => "data:image/png;base64," + makePNG(2, 2, () => [n, n, n]).toString("base64");
function fresh(draft, duration = 1) {
  const p = figureOneProject();
  p.scenes = [p.scenes[0]];
  p.personas.forEach((person, i) => { person.name = ["Mira", "Leo", "Nox"][i]; person.description = i === 0 ? "A woman in a travelling coat." : "A traveller."; });
  Object.assign(p.scenes[0], { draft, duration, notes: "", dialogue: "", cast: ["pa", "pb", "pc"], expressions: {} });
  return p;
}
const addImage = (p, id, n) => { p.assets[id] = { name: id + ".png", type: "image/png", data: png(n) }; return id; };
const pin = (id, asset, personaId) => ({ id, asset, caption: "", x: 0, y: 0, link: { kind: "persona", id: personaId } });

test("grouped environmental narration and lowercase character actions keep a coherent visible cast", () => {
  const p = fresh("Rain falls over the square.\n\nmira smiles beside the gate.");
  const beat = chapterBeats(p)[0], item = artPlan(p)[0];
  assert.deepEqual(beat.cast, ["pa"]);
  assert.notEqual(beat.kind, "setting");
  assert.doesNotMatch(item.prompt, /no people/);
  assert.deepEqual(item.faceIds, ["pa"]);
  assert.equal(beat.emotions.pa, "smile");
});

test("one-letter character names do not turn an article into a person; explicit first shots win", () => {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { cast: [], draft: "Rain fills a quiet square.", notes: "", dialogue: "", duration: 1 });
  assert.deepEqual(chapterBeats(p)[0].cast, []);
  p.scenes[0].draft = "A watches the rain.";
  assert.deepEqual(chapterBeats(p)[0].cast, ["pa"]);
  const q = fresh("Mira waits beside the gate."); q.scenes[0].notes = "Close-up of Mira.";
  assert.equal(chapterBeats(q)[0].kind, "close");
  assert.match(artPlan(q)[0].prompt, /Shot: Close-up of Mira/);
  q.scenes[0].duration = 2;
  q.scenes[0].draft = 'Rain falls.\n\nMira waits beside the gate. “Come here,” she says.';
  const close = chapterBeats(q).find(beat => beat.cast.includes("pa"));
  assert.equal(close.kind, "close", "a narrated speech line keeps its authored close-up");
});

test("supported pronouns keep the named subject without adding unrelated selected people", () => {
  const p = fresh("mira waits near the gate.\n\nShe watches the rain.\n\nHer coat catches the wind.\n\nThey steady themselves.", 4);
  assert.ok(chapterBeats(p).every(beat => beat.cast.join() === "pa"));
  p.scenes[0].draft = "Mira smiles as they steady themselves.";
  p.scenes[0].duration = 1;
  assert.deepEqual(chapterBeats(p)[0].cast, ["pa"]);
  p.scenes[0].cast = []; p.scenes[0].draft = "They wait beside the gate.";
  assert.deepEqual(chapterBeats(p)[0].cast, [], "an unbound pronoun cannot invent graph people");
});

test("hands remain an acting pair and a later frame shows the full group with explicit expressions", () => {
  const p = fresh("Mira helps Leo back to their feet.\n\nLeo smiles as they steady themselves.\n\nMira and Leo wait while Nox watches nearby.", 2);
  const scene = p.scenes[0]; scene.notes = "Close-up of hands, then a two-shot."; scene.expressions = { pb: "sad" };
  const beats = chapterBeats(p), plan = artPlan(p);
  assert.equal(beats[0].kind, "hands"); assert.deepEqual(beats[0].cast, ["pa", "pb"]);
  assert.deepEqual(plan[0].faceIds, []);
  assert.deepEqual(new Set(plan[1].faceIds), new Set(["pa", "pb", "pc"]));
  assert.ok(beats.every(beat => !beat.cast.includes("pb") || beat.emotions.pb === "sad"));
  assert.doesNotMatch(plan[0].prompt.match(/Shot: (.+)/)[1], /Nox/);
  assert.match(plan[0].prompt, /Show their hands only/);
});

test("hand, rear and silhouette images never become identity references; each visible character gets a face", () => {
  assert.deepEqual(visibleFaceIds({ kind: "establish", cast: ["pa", "pb"], explicitBack: true }), [], "an explicitly rear-facing wide shot is not an identity source");
  const p = fresh("Mira and Leo talk.", 1), scene = p.scenes[0];
  const records = [
    { key: "hands", kind: "hands", cast: ["pa", "pb"] },
    { key: "back", kind: "away", cast: ["pa", "pb"] },
    { key: "shadow", kind: "close", cast: ["pa"], shadow: true },
    { key: "mira", kind: "close", cast: ["pa"] },
    { key: "leo", kind: "close", cast: ["pb"] },
  ].map((item, index) => ({ ...item, sceneId: scene.id, main: item.cast[0], image: addImage(p, item.key, index + 40) }));
  scene.mangaArt = Object.fromEntries(records.map(item => [item.key, item.image]));
  const target = { sceneId: scene.id, key: "next", kind: "two", cast: ["pa", "pb"], main: "pa", prompt: "Two people talking.", size: "1024x1024" };
  const cover = { ...target, key: "cover", sceneId: null, kind: "cover", referenceSceneIds: [scene.id] };
  const plan = [...records, target, cover];
  for (const item of [target, cover]) {
    assert.equal(characterReferenceFor(p, plan, item, "pa"), png(43));
    assert.equal(characterReferenceFor(p, plan, item, "pb"), png(44));
    const request = aiRequestFor(p, plan, item);
    assert.deepEqual(request.references.map(reference => reference.data), [png(43), png(44)]);
  }
});

test("uploaded identity inheritance is shared, local choices win, and ambiguity or Board only is respected", () => {
  const p = fresh("Mira and Leo talk."), first = p.scenes[0];
  addImage(p, "portrait", 60); addImage(p, "other", 70);
  first.board = { notes: [], pos: {}, images: [pin("mira", "portrait", "pa")] };
  const next = { ...copy(first), id: "later", start: 20, board: { notes: [], pos: {}, images: [] } }; p.scenes.push(next);
  assert.equal(assignedCharacterReference(p, next, "pa").data, png(60));
  assert.equal(assignedCharacterReference(p, next, "pa").inherited, true);
  next.board.images = [pin("local", "other", "pa")];
  assert.equal(assignedCharacterReference(p, next, "pa").data, png(70));
  next.board.images.push(pin("conflict", "portrait", "pa"));
  assert.equal(assignedCharacterReference(p, next, "pa"), null);
  next.board.images = [{ ...pin("private", "portrait", "pa"), referenceOnly: true }];
  assert.equal(assignedCharacterReference(p, next, "pa"), null);
  next.board.images = [{ id: "ambiguous", asset: "other", caption: "Mira and Leo", x: 0, y: 0 }];
  assert.equal(assignedCharacterReference(p, next, "pa"), null);
});

test("uploaded faces override procedural appearance defaults and cover requests require distinct visible faces", () => {
  const p = fresh("Mira and Leo talk.");
  addImage(p, "portrait", 80);
  p.scenes[0].board = { notes: [], pos: {}, images: [pin("mira", "portrait", "pa")] };
  const plan = mangaBuildPlan(p), item = plan[0], cover = plan.at(-1);
  const description = item.prompt.split("\n").find(line => line.startsWith("- Mira"));
  assert.doesNotMatch(description, /Look:|short spiky/);
  assert.match(description, /supplied identity reference/);
  assert.match(cover.prompt, /every face clearly visible/);
  assert.match(cover.prompt, /no silhouettes, hidden faces, cropped heads or duplicated identities/);
});

test("unrequested all-rear scenes gain a face view but authored rear and OTS shots remain", () => {
  const p = fresh("Mira and Leo leave the gate.\n\nThey depart along the road.", 2);
  assert.ok(chapterBeats(p).some(beat => visibleFaceIds(beat).length === 2));
  p.scenes[0].notes = "A rear view from behind.";
  assert.ok(chapterBeats(p).every(beat => beat.kind === "away"));
  p.scenes[0].notes = "Over the shoulder of Mira.";
  assert.ok(chapterBeats(p).some(beat => beat.kind === "ots"));
});
