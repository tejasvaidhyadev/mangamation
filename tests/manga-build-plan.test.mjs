import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { artPlan, characterReferenceFor } from "../src/writing/manga-render.js";
import { captureArtworkJob, prepareArtworkRequest, imageHash, artworkTarget, artworkIsCurrent } from "../src/writing/art-job.js";
import { mangaArtworkStatus } from "../src/writing/manga-status.js";
import { expandMangaBuildTargets, mangaBuildCapacityIssues, preflightMangaBuild } from "../src/writing/manga-build-plan.js";
import { aiRequestFor } from "../src/writing/manga-ai-plan.js";
import { makePNG } from "../scripts/png.mjs";

const image = n => `data:image/png;base64,${makePNG(2, 2, () => [n, 60, 90]).toString("base64")}`;

test("adaptive panels cannot trigger paid work beyond per-scene saved-art capacity", () => {
  const p = figureOneProject(), first = artPlan(p, { rtl: false })[0];
  const items = Array.from({ length: 401 }, (_, i) => ({ ...first, key: `limit${i}` }));
  assert.equal(mangaBuildCapacityIssues(p, items.slice(0, 400)).length, 0);
  assert.match(mangaBuildCapacityIssues(p, items)[0], /401 panels.*400 illustrations/);
  assert.throws(() => preflightMangaBuild(p, items), /Split it into smaller scenes.*No images were requested/);
  assert.equal(mangaBuildCapacityIssues(p, items, [{ sceneId: null, key: "cover" }]).length, 0, "cover-only generation remains independent");
  assert.equal(mangaBuildCapacityIssues(p, items, [{ sceneId: p.scenes[1].id, key: "another" }]).length, 0, "unrelated scenes are not blocked");
  assert.equal(mangaBuildCapacityIssues(p, items, [items[0]]).length, 1, "a single-panel scope cannot bypass unsafe scene storage");
});
let sequence = 0;
function saveFake(project, item) {
  const plan = artPlan(project, { rtl: false });
  const current = plan.find(candidate => candidate.sceneId === item.sceneId && candidate.key === item.key);
  assert.ok(current, "mock generation resolves its target from the current plan");
  const job = captureArtworkJob(project, plan, current);
  const id = `test-image-${++sequence}`, data = image(sequence);
  project.assets[id] = { name: id + ".png", data };
  const scene = project.scenes.find(s => s.id === item.sceneId);
  (scene.mangaArt ??= {})[item.key] = id;
  (scene.mangaArtSources ??= {})[item.key] = job.source + ":" + imageHash(project, data);
}
function drawn() {
  const p = figureOneProject();
  for (const item of artPlan(p, { rtl: false })) saveFake(p, item);
  assert.equal(mangaArtworkStatus(p, { rtl: false }).outdated, 0);
  return p;
}

test("a missing-image run includes identity dependents before confirming its request count", () => {
  const p = drawn(), items = artPlan(p, { rtl: false }), first = items.find(item => item.faceIds?.length);
  const data = p.assets[p.scenes.find(scene => scene.id === first.sceneId).mangaArt[first.key]].data;
  const dependent = items.find(item => item.sceneId !== first.sceneId && characterReferenceFor(p, items, item, first.faceIds[0]) === data);
  assert.ok(dependent, "the fixture contains a later scene using this visible face as its identity");
  delete p.scenes.find(s => s.id === first.sceneId).mangaArtSources[first.key];
  const before = copy(p);
  const targets = expandMangaBuildTargets(p, items);
  assert.ok(targets.length > 1, "rebuilding the first identity source also queues its later dependents");
  assert.ok(targets.some(target => target.sceneId === dependent.sceneId && target.key === dependent.key));
  assert.deepEqual(p, before, "predicting dependencies never changes the authored project");
  for (const target of targets) saveFake(p, artPlan(p, { rtl: false }).find(item => item.sceneId === target.sceneId && item.key === target.key));
  assert.ok(artPlan(p, { rtl: false }).every(item => artworkIsCurrent(p, artPlan(p, { rtl: false }), item)));
  assert.deepEqual(expandMangaBuildTargets(p, artPlan(p, { rtl: false })), []);
});

test("scene and single-panel redraw scopes never expand into other scenes or panels", () => {
  for (const scope of ["scene", "panel"]) {
    const p = drawn(), items = artPlan(p, { rtl: false }), first = items.find(item => item.faceIds?.length);
    const data = p.assets[p.scenes.find(scene => scene.id === first.sceneId).mangaArt[first.key]].data;
    const dependent = items.find(item => item.sceneId !== first.sceneId && characterReferenceFor(p, items, item, first.faceIds[0]) === data);
    assert.ok(dependent, "the fixture has a real identity dependency outside the selected scope");
    const targets = [artworkTarget(first)];
    const queue = expandMangaBuildTargets(p, items, { targets, scope });
    assert.ok(queue.length);
    assert.ok(queue.every(item => item.sceneId === first.sceneId));
    if (scope === "panel") assert.deepEqual(queue, targets);
    const other = copy(p.scenes.filter(s => s.id !== first.sceneId));
    for (const target of queue) saveFake(p, artPlan(p, { rtl: false }).find(item => item.sceneId === target.sceneId && item.key === target.key));
    assert.deepEqual(p.scenes.filter(s => s.id !== first.sceneId), other);
    assert.equal(artworkIsCurrent(p, artPlan(p, { rtl: false }), dependent), false, "the untouched dependent needs a later rebuild");
    assert.ok(mangaArtworkStatus(p, { rtl: false }).outdated > 0, "outside dependencies remain visibly stale for a later whole-book build");
  }
});

test("a fresh build predicts fallback-image references without omitting later panels", () => {
  const p = figureOneProject(), items = artPlan(p, { rtl: false });
  assert.deepEqual(expandMangaBuildTargets(p, items), items.map(artworkTarget));
});

test("a selected panel removed before starting cannot silently produce an empty successful run", () => {
  const p = figureOneProject(), items = artPlan(p, { rtl: false });
  assert.throws(() => expandMangaBuildTargets(p, items, { scope: "panel", targets: [{ sceneId: items[0].sceneId, key: "removed-panel" }] }), /selected panel changed/);
});

function referenceStory() {
  const p = figureOneProject(), scene = p.scenes[0];
  p.personas.push({ id: "pd", name: "Jun" });
  p.nets.forEach(net => net.personaIds.push("pd"));
  scene.cast = p.personas.map(person => person.id);
  scene.board = { notes: [], images: scene.cast.map((id, i) => {
    p.assets[`portrait-${i}`] = { name: `portrait-${i}.png`, data: image(110 + i) };
    return { id: `image-${i}`, asset: `portrait-${i}`, caption: "Portrait", x: 0, y: 0, link: { kind: "persona", id } };
  }), pos: {} };
  p.assets.location = { name: "location.png", data: image(200) };
  scene.settingImage = "location";
  const plan = artPlan(p, { rtl: false });
  const item = { ...plan.find(i => i.sceneId === scene.id), main: scene.cast[0], cast: [...scene.cast] };
  return { p, scene, plan, item };
}

test("more than four authored references reports the omitted portrait even with a separate guide slot", async () => {
  const { p, plan, item } = referenceStory();
  const request = aiRequestFor(p, plan, item, { sketch: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" });
  assert.equal(request.references.length, 5);
  const missing = request.omittedReferences.filter(ref => ref.required);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].label, `Design of ${p.personas[3].name}`);
  let rasterized = false;
  await assert.rejects(prepareArtworkRequest({ request, options: {} }, { rasterize: async () => { rasterized = true; return image(210); } }), /four|4/);
  assert.equal(rasterized, false);
  const inspected = await prepareArtworkRequest({ request, options: {} }, { preview: true, rasterize: async () => image(210) });
  assert.equal(inspected.sent.omittedReferences[0].label, missing[0].label);
});

test("a deliberately shared portrait retains both identity instructions without duplicate bytes", () => {
  const { p, scene, plan, item } = referenceStory();
  scene.board.images[1].asset = scene.board.images[0].asset;
  const request = aiRequestFor(p, plan, item, { sketch: "<svg/>" });
  assert.equal(new Set(request.references.map(ref => ref.data)).size, request.references.length);
  assert.match(request.prompt, new RegExp(`shows the design of ${p.personas[0].name}`));
  assert.match(request.prompt, new RegExp(`shows the design of ${p.personas[1].name}`));
  assert.equal(request.omittedReferences.filter(ref => ref.required).length, 0);
});

test("a valid long scene preserves its ending and image instructions but blocks before a paid request", async () => {
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; scene.duration = 1; scene.notes = ""; scene.dialogue = "";
  scene.draft = "A walks " + Array(1500).fill("quietly").join(" ") + " TAILMARK.";
  p.assets.location = { name: "location.png", data: image(220) };
  scene.settingImage = "location";
  const plan = artPlan(p, { rtl: false }), job = captureArtworkJob(p, plan, plan[0]);
  assert.equal(scene.draft.length, 12017);
  assert.ok(job.request.promptOverflow.characters > 8000);
  assert.match(job.request.prompt, /TAILMARK/);
  assert.match(job.request.prompt, /Image 1 is a photo of this scene's setting/);
  assert.match(job.request.prompt, /author's staging and freehand scene sketch guide/);
  let requests = 0, rasterized = 0;
  const send = async () => {
    await prepareArtworkRequest(job, { rasterize: async () => { rasterized++; return image(221); } });
    requests++;
  };
  await assert.rejects(send(), /8,000|8000/);
  assert.equal(requests, 0); assert.equal(rasterized, 0);
  const preview = await prepareArtworkRequest(job, { preview: true, rasterize: async () => image(221) });
  assert.equal(preview.sent.prompt, job.request.prompt, "the inspector shows the complete proposed request");
});

test("board context also stays complete when it exceeds the image prompt budget", () => {
  const p = figureOneProject(), scene = p.scenes[0];
  scene.board = { notes: Array.from({ length: 10 }, (_, i) => ({ id: `note-${i}`, kind: "note", text: `DETAIL${i} ` + "context ".repeat(150), x: 0, y: 0 })), images: [], pos: {} };
  const plan = artPlan(p, { rtl: false }), job = captureArtworkJob(p, plan, plan[0]);
  assert.ok(job.request.promptOverflow);
  assert.match(job.request.prompt, /DETAIL9/);
  assert.ok(job.request.prompt.endsWith(scene.board.notes.at(-1).text.trim()));
});
