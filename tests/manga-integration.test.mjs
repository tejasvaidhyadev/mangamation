import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject } from "../src/model.js";
import { makePNG } from "../scripts/png.mjs";
import { artPlan, chapterBeats, renderPages, renderScenePanels, renderCover, scenePacingSummary, mangaLetteringLanes, mangaLetteringMinHeight } from "../src/writing/manga-render.js";
import { scenePanelCount, panelGroups } from "../src/writing/panel-count.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { aiRequestFor, drawQueue } from "../src/writing/manga-ai-plan.js";
import { resolveSceneReferences, renderStagingGuide } from "../src/writing/scene-references.js";
import { captureArtworkJob, prepareArtworkRequest, saveArtworkJob, artworkIsCurrent, artworkTarget, findArtworkItem } from "../src/writing/art-job.js";
import { mangaArtworkStatus, mangaRenderKey } from "../src/writing/manga-status.js";
import { deleteMangaPanel, restoreMangaPanels } from "../src/writing/manga-panels.js";

import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
const png = n => "data:image/png;base64," + makePNG(4, 4, () => [n, n, n]).toString("base64");
function fresh() {
  const project = figureOneProject(), scene = project.scenes[0];
  project.personas.find(p => p.id === "pa").name = "Aiko";
  project.personas.find(p => p.id === "pb").name = "Ren";
  project.assets = { "asset-a": { name: "Aiko.png", type: "image/png", data: png(30) },
    "asset-b": { name: "Ren.png", type: "image/png", data: png(60) },
    "asset-setting": { name: "courtyard.png", type: "image/png", data: png(90) } };
  scene.board = { notes: [], images: [
    { id: "ia", asset: "asset-a", caption: "", x: 0, y: 0 },
    { id: "ib", asset: "asset-b", caption: "", x: 0, y: 0 },
    { id: "ibg", asset: "asset-setting", caption: "Courtyard", x: 0, y: 0 },
  ], pos: {} };
  scene.backgroundImage = "ibg";
  scene.strokes = [[[10, 20], [40, 50]]];
  scene.sketchLabels = [{ id: "arch", label: "Stone arch", prompt: "Weathered stones", strokes: [0] }];
  return project;
}
function apiFor(project) {
  const history = [];
  return { project, projectId: "project-a", history, commit(fn) { history.push(copy(this.project)); fn(); return true; } };
}
const asset = () => ({ name: "panel.png", type: "image/png", data: png(150) });
const itemFor = (project, sceneId = project.scenes[0].id) => artPlan(project, { rtl: false }).find(item => item.sceneId === sceneId && item.cast.length > 1);

test("two character assignments, setting, and labelled placement/sketch guide fit four references", async () => {
  const p = fresh(), scene = p.scenes[0], plan = artPlan(p, { rtl: false }), item = itemFor(p);
  const refs = resolveSceneReferences(p, scene);
  assert.deepEqual(refs.characters.map(ref => ref.personaId), ["pa", "pb"]);
  const job = captureArtworkJob(p, plan, item, { model: "test", quality: "high" });
  assert.equal(job.request.references.length, 4);
  assert.equal(job.request.references[0].data, p.assets["asset-setting"].data);
  assert.ok(job.request.references.some(ref => ref.data === p.assets["asset-a"].data));
  assert.ok(job.request.references.some(ref => ref.data === p.assets["asset-b"].data));
  assert.match(job.request.prompt, /Sketch 1: Stone arch · Direction: Weathered stones/);
  const guide = job.request.references.find(ref => ref.role === "sketch").data;
  assert.match(guide, /Aiko/); assert.match(guide, /Ren/); assert.match(guide, /nearer the camera/);
  assert.match(guide, /Author’s action sketch/);
  assert.match(guide, />1<\/text>/);
  const prepared = await prepareArtworkRequest(job, { rasterize: async svg => { assert.equal(svg, guide); return png(190); } });
  assert.equal(prepared.body.references.length, 4);
  assert.deepEqual(prepared.body.references, prepared.sent.references.map(ref => ref.data));
  assert.equal(prepared.body.prompt, job.request.prompt);
});

test("background pointer wins a character filename; legacy setting assets and Board only remain coherent", () => {
  const p = fresh(), s = p.scenes[0];
  s.backgroundImage = "ia";
  let refs = resolveSceneReferences(p, s);
  assert.equal(refs.assignments.find(ref => ref.imageId === "ia").kind, "setting");
  assert.ok(!refs.characters.some(ref => ref.assetId === "asset-a"));
  delete s.backgroundImage; s.settingImage = "asset-setting";
  s.board.images[0].referenceOnly = true;
  refs = resolveSceneReferences(p, s);
  assert.equal(refs.setting.assetId, "asset-setting");
  assert.ok(!refs.characters.some(ref => ref.personaId === "pa"));
  const request = aiRequestFor(p, artPlan(p), itemFor(p));
  assert.ok(!request.references.some(ref => ref.data === p.assets["asset-a"].data));
});

test("ambiguous names are not assigned arbitrarily; explicit assignments win", () => {
  const p = fresh(), s = p.scenes[0];
  p.assets["asset-a"].name = "Aiko and Ren.png";
  let refs = resolveSceneReferences(p, s);
  assert.equal(refs.assignments.find(ref => ref.imageId === "ia").kind, "ambiguous");
  s.board.images[0].link = { kind: "persona", id: "pa" };
  refs = resolveSceneReferences(p, s);
  assert.equal(refs.characters.find(ref => ref.personaId === "pa").assetId, "asset-a");
});

test("results reject every changed effective input and a changed project", () => {
  const edits = [
    p => { p.scenes[0].placements[0].y += 9; },
    p => { p.scenes[0].placements[0].scale += 0.2; },
    p => { p.scenes[0].strokes[0][0][0] += 4; },
    p => { p.scenes[0].sketchLabels[0].prompt = "A steel arch"; },
    p => { p.scenes[0].settingDescription = "A rainy courtyard"; },
    p => { p.scenes[0].board.images[0].caption = "Aiko in a cloak"; },
    p => { p.assets["asset-a"].data = png(100); },
    p => { p.scenes[0].board.notes.push({ id: "note", kind: "prop", text: "A blue lantern" }); },
  ];
  for (const edit of edits) {
    const p = fresh(), api = apiFor(p), item = itemFor(p);
    const job = captureArtworkJob(p, artPlan(p, { rtl: false }), item);
    edit(p);
    assert.throws(() => saveArtworkJob(api, "project-a", job, asset()), /changed/);
    assert.equal(api.history.length, 0);
  }
  const p = fresh(), api = apiFor(p), job = captureArtworkJob(p, artPlan(p, { rtl: false }), itemFor(p));
  api.projectId = "project-b";
  assert.throws(() => saveArtworkJob(api, "project-a", job, asset()), /project changed/);
});

test("result is checked again after commit flushes pending text", () => {
  const p = fresh(), api = apiFor(p), job = captureArtworkJob(p, artPlan(p, { rtl: false }), itemFor(p));
  api.commit = fn => { p.scenes[0].settingDescription = "Edited before commit"; fn(); return true; };
  assert.throws(() => saveArtworkJob(api, "project-a", job, asset()), /changed/);
  assert.ok(!p.scenes[0].mangaArt?.[job.key]);
});

test("saving to a scene-qualified target preserves another scene with the same key", () => {
  const p = fresh(), original = p.scenes[0];
  const duplicate = { ...copy(original), id: "duplicate", start: 100, title: "Another scene" };
  p.scenes.push(duplicate);
  const api = apiFor(p), plan = artPlan(p, { rtl: false });
  const first = plan.find(item => item.sceneId === original.id);
  const second = plan.find(item => item.sceneId === duplicate.id && item.key === first.key);
  assert.ok(second);
  assert.equal(findArtworkItem(plan, artworkTarget(second)), second);
  const before = copy(original);
  const job = captureArtworkJob(p, plan, second);
  saveArtworkJob(api, "project-a", job, asset());
  assert.deepEqual(original, before);
  assert.ok(duplicate.mangaArt[second.key]);
  assert.equal(api.history.length, 1);
});

test("generated status persists, changes become outdated, cache tracks assignments and guide changes", () => {
  const p = fresh(), api = apiFor(p), plan = artPlan(p, { rtl: false }), item = itemFor(p);
  const job = captureArtworkJob(p, plan, item);
  saveArtworkJob(api, "project-a", job, asset());
  assert.ok(artworkIsCurrent(p, artPlan(p, { rtl: false }), item));
  const restored = validateProject(copy(p));
  assert.ok(artworkIsCurrent(restored, artPlan(restored, { rtl: false }), item));
  const previousKey = mangaRenderKey(p);
  p.scenes[0].placements[0].y += 3;
  const status = mangaArtworkStatus(p);
  assert.equal(status.items.find(entry => entry.sceneId === item.sceneId && entry.key === item.key).outdated, true);
  assert.ok(drawQueue(status.items).some(entry => entry.sceneId === item.sceneId && entry.key === item.key));
  assert.notEqual(mangaRenderKey(p), previousKey);
  assert.ok(renderPages(p).join("").includes(asset().data), "outdated art remains available until rebuilt");
});

test("panel deletion preserves writing, isolates equal scenes, rejects a pending image, and can restore", () => {
  const p = fresh(), scene = p.scenes[0], item = itemFor(p), api = apiFor(p);
  const other = { ...copy(scene), id: "same-text", start: 100 };
  p.scenes.push(other);
  const job = captureArtworkJob(p, artPlan(p, { rtl: false }), item);
  const draft = scene.draft;
  deleteMangaPanel(p, artworkTarget(item));
  assert.equal(scene.draft, draft);
  assert.ok(!artPlan(p).some(entry => entry.sceneId === scene.id && entry.key === item.key));
  assert.ok(artPlan(p).some(entry => entry.sceneId === other.id && entry.key === item.key));
  assert.throws(() => saveArtworkJob(api, "project-a", job, asset()), /changed/);
  const restored = validateProject(copy(p));
  assert.deepEqual(restored.scenes[0].deletedPanelKeys, [item.key]);
  for (const beat of chapterBeats(p)) if (beat.sceneId === scene.id) deleteMangaPanel(p, artworkTarget(beat));
  assert.ok(!artPlan(p).some(entry => entry.sceneId === scene.id));
  restoreMangaPanels(p);
  assert.ok(artPlan(p).some(entry => entry.sceneId === scene.id && entry.key === item.key));
});

test("duration sets the baseline and all output paths include the same extra panels", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene];
  const original = scene.draft;
  for (const [duration, expected] of [[10, 10], [2.5, 3], [0.25, 1], [100, 100]]) {
    scene.duration = duration;
    assert.equal(scenePanelCount(scene), expected);
    for (const draft of [original, original + "\n\nA bell rings.\n\nClouds pass.\n\nFootsteps approach.", "A bell rings.", ""]) {
      scene.draft = draft;
      const beats = chapterBeats(p), plan = artPlan(p);
      assert.ok(beats.length >= expected);
      assert.equal(beats.length, scenePacingSummary(p).panels);
      assert.equal(plan.length, beats.length);
      assert.equal(renderScenePanels(p, scene.id).length, beats.length);
      const count = html => (html.match(/ data-beat="(?!cover")/g) || []).length;
      assert.equal(count(renderPages(p, { art: false }).join("")), beats.length);
      assert.equal(count(renderPages(p, { art: true }).join("")), beats.length);
      assert.equal(count(mangaHTML(p)), beats.length);
      assert.equal((mangaHTML(p).match(/data-beat="cover"/g) || []).length, 1);
      assert.deepEqual(plan.map(item => item.key).sort(), beats.map(item => item.key).sort());
    }
  }
});

test("grouping preserves every authored caption and dialogue once, with source addresses and chronology", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene];
  scene.draft = "Aiko remembers the door.\n\nRen knows the secret.\n\nAiko offers a seat.\n\nRen smiles because he trusts Aiko.";
  scene.dialogue = "Aiko: Welcome home.\nRen: I am glad to be here.";
  scene.notes = "";
  const content = () => [...new Set(chapterBeats(p).flatMap(beat => beat.segments || [beat]))].filter(beat => !beat.visualOnly)
    .map(beat => [beat.text, beat.paraIndex, beat.sentence, beat.dialogue]);
  scene.duration = 100;
  const original = content();
  scene.duration = 1;
  assert.deepEqual(content(), original);
  const page = renderPages(p).join("");
  for (let index = 0; index < 4; index++) assert.match(page, new RegExp(`data-edit="para" data-scene="${scene.id}" data-index="${index}" data-sentence="0"`));
  scene.duration = 10;
  assert.deepEqual(content(), original, "extra panels are silent and never repeat dialogue");
  assert.ok(chapterBeats(p).filter(beat => beat.visualOnly).every(beat => !beat.text && !beat.dialogue.length));
});

test("retiming changes only the chosen scene count; deletion remains an explicit count exception", () => {
  const p = fresh(), first = p.scenes[0], other = p.scenes[1];
  const originalOther = chapterBeats(p).filter(beat => beat.sceneId === other.id);
  first.duration = 10;
  const beats = chapterBeats(p);
  assert.equal(beats.filter(beat => beat.sceneId === first.id).length, 10);
  assert.deepEqual(beats.filter(beat => beat.sceneId === other.id), originalOther);
  deleteMangaPanel(p, artworkTarget(beats.find(beat => beat.sceneId === first.id)));
  assert.equal(chapterBeats(p).filter(beat => beat.sceneId === first.id).length, 9);
  restoreMangaPanels(p);
  assert.equal(chapterBeats(p).filter(beat => beat.sceneId === first.id).length, 10);
  assert.deepEqual(panelGroups(["one", "two", "three", "four"], { duration: 2 }).flat(), ["one", "two", "three", "four"]);
});

test("required reference overflow is blocked before rasterization, while inspection can explain it", async () => {
  const p = fresh(), job = captureArtworkJob(p, artPlan(p), itemFor(p));
  job.request.omittedReferences = [{ role: "character", label: "Design of a third character", data: png(220), required: true }];
  let calls = 0;
  const rasterize = async () => { calls++; return png(200); };
  await assert.rejects(prepareArtworkRequest(job, { rasterize }), /four visual references/);
  assert.equal(calls, 0);
  const preview = await prepareArtworkRequest(job, { rasterize, preview: true });
  assert.equal(preview.sent.omittedReferences[0].label, "Design of a third character");
  assert.ok(preview.sent.references.length <= 4);
});

test("oversized image prompts stop before rasterization and remain complete in the inspector", async () => {
  const p = fresh(), job = captureArtworkJob(p, artPlan(p), itemFor(p));
  job.request.prompt = "A".repeat(8001) + " ENDMARK";
  job.request.promptOverflow = { characters: job.request.prompt.length, limit: 8000 };
  let calls = 0;
  const rasterize = async () => { calls++; return png(200); };
  await assert.rejects(prepareArtworkRequest(job, { rasterize }), /8,000-character.*Nothing was sent/);
  assert.equal(calls, 0);
  const preview = await prepareArtworkRequest(job, { rasterize, preview: true });
  assert.equal(preview.sent.prompt, job.request.prompt);
  assert.equal(preview.body.prompt, job.request.prompt);
  assert.ok(preview.sent.prompt.endsWith("ENDMARK"));
});

test("dense one-panel lettering measures every block and fits without overlap or omitted lines", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 1; scene.notes = "";
  scene.draft = Array.from({ length: 20 }, (_, index) => `Aiko studies lantern${index} beside the old stone doorway.`).join("\n\n");
  scene.dialogue = Array.from({ length: 20 }, (_, index) => `Ren: Remember promise${index} when we return.`).join("\n");
  const beats = chapterBeats(p);
  assert.ok(beats.length > 1, "crowded text uses extra panels instead of smaller fonts");
  for (const beat of beats) {
    const layout = mangaLetteringLanes(beat, 500, { personas: p.personas });
    assert.ok(layout.height <= mangaLetteringMinHeight(beat, 500, { personas: p.personas }) * .30);
    assert.ok([...layout.top.blocks, ...layout.bottom.blocks].every(block => block.size === 14));
  }
  const rendered = renderPages(p).join("");
  assert.match(rendered, /m-outside-lettering/);
  for (let index = 0; index < 20; index++) {
    assert.ok(rendered.includes(`lantern${index}`));
    assert.ok(rendered.includes(`PROMISE${index}`));
  }
  assert.ok(chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat)).every(entry => !entry.text.includes("…")));
});

test("a single long caption or balloon also preserves its final words", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 2; scene.notes = "";
  scene.draft = Array(300).fill("quietly").join(" ") + " TAILMARK.";
  scene.dialogue = "";
  let rendered = renderPages(p).join("");
  assert.ok(rendered.includes("TAILMARK"));
  assert.ok(chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat)).every(entry => !entry.text.includes("…")));
  scene.draft = "Ren waits.";
  scene.dialogue = "Ren: " + Array(300).fill("patiently").join(" ") + " FINALPROMISE.";
  rendered = renderPages(p).join("");
  assert.ok(rendered.includes("FINALPROMISE"));
  assert.ok(chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat)).every(entry => !entry.text.includes("…")));
});

test("an empty scene cast never borrows graph characters for panels, cover, or image references", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 10; scene.cast = []; scene.placements = [];
  scene.draft = ""; scene.dialogue = ""; scene.notes = ""; scene.action = "";
  scene.strokes = []; scene.sketchLabels = [];
  scene.board.images.find(image => image.id === "ia").caption = "Aiko drawing";
  scene.board.images.find(image => image.id === "ib").caption = "Ren drawing";
  const beats = chapterBeats(p), plan = artPlan(p);
  assert.equal(beats.length, 10);
  assert.ok(beats.every(beat => beat.kind === "setting" && beat.cast.length === 0));
  assert.ok(plan.every(item => item.main === null && item.cast.length === 0));
  for (const item of plan) {
    const job = captureArtworkJob(p, plan, item);
    assert.doesNotMatch(job.request.prompt, /Aiko|Ren|Characters \(keep/);
    assert.ok(!job.request.references.some(reference => reference.role === "character" || [png(30), png(60)].includes(reference.data)));
    assert.match(job.request.prompt, /no people/);
  }
  assert.doesNotMatch(renderCover(p), /Aiko|Ren/);
  const noGraphPeople = copy(p);
  noGraphPeople.personas = [];
  noGraphPeople.nets.forEach(net => { net.personaIds = []; net.relations = []; });
  assert.deepEqual(renderPages(p), renderPages(noGraphPeople), "graph-only characters do not affect built-in drawing");
  scene.cast = ["pa"];
  assert.ok(chapterBeats(p).every(beat => beat.cast.join() === "pa"));
  assert.match(renderCover(p), /Aiko/);
  assert.doesNotMatch(renderCover(p), /Ren/);
});

test("without a selected cast only explicitly named active characters can enter authored panels", () => {
  const p = fresh(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 4; scene.cast = []; scene.placements = [];
  scene.draft = "Aiko waits beside the gate.\n\nSomeone leaves the courtyard.";
  scene.dialogue = "An unnamed voice speaks."; scene.notes = "Close-up.";
  let beats = chapterBeats(p);
  assert.ok(beats.some(beat => beat.cast.includes("pa")));
  assert.ok(beats.every(beat => beat.cast.every(id => id === "pa")));
  assert.ok(beats.filter(beat => !beat.cast.length).every(beat => beat.kind === "setting"));
  p.personas.push({ ...p.personas[0], id: "inactive", name: "Mina" });
  scene.draft = "Mina watches the gate."; scene.dialogue = "Mina: Wait.";
  beats = chapterBeats(p);
  assert.ok(beats.every(beat => beat.cast.length === 0));
  assert.ok(beats.every(beat => beat.dialogue.every(line => !line.speakerId)));
});
