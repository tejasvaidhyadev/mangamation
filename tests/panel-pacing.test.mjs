import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { chapterBeats, scenePacingSummary, artPlan, renderScenePanels } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { paceMangaBeat, splitLetteringEntry, letteringWordCount, letteringSentenceCount, PANEL_LETTERING_BUDGET as budget } from "../src/writing/panel-pacing.js";
import { makePNG } from "../scripts/png.mjs";

const characters = text => text.replace(/\s/gu, "");
const baseBeat = (extra = {}) => ({ sceneId: "scene", key: "oldpanel", kind: "two", source: "Original scene context.", text: "",
  cast: ["a", "b"], emotions: {}, dialogue: [], setting: "plain", ...extra });
function checkBudgets(beats) {
  for (const beat of beats) {
    const entries = mangaLetteringEntries(beat);
    assert.ok(entries.length <= budget.entries);
    assert.ok(entries.reduce((n, e) => n + letteringWordCount(e.text), 0) <= budget.words);
    assert.ok(entries.reduce((n, e) => n + letteringSentenceCount(e.text), 0) <= budget.sentences);
    assert.ok(entries.filter(e => e.kind !== "caption").length <= budget.balloons);
    assert.ok(entries.findIndex(e => e.kind === "caption") <= 0, "a later caption cannot move above earlier speech");
    for (const entry of entries) {
      assert.ok(letteringWordCount(entry.text) <= (entry.kind === "caption" ? budget.captionWords : budget.balloonWords));
      assert.ok([...entry.text].length <= (entry.kind === "caption" ? budget.captionChars : budget.balloonChars));
      assert.ok(!entry.text.includes("…"));
    }
  }
}

test("short and visual-only baseline panels keep their saved identities and measured display entries", () => {
  const short = baseBeat({ dialogue: [{ speakerId: "a", lineIndex: 0, text: "Keep the letter safe." }] });
  const before = structuredClone(short), result = paceMangaBeat(short)[0];
  assert.equal(result.key, short.key); assert.equal(result.pacingParentKey, undefined);
  assert.equal(result.pacedLettering[0].text, "Keep the letter safe."); assert.deepEqual(short, before);
  const silent = baseBeat({ visualOnly: true });
  assert.equal(paceMangaBeat(silent)[0].key, silent.key); assert.deepEqual(paceMangaBeat(silent)[0].pacedLettering, []);
});

test("long speech uses extra panels without losing any words, negation, or source/edit address", () => {
  const text = "I cannot promise that the messenger will arrive before sunrise, but I will not leave you here alone. " +
    "If the gate stays closed, follow the river until you reach the bridge; do not trust the red sign. " +
    "I have never forgotten the promise we made together. Keep this final warning safe.";
  const line = { speakerId: "a", lineIndex: 7, text, source: text };
  const beat = baseBeat({ dialogue: [line] }), before = structuredClone(beat);
  const expected = mangaLetteringEntries(beat).map(entry => entry.text).join(" ");
  const paced = paceMangaBeat(beat);
  assert.ok(paced.length > 1); checkBudgets(paced);
  assert.equal(characters(paced.flatMap(b => b.pacedLettering).map(e => e.text).join(" ")), characters(expected));
  assert.ok(paced.every(b => b.key !== beat.key && /^[a-z0-9]{8,16}$/.test(b.key)));
  assert.equal(new Set(paced.map(b => b.key)).size, paced.length);
  for (const [index, child] of paced.entries()) {
    assert.equal(child.pacingParentKey, beat.key); assert.equal(child.pacingIndex, index); assert.equal(child.pacingCount, paced.length);
    assert.equal(child.source, beat.source); assert.equal(child.segments[0], beat);
    assert.equal(mangaLetteringEntries(child), child.pacedLettering);
    for (const entry of child.pacedLettering) { assert.equal(entry.line, line); assert.equal(entry.line.lineIndex, 7); assert.equal(entry.sourceText, text); }
  }
  assert.deepEqual(beat, before, "planning cannot rewrite the authored story");
  assert.deepEqual(paceMangaBeat(beat).map(b => b.key), paced.map(b => b.key), "repeat planning gives stable child identities");
});

test("thoughts, quoted clues, and caption-after-speech keep their kind and source order", () => {
  const first = baseBeat({ paraIndex: 0, sentence: 0, dialogue: [{ speakerId: "a", para: 0, sentence: 0, text: "Wait for me." }] });
  const second = baseBeat({ text: "No one knows the hidden password.", paraIndex: 1, sentence: 0 });
  const third = baseBeat({ paraIndex: 2, sentence: 0, dialogue: [{ speakerId: "b", para: 2, sentence: 0, kind: "thought", text: "I cannot tell her yet." }] });
  const fourth = baseBeat({ paraIndex: 3, sentence: 0, dialogue: [{ kind: "caption", para: 3, sentence: 0, text: "DO NOT OPEN", source: "The sign reads ‘DO NOT OPEN’." }] });
  const parent = baseBeat({ segments: [first, second, third, fourth] }), entries = mangaLetteringEntries(parent);
  const paced = paceMangaBeat(parent); checkBudgets(paced);
  assert.deepEqual(paced.flatMap(b => b.pacedLettering).map(e => [e.kind, e.text]), entries.map(e => [e.kind, e.text]));
  assert.equal(paced[0].pacedLettering[0].kind, "dialogue");
  assert.notEqual(paced[0], paced.find(b => b.pacedLettering.some(e => e.part === second)));
  const thought = paced.flatMap(b => b.pacedLettering).find(e => e.kind === "thought");
  assert.equal(thought.thinkerId, "b"); assert.equal(thought.line.para, 2);
});

test("more than three short sentences acquire extra panels even below the word limit", () => {
  const beat = baseBeat({ dialogue: [{ speakerId: "a", lineIndex: 0, text: "Yes. No. Wait. Run. Stop. Hide. Listen. Go." }] });
  const paced = paceMangaBeat(beat); assert.ok(paced.length >= 3); checkBudgets(paced);
  assert.equal(characters(paced.flatMap(b => b.pacedLettering).map(e => e.text).join(" ")), "Yes.No.Wait.Run.Stop.Hide.Listen.Go.");
});

test("unspaced English and CJK sentence endings obey the same hard three-sentence bound", () => {
  for (const text of ["一。二。三。四。", "One.One.One.One.", "Yes!No!Go!Wait!", "Oui?Non!Vite!Stop!"]) {
    assert.equal(letteringSentenceCount(text), 4);
    const paced = paceMangaBeat(baseBeat({ dialogue: [{ speakerId: "a", lineIndex: 0, text }] }));
    assert.ok(paced.length >= 2); checkBudgets(paced);
    assert.equal(paced.flatMap(b => b.pacedLettering).map(e => e.text).join(""), text);
  }
  assert.equal(letteringSentenceCount("The price is 3.14 dollars."), 1);
});

test("giant words and maximum-length narration retain their endings instead of hitting a hidden pacing cap", () => {
  const word = "W".repeat(2000) + "ENDMARK";
  const chunks = splitLetteringEntry({ kind: "dialogue", text: word });
  assert.equal(chunks.map(e => e.text).join(""), word); assert.ok(chunks.every(e => e.text.length <= 84));
  const text = "no ".repeat(6600) + "FINALWARNING.";
  const beat = baseBeat({ text, source: text, paraIndex: 0, sentence: 0 });
  const paced = paceMangaBeat(beat);
  assert.ok(paced.length > 400, "no arbitrary panel count may discard the remaining source");
  assert.equal(characters(paced.flatMap(b => b.pacedLettering).map(e => e.text).join(" ")), characters(text));
  assert.match(paced.at(-1).pacedLettering.at(-1).text, /FINALWARNING/); checkBudgets(paced);
});

function crowdedProject() {
  const p = figureOneProject(), s = p.scenes[0];
  Object.assign(s, { duration: 1, notes: "Two-shot.", draft: "", dialogue: "A: I cannot promise that we will reach the old bridge before dawn, but I will not leave you behind. " +
    "Remember the green door beside the river, and never follow a stranger through it without me. Keep this final warning safe." });
  return p;
}

test("actual plans, exports, and counts share pacing; unaffected scene keys remain stable", () => {
  const p = figureOneProject(), untouched = chapterBeats(p).filter(b => b.sceneId !== p.scenes[0].id).map(b => b.key);
  const changed = crowdedProject(), before = copy(changed), sceneId = changed.scenes[0].id;
  const beats = chapterBeats(changed), scene = beats.filter(b => b.sceneId === sceneId);
  assert.ok(scene.length > 1); checkBudgets(scene);
  assert.deepEqual(beats.filter(b => b.sceneId !== sceneId).map(b => b.key), untouched);
  assert.deepEqual(artPlan(changed).filter(b => b.sceneId === sceneId).map(b => b.key).sort(), scene.map(b => b.key).sort());
  assert.deepEqual(renderScenePanels(changed, sceneId).map(b => b.key), scene.map(b => b.key));
  assert.deepEqual(scenePacingSummary(changed, sceneId), { baseline: 1, panels: scene.length, extra: scene.length - 1, deleted: 0 });
  assert.deepEqual(changed, before);
});

test("new paced panels do not inherit old combined or legacy passage artwork", () => {
  const p = crowdedProject(), s = p.scenes[0], beats = chapterBeats(p).filter(b => b.sceneId === s.id);
  const data = "data:image/png;base64," + makePNG(2, 2, () => [80, 90, 100]).toString("base64");
  p.assets.saved = { name: "Saved.png", type: "image/png", data };
  s.mangaArt = { [beats[0].pacingParentKey]: "saved" };
  s.panels.push({ caption: beats[0].source, artwork: "saved", artworkStale: false });
  assert.ok(artPlan(p).filter(b => b.sceneId === s.id).every(b => !b.hasArt));
  assert.ok(renderScenePanels(p, s.id).every(panel => !panel.svg.includes("m-generated-panel")));
  s.mangaArt[beats[0].key] = "saved";
  const plan = artPlan(p).filter(b => b.sceneId === s.id);
  assert.equal(plan.filter(b => b.hasArt).length, 1); assert.ok(plan.find(b => b.key === beats[0].key).hasArt);
  assert.equal(s.mangaArt[beats[0].pacingParentKey], "saved", "old artwork is retained, never deleted by planning");
});

test("deleting one child preserves sibling keys; deleting its baseline parent suppresses the entire group", () => {
  const p = crowdedProject(), s = p.scenes[0], original = chapterBeats(p).filter(b => b.sceneId === s.id);
  s.deletedPanelKeys = [original[1].key];
  assert.deepEqual(chapterBeats(p).filter(b => b.sceneId === s.id).map(b => b.key), original.filter((_, i) => i !== 1).map(b => b.key));
  assert.deepEqual(scenePacingSummary(p, s.id), { baseline: 1, panels: original.length - 1, extra: original.length - 1, deleted: 1 });
  s.deletedPanelKeys = [original[0].pacingParentKey];
  assert.equal(chapterBeats(p).filter(b => b.sceneId === s.id).length, 0);
  const all = chapterBeats(p, { includeDeleted: true });
  assert.deepEqual(scenePacingSummary(p, s.id, { beats: all }), { baseline: 1, panels: 0, extra: original.length - 1, deleted: original.length });
});

test("each paced image request retains the full original utterance and identifies its current fragment", () => {
  const p = crowdedProject(), s = p.scenes[0], beats = chapterBeats(p).filter(b => b.sceneId === s.id), plan = artPlan(p).filter(b => b.sceneId === s.id);
  const full = beats[0].dialogue[0].text;
  for (const item of plan) {
    const beat = beats.find(b => b.key === item.key);
    assert.ok(item.prompt.includes(full), "full authored context remains available to the image model");
    for (const entry of beat.pacedLettering) assert.ok(item.prompt.includes(entry.text), "current continuation is distinguished from context");
  }
});


test("standalone dialogue replies cannot be hosted before the lines they answer", () => {
  const p = figureOneProject(), s = p.scenes[0]; p.scenes = [s];
  s.duration = 1; s.notes = "Two-shot.";
  s.draft = "A waits. B looks at the lamp. A opens the door.";
  s.dialogue = "A: Where is the key?\nB: Under the lamp.\nA: Thank you.";
  const spoken = chapterBeats(p).flatMap(b => mangaLetteringEntries(b)).filter(e => e.kind === "dialogue");
  assert.deepEqual(spoken.map(e => e.text), ["Where is the key?", "Under the lamp.", "Thank you."]);
  assert.deepEqual(spoken.map(e => e.line.lineIndex), [0, 1, 2]);
});
