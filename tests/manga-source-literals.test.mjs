import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { chapterBeats, splitSpeech, mangaBuildPlan, characterReferenceFor } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { makePNG } from "../scripts/png.mjs";

const announcement = "Attention. Service on the Blue line is temporarily interrupted.";
const png = n => `data:image/png;base64,${makePNG(2, 2, () => [n, 50, 90]).toString("base64")}`;
function fixture() {
  const p = figureOneProject(), s = p.scenes[0]; p.scenes = [s];
  Object.assign(s, { draft: "", action: "", dialogue: "", notes: "", duration: 1, cast: ["pa", "pb"], board: { notes: [], images: [], pos: {} } });
  return { p, s };
}
const letters = p => chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas }));

test("the exact public announcement stays in draft order once, without an invented character speaker", () => {
  const { p, s } = fixture();
  s.draft = `The train stops.\n\n${announcement}\n\n“Did it stop?”\n\n“Yes.”`;
  s.dialogue = `${announcement}\nA: Did it stop?\nB: Yes.`;
  const before = structuredClone(p), entries = letters(p);
  const attention = entries.filter(entry => entry.text === "Attention.");
  const service = entries.filter(entry => entry.text === "Service on the Blue line is temporarily interrupted.");
  assert.equal(attention.length, 1); assert.equal(service.length, 1);
  assert.equal(attention[0].kind, "caption"); assert.equal(service[0].kind, "caption");
  assert.equal(attention[0].line.speakerId, null); assert.equal(service[0].line.speakerId, null);
  const spoken = entries.filter(entry => entry.kind === "dialogue");
  assert.deepEqual(spoken.map(entry => [entry.line.speakerId, entry.text]), [["pa", "Did it stop?"], ["pb", "Yes."]]);
  assert.ok(entries.indexOf(service[0]) < entries.indexOf(spoken[0]));
  assert.deepEqual(p, before, "planning preserves the exact authored draft and Dialogue card");
});

test("a notice supplied only in Dialogue remains unattributed while a named character can say the same words", () => {
  const { p, s } = fixture();
  s.dialogue = announcement;
  let entries = letters(p);
  assert.ok(entries.every(entry => entry.kind === "caption"));
  assert.equal(entries.map(entry => entry.text).join(" "), announcement);
  assert.ok(entries.every(entry => entry.line.speakerId === null));
  s.dialogue = `A: ${announcement}`;
  entries = letters(p);
  assert.ok(entries.every(entry => entry.kind === "dialogue" && entry.line.speakerId === "pa"));
  s.dialogue = "Rinn: Over here!";
  assert.equal(letters(p).find(entry => entry.text === "Over here!").line.speakerId, "pa", "unknown speaker handling remains unchanged");
});

test("the exact projector text is written context, while human speech and thoughts stay distinct", () => {
  const literal = 'At 9:00, the projector displays “No signal.”';
  assert.equal(splitSpeech(literal).literalCaption, literal);
  for (const source of ['The monitor displays “No signal.”', 'The screen displayed “No signal.”'])
    assert.equal(splitSpeech(source).literalCaption, source);
  const { p, s } = fixture(); s.draft = literal; s.action = literal;
  const entries = letters(p);
  assert.deepEqual(entries.map(entry => [entry.kind, entry.text]), [["caption", literal]]);
  assert.equal(entries[0].line.speakerId, null);
  assert.equal(splitSpeech('A says, “No signal.”').literalCaption, undefined);
  assert.equal(splitSpeech('A thinks, “No signal.”').quoteKinds[0], "thought");
  assert.equal(s.draft, literal);
});

test("photo identity wins generated drawings while authored costumes and props remain authoritative", () => {
  const { p, s } = fixture(); p.assets = {};
  p.personas[0].description = "A person with invented cobalt hair, wearing a mustard hoodie.";
  s.draft = "A and B wait.";
  s.board.notes = [{ id: "hood", kind: "outfit", color: "green", text: "Mustard hood inflated by the blast of replies.", x: 0, y: 0, link: { kind: "persona", id: "pa" } }];
  p.assets.photo = { name: "A-photo.png", data: png(15) };
  p.assets.old = { name: "old-drawing.png", data: png(80) };
  s.board.images = [{ id: "photo", asset: "photo", caption: "A identity photo", x: 0, y: 0, link: { kind: "persona", id: "pa" } }];
  const plan = mangaBuildPlan(p);
  s.mangaArt = { earlier: "old" };
  const earlier = { ...plan[0], key: "earlier", cast: ["pa"], kind: "close", faceIds: ["pa"] };
  for (const item of plan.filter(item => item.cast.includes("pa"))) {
    assert.equal(characterReferenceFor(p, [earlier, ...plan], item, "pa"), png(15));
    const request = captureArtworkJob(p, [earlier, ...plan], item).request;
    assert.ok(request.references.some(ref => ref.role === "character" && ref.data === png(15)));
    assert.ok(!request.references.some(ref => ref.data === png(80)));
    assert.match(request.prompt, /reference overrides conflicting face or hair defaults/);
    assert.match(request.prompt, /Follow authored scene outfits and story props instead of reference clothing/);
    assert.doesNotMatch(request.prompt, /face, hair, age, clothing and proportions/);
    if (item.kind !== "cover") assert.match(request.prompt, /Mustard hood inflated by the blast of replies/);
  }
});
