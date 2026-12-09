import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateProject, activeNet } from "../src/model.js";
import { chapterBeats, layoutPages, renderPages, mangaBuildPlan } from "../src/writing/manga-render.js";
import { previewMangaBuildRequests, preflightMangaBuild } from "../src/writing/manga-build-plan.js";
import { scenePanelCount } from "../src/writing/panel-count.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";

const fixture = () => JSON.parse(readFileSync(new URL("../docs/test-stories/mind-the-gulf.mangamation.json", import.meta.url), "utf8"));
const relation = (p, time, from, to) => activeNet(p, time).relations.find(r => r.from === from && r.to === to)?.label;

test("Mind the Gulf imports as an editable story with the requested jokes and changing relationships", () => {
  const raw = fixture(), p = validateProject(raw);
  assert.equal(p.title, "Mind the Gulf (of Execution)");
  assert.deepEqual(p.personas.map(person => person.name), ["Kai", "Mia", "Professor Masson", "Promptzilla"]);
  assert.deepEqual(p.scenes.map(scene => scene.draft), raw.scenes.map(scene => scene.draft), "import never rewrites the example");
  const writing = p.scenes.map(scene => `${scene.draft}\n${scene.dialogue}`).join("\n");
  for (const words of ["8:41", "9:00", "Make the button a bit bigger", "Great question! Here are 14 bigger buttons", "600-word", "PLEASE STOP", "Don’t describe it. Point at it", "Université-de-Montréal", "MIND THE GULF OF EXECUTION", "summarize the gap", "No signal", "Show it on the board", "fewer buttons"])
    assert.ok(writing.includes(words), `the writing preserves ${words}`);
  assert.equal(relation(p, 0, "kai", "mia"), "Rivals");
  assert.equal(relation(p, 0, "kai", "promptzilla"), "Trusts");
  assert.equal(relation(p, 2, "kai", "promptzilla"), "Betrayed by");
  assert.equal(relation(p, 0, "masson", "kai"), "Stranger");
  assert.equal(relation(p, 5, "masson", "kai"), "Protector");
  assert.equal(relation(p, 11, "kai", "mia"), "Friends");
  for (const student of ["kai", "mia", "promptzilla"]) assert.equal(relation(p, 11, "masson", student), "Mentor");
  for (const scene of p.scenes) {
    assert.ok(scene.cast.every(id => activeNet(p, scene.start).personaIds.includes(id)));
    assert.ok(scene.settingDescription?.length > 30 && scene.notes.length > 30, "scenes have specific settings and framing");
  }
});

test("the example keeps timeline panel counts, ordered unique panels and a buildable full book", () => {
  const p = validateProject(fixture()), before = structuredClone(p), beats = chapterBeats(p);
  for (const scene of p.scenes) assert.ok(beats.filter(beat => beat.sceneId === scene.id).length >= scenePanelCount(scene));
  const keys = beats.map(beat => `${beat.sceneId}:${beat.key}`);
  assert.equal(new Set(keys).size, keys.length);
  const pages = layoutPages(beats, { rtl: false, personas: p.personas });
  assert.deepEqual(pages.flatMap(page => page.cells.map(cell => `${cell.beat.sceneId}:${cell.beat.key}`)), keys);
  const plan = mangaBuildPlan(p, { rtl: false });
  assert.equal(plan.length, beats.length + 1, "every panel plus one cover is queued");
  assert.equal(preflightMangaBuild(p, plan, { scope: "all" }).length, plan.length);
  for (const { item, job } of previewMangaBuildRequests(p, plan, { scope: "all" })) {
    assert.ok(job.request.references.filter(ref => ref.role !== "sketch").length <= 4);
    assert.ok(job.request.references.length <= (item.kind === "cover" ? 4 : 5));
    assert.equal(job.request.promptOverflow, null, item.label);
    assert.deepEqual(job.request.referenceIssues, [], item.label);
    assert.ok(!job.request.omittedReferences.some(reference => reference.required), item.label);
    if (item.kind !== "cover") assert.ok(item.cast.length <= 3, "shots leave room for each identity and the staging guide");
  }
  const svg = renderPages(p, { rtl: false, art: false }).join("");
  assert.doesNotMatch(svg, /NaN|undefined/);
  assert.deepEqual(p, before, "planning and rendering do not mutate the saved story");
});

test("written jokes remain captions and the classroom command precedes the reveal without duplication", () => {
  const p = validateProject(fixture());
  const entries = chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas }));
  for (const literal of ["PLEASE STOP", "No signal", "MIND THE GULF OF EXECUTION"]) {
    const match = entries.filter(entry => entry.text.includes(literal));
    assert.equal(match.length, 1, literal);
    assert.equal(match[0].kind, "caption", `${literal} is written, not spoken`);
  }
  const commands = entries.filter(entry => entry.text === "Show it on the board.");
  assert.equal(commands.length, 1, "matching draft and Dialogue card do not duplicate the same line");
  assert.equal(commands[0].line.speakerId, "masson");
  assert.ok(entries.indexOf(commands[0]) < entries.findIndex(entry => /whiteboard becomes manga/.test(entry.text)));
  assert.equal(entries.at(-1).line.speakerId, "masson");
  assert.equal(entries.at(-1).text, "Good. Next time… fewer buttons.");
});
