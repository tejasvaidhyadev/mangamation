import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { activeNet, validateProject } from "../src/model.js";
import { isNonhumanPersona } from "../src/writing/character-form.js";
import { chapterBeats, layoutPages, mangaBuildPlan } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { preflightMangaBuild, previewMangaBuildRequests } from "../src/writing/manga-build-plan.js";
import { syncPending } from "../src/writing/writing-sync.js";

const fixture = () => JSON.parse(readFileSync(new URL("../docs/test-stories/mind-the-gulf-reference-demo.mangamation.json", import.meta.url), "utf8"));
const letters = (project, sceneId) => chapterBeats(project)
  .filter(beat => !sceneId || beat.sceneId === sceneId)
  .flatMap(beat => mangaLetteringEntries(beat, { personas: project.personas }));

// SHA-256 of the seven original files in the supplied Mangamation-references.zip.
// The portable fixture must not need that archive, a local /tmp path, or a network.
const imageHashes = {
  "classroom.jpg": "46944eedebf41bab4d96edc2a331970c7aa4dccb5d950b7add7b4bdc38afe41f",
  "gulf-sign.png": "55fc741ca0eb1885caa465466fb72e52502d8f1a77f90b16bfe217767eb7fb7a",
  "lab.jpg": "6146791c745b4e6d3f7ec760e65189809d996136ce69212d49da73c02a03d1b5",
  "metro-car.jpg": "dbec62eac7d7d1f4437221a444cf4ca770e88c8194de88d6ab9f02b0b138853f",
  "platform-wide.jpg": "5271bf8795f70355fec4006a8ecde933fa1ff7ebed536b534e45dd2b9d69538c",
  "promptzilla.png": "9fdbc6879315bf083ea09da8fdbe7737cc269d92faef9d6eaa72b4c58a827ab2",
  "udem-station.jpg": "c9e318676586a7820b910cd3c956f5b86220b13ea3339f46ea5428dd160542c2",
};

test("the reference demo imports intact with five editable scenes and the supplied cast", () => {
  const raw = fixture(), p = validateProject(raw, { restoreSuggestions: true });
  assert.deepEqual(p, raw, "import must not silently drop source content or reference assignments");
  assert.equal(p.title, "Mind the Gulf — Reference demo");
  assert.deepEqual(p.personas.map(person => person.name), ["Mia", "Kai", "Promptzilla", "Professor Masson"]);
  assert.deepEqual(p.scenes.map(scene => [scene.title, scene.start, scene.duration]), [
    ["8:41 · The lab", 0, 1],
    ["8:48 · Stuck in the tunnel", 1, 1],
    ["The passenger with the coffee", 2, 1],
    ["8:58 · Université-de-Montréal", 3, 1],
    ["9:00 · The classroom", 4, 1],
  ]);
  const fullCast = p.personas.map(person => person.id);
  for (const [index, scene] of p.scenes.entries()) {
    assert.deepEqual(scene.cast, index < 2 ? fullCast.filter(id => id !== "masson") : fullCast);
    assert.deepEqual(scene.placements.map(placement => placement.id), scene.cast);
    assert.ok(scene.cast.every(id => activeNet(p, scene.start).personaIds.includes(id)));
    assert.ok(scene.action.length > 100 && scene.dialogue && scene.notes.includes("then"));
  }
  for (const person of p.personas) assert.match(person.role, /Voice:/, "the supplied character voices remain available to writing");
  assert.equal(isNonhumanPersona(p.personas.find(person => person.id === "promptzilla")), true);
  assert.ok(p.personas.filter(person => person.id !== "promptzilla").every(person => !isNonhumanPersona(person)));
  assert.ok(p.scenes.every(scene => scene.board.notes.every(note => !note.id.startsWith("reference-voice-"))), "voice guidance belongs to persona roles, without extra cards on the supplied boards");
});

test("the completed demo opens reviewed, while later authoring edits still require Sync", () => {
  const p = validateProject(fixture(), { restoreSuggestions: true });
  assert.deepEqual(syncPending(p), { graph: 0, paragraphs: 0, writing: 0, count: 0 });
  assert.ok(p.scenes.every(scene => scene.sync.ready && scene.sync.draft === scene.draft && scene.sync.dialogue === scene.dialogue));
  const changed = structuredClone(p);
  changed.scenes[2].action += " Kai steps beside Mia.";
  assert.ok(syncPending(changed).graph > 0, "the settled example is a baseline, not an exemption from future synchronization");
  assert.equal(syncPending(p).count, 0, "checking an edited copy cannot change the pristine demo");
});

test("four relation nets retain direction changes and the shared Scene 3/4 boundary", () => {
  const p = fixture();
  assert.deepEqual(p.nets.map(net => net.time), [0, 1, 2, 4]);
  const expected = [
    [["mia", "kai", "Rivals"], ["kai", "promptzilla", "Friends"], ["masson", "mia", "Unknown"], ["masson", "kai", "Unknown"], ["masson", "promptzilla", "Rivals"]],
    [["mia", "kai", "Allies"], ["promptzilla", "kai", "Betrays"], ["masson", "mia", "Unknown"], ["masson", "kai", "Unknown"], ["masson", "promptzilla", "Rivals"]],
    [["mia", "kai", "Allies"], ["kai", "promptzilla", "Distrust"], ["masson", "mia", "Protects"], ["masson", "kai", "Protects"], ["masson", "promptzilla", "Rivals"]],
    [["mia", "kai", "Friends"], ["kai", "promptzilla", "Distrust"], ["masson", "mia", "Mentor"], ["masson", "kai", "Mentor"], ["masson", "promptzilla", "Mentor"]],
  ];
  for (const [index, net] of p.nets.entries()) {
    assert.deepEqual(net.personaIds, p.personas.map(person => person.id));
    assert.deepEqual(net.relations.map(({ from, to, label }) => [from, to, label]), expected[index]);
  }
  assert.equal(activeNet(p, 1.999).id, p.nets[1].id);
  assert.equal(activeNet(p, p.scenes[2].start).id, p.nets[2].id);
  assert.equal(activeNet(p, p.scenes[3].start).id, p.nets[2].id);
  assert.equal(activeNet(p, 3.999).id, p.nets[2].id);
  assert.equal(activeNet(p, p.scenes[4].start).id, p.nets[3].id);
  const beforeLiveInsertion = { ...p, nets: p.nets.filter(net => net.time !== 2) };
  for (const scene of p.scenes.slice(2, 4))
    assert.equal(activeNet(beforeLiveInsertion, scene.start).id, p.nets[1].id, "inserting the net at 2 updates both scenes, with no extra net at 3");
});

test("all seven source images are embedded unchanged, including the transparent monster sketch", () => {
  const assets = Object.values(fixture().assets);
  assert.deepEqual(assets.map(asset => asset.name).sort(), Object.keys(imageHashes).sort());
  for (const asset of assets) {
    const mime = asset.name.endsWith(".png") ? "png" : "jpeg";
    assert.ok(asset.data.startsWith(`data:image/${mime};base64,`), asset.name);
    const bytes = Buffer.from(asset.data.split(",")[1], "base64");
    assert.equal(createHash("sha256").update(bytes).digest("hex"), imageHashes[asset.name], asset.name);
  }
  assert.ok(assets.reduce((bytes, asset) => bytes + asset.data.length, 0) < 30_000_000);
});

test("Promptzilla is pinned in every scene while place and sign images stay out of model requests", () => {
  const p = fixture(), monster = Object.values(p.assets).find(asset => asset.name === "promptzilla.png").data;
  const privateImages = new Set(Object.values(p.assets).filter(asset => asset.name !== "promptzilla.png").map(asset => asset.data));
  for (const scene of p.scenes) {
    const assigned = scene.board.images.filter(image => image.link?.kind === "persona");
    assert.equal(assigned.length, 1);
    assert.deepEqual(assigned[0].link, { kind: "persona", id: "promptzilla" });
    assert.equal(p.assets[assigned[0].asset].data, monster);
    assert.ok(!assigned[0].referenceOnly);
    for (const image of scene.board.images.filter(image => image !== assigned[0])) {
      assert.equal(image.referenceOnly, true, `${image.caption} is explicitly Board only`);
      assert.equal(image.link, null);
    }
    assert.ok(scene.board.notes.some(note => note.kind === "place" && note.link?.kind === "card" && note.link.id === "background"), "the authored place description still reaches generation");
  }
  const requests = previewMangaBuildRequests(p, mangaBuildPlan(p, { rtl: false }), { scope: "all" });
  for (const { item, job } of requests) {
    assert.ok(job.request.references.every(reference => !privateImages.has(reference.data)), item.label);
    if (item.cast.includes("promptzilla"))
      assert.ok(job.request.references.some(reference => reference.data === monster), `${item.label} uses the actual assigned drawing`);
  }
});

test("announcements and written jokes stay captions, and every spoken line appears once in order", () => {
  const p = fixture(), entries = letters(p);
  for (const literal of ["PA announcement: Attention.", "Service on the Blue line is temporarily interrupted.", "The sign reads: MIND THE GULF OF EXECUTION.", "At 9:00, the projector displays: No signal."]) {
    const matches = entries.filter(entry => entry.text === literal);
    assert.equal(matches.length, 1, literal);
    assert.equal(matches[0].kind, "caption", `${literal} must not be assigned to Mia or another character`);
  }
  for (const scene of p.scenes) {
    const expected = scene.dialogue.split("\n").map(line => {
      const colon = line.indexOf(":"), name = line.slice(0, colon);
      return [p.personas.find(person => person.name === name).id, line.slice(colon + 1).trim()];
    });
    const actual = letters(p, scene.id).filter(entry => entry.kind === "dialogue")
      .map(entry => [entry.line.speakerId, entry.text]);
    assert.deepEqual(actual, expected, `${scene.title}: draft quotes and the Dialogue card represent the same utterances`);
  }
  assert.equal(entries.at(-1).text, "Good. Next time… fewer buttons.");
  assert.equal(entries.at(-1).line.speakerId, "masson");
});

test("the complete reference demo plans every panel and cover without losing required identities", () => {
  const p = fixture(), before = structuredClone(p), beats = chapterBeats(p);
  const keys = beats.map(beat => `${beat.sceneId}:${beat.key}`);
  assert.equal(new Set(keys).size, keys.length);
  const pages = layoutPages(beats, { rtl: false, personas: p.personas });
  assert.deepEqual(pages.flatMap(page => page.cells.map(cell => `${cell.beat.sceneId}:${cell.beat.key}`)), keys);
  assert.ok(beats.some(beat => beat.cast.length === 4), "the fixture retains the full four-character shots");
  const plan = mangaBuildPlan(p, { rtl: false });
  assert.equal(plan.length, 42, "41 paced panels and the independent cover are planned");
  assert.equal(plan.length, beats.length + 1);
  const requests = previewMangaBuildRequests(p, plan, { scope: "all" });
  assert.equal(preflightMangaBuild(p, plan, { scope: "all" }).length, plan.length);
  for (const { item, job } of requests) {
    assert.ok(job.request.references.filter(ref => ref.role !== "sketch").length <= 4, item.label);
    assert.ok(job.request.references.filter(ref => ref.role === "sketch").length <= 1, item.label);
    assert.ok(job.request.references.length <= (item.kind === "cover" ? 4 : 5), item.label);
    assert.equal(job.request.promptOverflow, null, item.label);
    assert.deepEqual(job.request.referenceIssues, [], item.label);
    assert.ok(!job.request.omittedReferences.some(reference => reference.required), item.label);
  }
  assert.deepEqual(p, before, "planning does not mutate the editable source or reference assignments");
});
