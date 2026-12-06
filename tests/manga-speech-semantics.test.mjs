import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { figureOneProject, copy } from "../src/model.js";
import { splitSpeech, chapterBeats, artPlan, renderPages } from "../src/writing/manga-render.js";
import { setSentence, sentences } from "../src/writing/writing-model.js";
import { conciseMangaText, mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";

function story(draft, dialogue = "") {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { draft, dialogue, duration: 2, notes: "" });
  return p;
}
const parts = p => chapterBeats(p).flatMap(beat => beat.segments || [beat]);
const spoken = p => parts(p).flatMap(beat => beat.dialogue);

test("a named attribution after a quote stays with its speech and preserves the source sentence address", () => {
  const source = 'Edda opens the envelope. “There is no letter,” Edda says. Noel waits.';
  assert.deepEqual(sentences(source), ['Edda opens the envelope.', '“There is no letter,” Edda says.', 'Noel waits.']);
  assert.deepEqual(sentences('"Stay quiet," Noel whispers. Edda walks away.'), ['"Stay quiet," Noel whispers.', 'Edda walks away.']);
  assert.deepEqual(sentences('“Wait.” Noel walks away.'), ['“Wait.”', 'Noel walks away.'], "a real following action is a separate sentence");
  assert.deepEqual(sentences('Edda opens the envelope. Noel says, “Wait.”'), ['Edda opens the envelope.', 'Noel says, “Wait.”'], "an unquoted sentence boundary does not join an upcoming speech tag");
  const p = JSON.parse(readFileSync(new URL("../docs/test-stories/the-empty-envelope.mangamation.json", import.meta.url), "utf8"));
  p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { draft: source, dialogue: 'Edda: There is no letter.', notes: '' });
  const line = spoken(p).find(line => line.text === 'There is no letter.');
  assert.equal(line.speakerId, 'edda'); assert.equal(line.para, 0); assert.equal(line.sentence, 1);
  assert.ok(!parts(p).some(part => part.text === 'Edda says.'));
  assert.ok(parts(p).some(part => part.text === 'Noel waits.'));
  assert.ok(setSentence(p, p.scenes[0].id, line.para, line.sentence, '“There is a key,” Edda says.'));
  assert.equal(p.scenes[0].draft, 'Edda opens the envelope. “There is a key,” Edda says. Noel waits.');
});

test("short actions, negation and qualifiers survive removing quoted speech", () => {
  for (const [source, fact] of [
    ['A lies: “No.”', "A lies"], ['“Stop,” A says. B collapses.', "B collapses"],
    ['A says, “Wait,” and secretly destroys the letter.', "secretly destroys the letter"],
    ['“No,” she says, but he refuses.', "but he refuses"], ['“I agree,” she says quietly.', "quietly"],
    ['“Yes,” she did not say.', "did not say"], ['B refuses: “Never.”', "B refuses"],
    ['“Stay quiet,” A whispers.', "A whispers"], ['“Leave,” B shouts.', "B shouts"],
  ]) {
    const parsed = splitSpeech(source);
    assert.ok((parsed.literalCaption || parsed.rest).includes(fact), `${source} must retain ${fact}`);
  }
  const p = story('A lies: “No.”');
  assert.ok(parts(p).some(part => part.text === "A lies."));
  assert.ok(spoken(p).some(line => line.text === "No."));
});

test("only bare attribution fragments are removed and separate quoted speakers stay separate", () => {
  for (const source of ['“Stop,” A says.', 'A says, “Wait,” and “I found it.”', '“So, the story begins again,” she says to the empty room.'])
    assert.equal(splitSpeech(source).rest, "");
  const source = 'A says “Go,” and B replies “No.”';
  assert.deepEqual(splitSpeech(source).quoteSpeakers, ["A", "B"]);
  assert.equal(splitSpeech(source).rest, "");
  assert.deepEqual(spoken(story(source)).map(line => [line.speakerId, line.text]), [["pa", "Go."], ["pb", "No."]]);
});

test("a quoted opening never suppresses a longer dialogue line's negation or consequence", () => {
  const p = story('A says, “I found the key.”', "A: I found the key, but it does not fit.");
  const before = copy(p), lines = spoken(p);
  assert.ok(lines.some(line => line.text === "I found the key."));
  assert.ok(lines.some(line => line.text === "I found the key, but it does not fit."));
  assert.ok(artPlan(p).some(item => item.prompt.includes("but it does not fit")));
  assert.deepEqual(p, before);
});

test("deduplication requires complete matching words and a compatible speaker, and respects repeated occurrences", () => {
  assert.deepEqual(spoken(story('A says, “Wait here.”', "A: Wait here.")).map(line => [line.speakerId, line.text]), [["pa", "Wait here."]]);
  const different = spoken(story('A says, “Wait here.”', "B: Wait here."));
  assert.deepEqual(different.map(line => [line.speakerId, line.text]).sort(), [["pa", "Wait here."], ["pb", "Wait here."]]);
  assert.equal(spoken(story('A says, “Wait here.”', "A: Wait here.\nA: Wait here.")).length, 2, "one quotation can collapse only one repeated field occurrence");
});

test("combined dialogue is removed only after all of its quoted sentences have been represented in order", () => {
  const draft = 'A says, “I thought I was.” A looks up. “Perhaps I was wrong.”';
  const p = story(draft, "A: I thought I was. Perhaps I was wrong.");
  assert.deepEqual(spoken(p).map(line => line.text), ["I thought I was.", "Perhaps I was wrong."]);
  const longer = story(draft, "A: I thought I was. Perhaps I was wrong. Do not open it.");
  assert.ok(spoken(longer).some(line => line.text.endsWith("Do not open it.")));
  const otherSpeaker = story(draft, "B: I thought I was. Perhaps I was wrong.");
  assert.ok(spoken(otherSpeaker).some(line => line.speakerId === "pb"));
});

test("a long quote keeps its complete spoken ending rather than becoming duplicated narration", () => {
  const quotation = Array(110).fill("carefully").join(" ") + " do not lose the key.";
  const p = story(`A says, “${quotation}”`, `A: ${quotation}`);
  const beats = chapterBeats(p), entries = beats.flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas }));
  assert.ok(beats.length > 1, "long speech receives readable continuation panels");
  assert.ok(entries.every(entry => entry.kind === "dialogue"));
  assert.equal(entries.map(entry => entry.text).join(" "), conciseMangaText(quotation, { dialogue: true }), "displayed fragments cover the complete utterance exactly once in order");
  for (const entry of entries) {
    assert.equal(entry.line.text, quotation, "each fragment still edits the complete original quotation");
    assert.equal(entry.line.para, 0); assert.equal(entry.line.sentence, 0);
  }
  const continuations = new Set(beats.filter(beat => beat.pacingParentKey).map(beat => beat.key));
  assert.ok(artPlan(p).filter(item => continuations.has(item.key)).every(item => item.prompt.includes(p.scenes[0].draft)), "complete original source remains in every continuation's art context");
  assert.ok(parts(p).every(part => !part.text));
});

test("speech still carries its original source edit address, so editing retains surrounding authored prose", () => {
  const p = story('A lies: “No.” B watches the door.');
  const line = spoken(p)[0];
  assert.equal(line.para, 0); assert.equal(line.sentence, 0);
  assert.ok(setSentence(p, p.scenes[0].id, line.para, line.sentence, 'A admits it: “Yes.”'));
  assert.match(p.scenes[0].draft, /B watches the door\./);
  assert.ok(spoken(p).some(line => line.text === "Yes."));
  assert.match(renderPages(p).join(""), /data-edit="para" data-from="speech"/);
});

test("corrected mystery dialogue order has stable identities and paced children retain full source data", () => {
  const p = JSON.parse(readFileSync(new URL("../docs/test-stories/the-empty-envelope.mangamation.json", import.meta.url), "utf8"));
  const before = copy(p);
  const beats = chapterBeats(p), originalKeys = ["8psk2o", "4ahjx4", "y769yh", "elgrob", "1tgmm4y", "adu9fw"];
  assert.deepEqual([...new Set(beats.map(beat => beat.pacingParentKey || beat.key))], originalKeys);
  assert.equal(new Set(beats.map(beat => beat.key)).size, beats.length, "each continuation owns a distinct saved-art key");
  for (const beat of beats) {
    if (beat.pacingParentKey) assert.notEqual(beat.key, beat.pacingParentKey, "new framing cannot borrow the old crowded panel's artwork");
    else assert.ok(originalKeys.includes(beat.key), "a panel needing no continuation retains its exact key");
  }
  assert.deepEqual(artPlan(p, { rtl: false }).map(item => item.key), beats.map(beat => beat.key));
  renderPages(p, { rtl: false });
  assert.deepEqual(p, before);
});

test("restoring a previously hidden dialogue ending cannot silently reuse that old empty panel's artwork", () => {
  const p = story('A says, “I found the key.”', "A: I found the key, but it does not fit.");
  const old = copy(p); old.scenes[0].dialogue = ""; // old parser hid this entire extra line
  const previous = artPlan(old), changed = artPlan(p);
  p.assets["asset-prior"] = { name: "Previous panel", data: "data:image/png;base64,AAAA" };
  p.scenes[0].mangaArt = Object.fromEntries(previous.map(item => [item.key, "asset-prior"]));
  const restored = artPlan(p);
  const added = restored.find(item => !previous.some(prior => prior.key === item.key));
  assert.ok(added, "the corrected spoken moment gets a new panel key");
  assert.equal(added.hasArt, false);
  assert.deepEqual(restored.map(item => item.key), changed.map(item => item.key));
});
