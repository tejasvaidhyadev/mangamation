import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject } from "../src/model.js";
import { makePNG } from "../scripts/png.mjs";
import { artPlan, mangaBuildPlan, renderCover, renderPages } from "../src/writing/manga-render.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { drawQueue, drawSummary } from "../src/writing/manga-ai-plan.js";
import { expandMangaBuildTargets } from "../src/writing/manga-build-plan.js";
import { mangaArtworkStatus, mangaRenderKey } from "../src/writing/manga-status.js";
import { artworkTarget, targetKey, findArtworkItem, captureArtworkJob, prepareArtworkRequest, saveArtworkJob, artworkIsCurrent, useBuiltinCover } from "../src/writing/art-job.js";

const png = n => "data:image/png;base64," + makePNG(3, 3, () => [n, 80, 90]).toString("base64");
const image = n => ({ name: `image-${n}.png`, type: "image/png", data: png(n) });
function fresh() {
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 10;
  return p;
}
function apiFor(project) {
  return { project, projectId: "book-a", history: [], commit(fn) { this.history.push(copy(this.project)); fn(); return true; } };
}
const cover = project => mangaBuildPlan(project).find(item => item.kind === "cover");
function save(api, target, n = 150) {
  const plan = mangaBuildPlan(api.project), item = findArtworkItem(plan, target);
  const job = captureArtworkJob(api.project, plan, item);
  saveArtworkJob(api, api.projectId, job, image(n));
  return job;
}

test("a ten-unit scene stays ten panels and all/missing builds include one separate cover", () => {
  const p = fresh(), panels = artPlan(p), items = mangaBuildPlan(p);
  assert.equal(panels.length, 10); assert.equal(items.length, 11);
  assert.equal(items.at(-1).kind, "cover", "cover follows panels so it can reuse their character identities");
  assert.equal(drawQueue(items, "all").length, 11);
  assert.equal(drawQueue(items, "missing").length, 11);
  assert.equal(drawQueue(items, "scene", p.scenes[0].id).length, 10);
  assert.deepEqual(drawQueue(items, "cover").map(artworkTarget), [{ sceneId: null, key: "cover" }]);
  const scoped = expandMangaBuildTargets(p, items, { targets: drawQueue(items, "scene", p.scenes[0].id), scope: "scene" });
  assert.ok(scoped.every(item => item.sceneId === p.scenes[0].id));
  assert.deepEqual(expandMangaBuildTargets(p, items, { targets: drawQueue(items, "cover"), scope: "cover" }), [{ sceneId: null, key: "cover" }]);
  assert.match(drawSummary(11, "medium", 0, 1), /1 cover \+ 10 panels/);
  assert.equal(mangaArtworkStatus(p).panelCount, 10);
  assert.match(mangaArtworkStatus(p).text, /Cover not generated/);
});

test("cover requests preserve assigned character identities and exact inspected image order", async () => {
  const p = fresh(), scene = p.scenes[0];
  p.assets.a = image(20); p.assets.b = image(40); p.assets.setting = image(60);
  scene.settingImage = "setting";
  scene.board = { notes: [], pos: {}, images: scene.cast.slice(0, 2).map((id, i) => ({ id: `portrait-${i}`, asset: i ? "b" : "a", x: 0, y: 0, caption: "", link: { kind: "persona", id } })) };
  const plan = mangaBuildPlan(p), item = cover(p), job = captureArtworkJob(p, plan, item);
  const prepared = await prepareArtworkRequest(job);
  assert.deepEqual(prepared.sent.references.map(ref => ref.data), [png(20), png(40), png(60)]);
  assert.deepEqual(prepared.body.references, prepared.sent.references.map(ref => ref.data));
  assert.equal(prepared.body.prompt, prepared.sent.prompt);
  assert.match(prepared.sent.prompt, /book cover/);
  assert.match(prepared.sent.prompt, /Draw no text/);
  for (const id of scene.cast) assert.ok(prepared.sent.prompt.includes(p.personas.find(person => person.id === id).name));
  assert.equal(prepared.sent.references.some(ref => ref.role === "sketch"), false, "a scene pose guide must not dictate the cover composition");
  assert.equal(findArtworkItem(plan, { sceneId: "", key: "cover" }).kind, "cover", "the visible cover menu resolves its DOM target");
});

test("custom cover settings replace stock location prose, including unnamed photographs", () => {
  const p = fresh(), scene = p.scenes[0];
  p.assets.location = image(70);
  scene.background = "village";
  scene.board = { notes: [], pos: {}, images: [{ id: "location", asset: "location", caption: "A quiet bookshop in the rain", x: 0, y: 0 }] };
  scene.backgroundImage = "location";
  assert.match(cover(p).prompt, /Opening setting: A quiet bookshop in the rain\./);
  assert.doesNotMatch(cover(p).prompt, /Opening setting:.*village/);
  scene.board.images[0].caption = "";
  assert.match(cover(p).prompt, /Opening setting: Custom setting reference \(location not described\)/);
});

test("generated cover saves once, survives import, appears in reader/export, and supports Undo and built-in choice", () => {
  const p = fresh(), api = apiFor(p), beforePages = renderPages(p, { rtl: false });
  const beforeKey = mangaRenderKey(p);
  save(api, cover(p));
  assert.equal(api.history.length, 1);
  assert.ok(p.mangaCover && p.mangaCoverSource);
  assert.notEqual(mangaRenderKey(p), beforeKey);
  const imported = validateProject(copy(p));
  assert.equal(imported.mangaCover, p.mangaCover);
  assert.equal(imported.mangaCoverSource, p.mangaCoverSource);
  assert.ok(artworkIsCurrent(imported, mangaBuildPlan(imported), cover(imported)));
  assert.match(mangaArtworkStatus(p).text, /Cover generated/);
  const svg = renderCover(p);
  assert.ok(svg.includes(png(150)));
  assert.match(svg, /data-edit="storytitle"/); assert.match(svg, /data-edit="booktitle"/);
  assert.ok(mangaHTML(p).includes(svg));
  assert.deepEqual(renderPages(p, { rtl: false }), beforePages, "the cover never replaces or changes a scene panel");
  assert.ok(!renderCover(p, { art: false }).includes(png(150)));
  const builtKey = mangaRenderKey(p);
  api.commit(() => useBuiltinCover(p));
  assert.equal(p.mangaCover, null); assert.equal(p.mangaCoverSource, undefined);
  assert.notEqual(mangaRenderKey(p), builtKey);
  assert.ok(!renderCover(p).includes(png(150)));
  const undoneChoice = api.history.at(-1);
  assert.ok(renderCover(undoneChoice).includes(png(150)));
  assert.equal(api.history[0].mangaCover, undefined, "Undo of generation restores the old built-in cover");
});

test("cover results reject edited story inputs, a changed project, or edits flushed during commit", () => {
  for (const edit of [p => { p.title = "New title"; }, p => { p.scenes[0].draft += " A late event changes the story."; }, p => { p.personas[0].description += " A different coat."; }, p => { p.scenes = []; }]) {
    const p = fresh(), api = apiFor(p), job = captureArtworkJob(p, mangaBuildPlan(p), cover(p));
    edit(p);
    assert.throws(() => saveArtworkJob(api, "book-a", job, image(160)), /cover changed/);
    assert.equal(api.history.length, 0);
    assert.equal(p.mangaCover, undefined);
  }
  const p = fresh(), api = apiFor(p), job = captureArtworkJob(p, mangaBuildPlan(p), cover(p));
  api.projectId = "another-book";
  assert.throws(() => saveArtworkJob(api, "book-a", job, image(160)), /project changed/);
  api.projectId = "book-a";
  api.commit = fn => { p.subtitle = "Edited while drawing"; fn(); };
  assert.throws(() => saveArtworkJob(api, "book-a", job, image(160)), /cover changed/);
  assert.equal(p.mangaCover, undefined);
  const explicit = fresh(), explicitApi = apiFor(explicit);
  const pending = captureArtworkJob(explicit, mangaBuildPlan(explicit), cover(explicit));
  useBuiltinCover(explicit);
  assert.throws(() => saveArtworkJob(explicitApi, "book-a", pending, image(160)), /cover changed/);
  assert.equal(explicit.mangaCover, null, "a late image cannot overwrite an explicit built-in choice");
});

test("changed covers retain their saved image and can be retried with current inputs", async () => {
  const p = fresh(), api = apiFor(p);
  save(api, cover(p));
  p.title = "An edited book";
  assert.ok(mangaArtworkStatus(p).cover.outdated);
  assert.ok(renderCover(p).includes(png(150)));
  assert.match(renderCover(p), /AN EDITED BOOK/);
  const abort = new AbortController(); abort.abort();
  const job = captureArtworkJob(p, mangaBuildPlan(p), cover(p));
  await assert.rejects(prepareArtworkRequest(job, { signal: abort.signal }), { name: "AbortError" });
  assert.equal(p.assets[p.mangaCover].data, png(150));
  save(api, cover(p), 170);
  assert.ok(artworkIsCurrent(p, mangaBuildPlan(p), cover(p)));
  assert.equal(p.assets[p.mangaCover].data, png(170));
});

test("whole-book dependency planning includes the cover after changed generated identity sources", () => {
  const p = fresh(), api = apiFor(p);
  let n = 80;
  for (const target of mangaBuildPlan(p).map(artworkTarget)) save(api, target, n++);
  assert.deepEqual(expandMangaBuildTargets(p, mangaBuildPlan(p)), []);
  const identity = artPlan(p, { rtl: false }).findLast(item => item.faceIds.length);
  delete p.scenes[0].mangaArtSources[identity.key];
  const items = mangaBuildPlan(p), targets = expandMangaBuildTargets(p, items);
  assert.ok(targets.some(item => item.key === "cover" && item.sceneId === null));
  assert.equal(targetKey(targets.at(-1)), targetKey(cover(p)));
  const savedCover = p.mangaCover;
  const sceneTargets = expandMangaBuildTargets(p, items, { targets: drawQueue(items, "scene", p.scenes[0].id), scope: "scene" });
  assert.ok(sceneTargets.every(item => item.key !== "cover"));
  for (const target of sceneTargets) save(api, target, n++);
  assert.equal(p.mangaCover, savedCover);
  assert.ok(mangaArtworkStatus(p).cover.outdated, "scene rebuild retains the cover, clearly marked for a later whole-book build");
});

test("older saved projects show an unfinished cover until generated", () => {
  const p = validateProject(copy(fresh()));
  assert.equal(p.mangaCover, undefined);
  assert.equal(cover(p).hasArt, false);
  assert.doesNotMatch(renderCover(p), /class="m-generated-cover"/);
  assert.equal(renderPages(p).flatMap(page => [...page.matchAll(/data-beat="/g)]).length, 10);
});
