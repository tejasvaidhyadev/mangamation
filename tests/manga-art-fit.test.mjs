import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { addArtwork, removeUnusedArtwork } from "../src/media.js";
import { artPlan, chapterBeats } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { captureArtworkJob, saveArtworkJob, artworkIsCurrent } from "../src/writing/art-job.js";
import { captureArtworkFitJob, saveArtworkFit, artworkNeedsFitting } from "../src/writing/manga-art-fit.js";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { setMangaThoughtPosition } from "../src/writing/manga-thought-position.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { makePNG } from "../scripts/png.mjs";
import { MAX_PROJECT_ARTWORK_BYTES } from "../src/project-limits.js";

const image = (width, height, color = 60) => ({ name: "Panel.png", type: "image/png",
  data: "data:image/png;base64," + makePNG(width, height, () => [color, 80, 100]).toString("base64") });
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const fittedImage = (job, color = 110) => {
  const divisor = gcd(job.geometry.width, job.geometry.height);
  return image(job.geometry.width / divisor, job.geometry.height / divisor, color);
};
const current = state => {
  const plan = artPlan(state.project, { rtl: false });
  return { plan, item: plan.find(item => item.key === state.key) };
};
const authored = project => ({ title: project.title, subtitle: project.subtitle, personas: project.personas, nets: project.nets,
  scenes: project.scenes.map(({ mangaArt, mangaArtSources, mangaArtFits, mangaSpeechPositions, mangaThoughtPositions, ...scene }) => scene) });

function fixture() {
  const project = figureOneProject(), scene = project.scenes[0]; project.scenes = [scene];
  Object.assign(scene, { draft: 'A says, “Keep it safe.” A thinks, “Someone is waiting.”', dialogue: "", notes: "", duration: 1 });
  const history = [], api = { project, projectId: "book", commit(fn) {
    api.beforeCommit?.();
    const before = copy(project);
    try { fn(); validateProject(project); history.push(before); return true; }
    catch (error) {
      api.lastError = error;
      for (const key of Object.keys(project)) delete project[key];
      Object.assign(project, before);
      return false;
    }
  } };
  let plan = artPlan(project, { rtl: false });
  assert.equal(plan.length, 1, "this fixture has one illustrated moment");
  saveArtworkJob(api, "book", captureArtworkJob(project, plan, plan[0]), image(3, 2));
  const beat = chapterBeats(project)[0], targets = [];
  for (const [index, entry] of mangaLetteringEntries(beat, { personas: project.personas }).entries()) {
    const target = { scene: scene.id, panel: beat.key, speaker: entry.thinkerId || entry.line?.speakerId };
    if (entry.kind === "dialogue") {
      Object.assign(target, { speechIndex: index });
      assert.ok(setMangaSpeechPosition(project, target, { x: .2, y: .3, anchor: { x: .2, y: .3 } }));
      targets.push({ target, field: "mangaSpeechPositions", key: `s${index}` });
    } else if (entry.kind === "thought") {
      Object.assign(target, { thoughtIndex: index });
      assert.ok(setMangaThoughtPosition(project, target, { x: .7, y: .6, anchor: { x: .7, y: .6 } }));
      targets.push({ target, field: "mangaThoughtPositions", key: `t${index}` });
    }
  }
  assert.equal(targets.length, 2); assert.ok(fitMangaPages(project));
  const state = { project, scene, api, history, key: beat.key, targets };
  plan = current(state).plan;
  assert.ok(artworkIsCurrent(project, plan, plan[0]));
  state.job = captureArtworkFitJob(project, plan, plan[0]);
  history.length = 0;
  return state;
}

test("background fitting refuses outdated art before creating a job", () => {
  const state = fixture();
  state.scene.notes = "A wears a helmet beside a snowy forest.";
  const { plan, item } = current(state), before = copy(state.project);
  assert.ok(item); assert.equal(artworkIsCurrent(state.project, plan, item), false);
  assert.throws(() => captureArtworkFitJob(state.project, plan, item), /Rebuild this changed panel/);
  assert.deepEqual(state.project, before);
});

test("saving a fit retains original art, writing, prompt and freshness in one Undo snapshot", () => {
  const state = fixture(), { project, scene, api, history, job } = state;
  const before = copy(project), { plan, item } = current(state), request = captureArtworkJob(project, plan, item);
  const pending = syncPending(project);
  assert.ok(artworkNeedsFitting(project, item));
  saveArtworkFit(api, "book", job, fittedImage(job));
  const next = current(state), nextRequest = captureArtworkJob(project, next.plan, next.item);
  assert.notEqual(scene.mangaArt[state.key], job.sourceAsset);
  assert.equal(project.assets[job.sourceAsset].data, job.sourceData);
  assert.deepEqual(scene.mangaArtFits[state.key], { sourceAsset: job.sourceAsset, sourceStamp: job.sourceStamp, targetAspect: job.targetAspect });
  assert.deepEqual(authored(project), authored(before));
  assert.deepEqual(syncPending(project), pending);
  assert.equal(nextRequest.request.prompt, request.request.prompt);
  assert.equal(nextRequest.source, request.source);
  assert.ok(artworkIsCurrent(project, next.plan, next.item));
  assert.equal(artworkNeedsFitting(project, next.item), false);
  assert.deepEqual(history, [before], "the artwork, fit provenance and anchor migration share one Undo snapshot");
  assert.deepEqual(validateProject(project).scenes[0].mangaArtFits, scene.mangaArtFits);
  removeUnusedArtwork(project);
  assert.equal(project.assets[job.sourceAsset].data, job.sourceData, "normal storage cleanup retains the untouched original");
});

test("speech and thought centers keep the same point in the original drawing after extension", () => {
  const state = fixture(), { scene, job } = state;
  const originalPoints = state.targets.map(({ field, key }) => copy(scene[field][state.key][key]));
  saveArtworkFit(state.api, "book", job, fittedImage(job));
  for (const [index, { field, key }] of state.targets.entries()) {
    const before = originalPoints[index], after = scene[field][state.key][key], box = job.geometry.source;
    const sourceX = (after.anchor.x * job.geometry.width - box.x) / box.w;
    const sourceY = (after.anchor.y * job.geometry.height - box.y) / box.h;
    assert.ok(Math.abs(sourceX - before.anchor.x) < 1e-10);
    assert.ok(Math.abs(sourceY - before.anchor.y) < 1e-10);
    assert.equal(after.x, before.x); assert.equal(after.y, before.y);
  }
});

test("owner, story, target frame, current image and source-image changes reject an in-flight fit atomically", () => {
  const changes = {
    owner: state => { state.api.projectId = "another-book"; },
    story: state => { state.scene.notes = "A wears a helmet beside a snowy forest."; },
    frame: state => {
      delete state.scene.mangaFitOverlays;
      assert.notEqual(current(state).item.frame.aspect, state.job.targetAspect);
    },
    image: state => { state.scene.mangaArt[state.key] = addArtwork(state.project, image(3, 2, 190)); },
    sourcePixels: state => { state.project.assets[state.job.sourceAsset].data = image(3, 2, 180).data; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const state = fixture(); change(state); const before = copy(state.project);
    assert.throws(() => saveArtworkFit(state.api, "book", state.job, fittedImage(state.job)), /changed/, name);
    assert.deepEqual(state.project, before, name);
    assert.equal(state.history.length, 0, name);
  }
});

test("the second stale check catches edits flushed by commit, without applying fit metadata", () => {
  const state = fixture();
  state.api.beforeCommit = () => { state.scene.notes = "A wears a helmet beside a snowy forest."; };
  const before = copy(state.project); before.scenes[0].notes = "A wears a helmet beside a snowy forest.";
  assert.throws(() => saveArtworkFit(state.api, "book", state.job, fittedImage(state.job)), /changed/);
  assert.deepEqual(state.project, before);
  assert.equal(state.history.length, 0);
});

test("a failed save rolls back original references, replacement pixels and migrated anchors", () => {
  const state = fixture(), before = copy(state.project);
  assert.throws(() => saveArtworkFit(state.api, "book", state.job, { name: "broken.png", data: "not-an-image" }), /could not be saved/);
  assert.deepEqual(state.project, before);
  assert.equal(state.history.length, 0);
});

test("refitting uses the untouched original and maintains its existing anchor point", () => {
  const state = fixture(), first = state.job;
  saveArtworkFit(state.api, "book", first, fittedImage(first));
  const thought = state.targets.find(target => target.field === "mangaThoughtPositions"), originalPoint = { x: .7, y: .6 };
  const speech = state.targets.find(target => target.field === "mangaSpeechPositions");
  assert.ok(setMangaSpeechPosition(state.project, speech.target, null));
  const { plan, item } = current(state), next = captureArtworkFitJob(state.project, plan, item);
  assert.notEqual(next.targetAspect, first.targetAspect);
  assert.equal(next.sourceAsset, first.sourceAsset); assert.equal(next.sourceData, first.sourceData);
  assert.equal(next.sourceStamp, first.sourceStamp);
  assert.notEqual(next.previousArt, next.sourceAsset);
  saveArtworkFit(state.api, "book", next, fittedImage(next, 140));
  const position = state.scene[thought.field][state.key][thought.key], box = next.geometry.source;
  assert.ok(Math.abs((position.anchor.x * next.geometry.width - box.x) / box.w - originalPoint.x) < 1e-10);
  assert.ok(Math.abs((position.anchor.y * next.geometry.height - box.y) / box.h - originalPoint.y) < 1e-10);
});

test("full regeneration removes only that panel's old fit source so old faces cannot return", () => {
  const state = fixture();
  saveArtworkFit(state.api, "book", state.job, fittedImage(state.job));
  const oldFit = copy(state.scene.mangaArtFits[state.key]);
  state.scene.mangaArtFits.otherpanel = copy(oldFit);
  const { plan, item } = current(state), generated = image(2, 3, 220);
  const before = copy(state.project);
  saveArtworkJob(state.api, "book", captureArtworkJob(state.project, plan, item), generated);
  assert.equal(state.scene.mangaArtFits[state.key], undefined);
  assert.deepEqual(state.scene.mangaArtFits.otherpanel, oldFit);
  assert.deepEqual(state.history.at(-1), before, "Undo retains the previous fitted drawing and its original source");
  const next = current(state), nextFit = captureArtworkFitJob(state.project, next.plan, next.item);
  assert.equal(nextFit.sourceAsset, state.scene.mangaArt[state.key]);
  assert.equal(nextFit.sourceData, generated.data);
  assert.notEqual(nextFit.sourceAsset, oldFit.sourceAsset);
});

function fillArtworkBytes(project, scene, remaining) {
  let needed = MAX_PROJECT_ARTWORK_BYTES - remaining - Object.values(project.assets).reduce((sum, asset) => sum + asset.data.length, 0);
  scene.board ??= { notes: [], images: [] };
  scene.board.images ??= [];
  for (let index = 0; needed >= 26; index++) {
    const id = `asset-pressure-${index}`, length = Math.min(3_800_000, needed);
    const data = "data:image/png;base64," + "A".repeat(Math.floor((length - 22) / 4) * 4);
    project.assets[id] = { name: id + ".png", data };
    scene.board.images.push({ id, asset: id, caption: "Stored reference", referenceOnly: true, x: 0, y: 0 });
    needed -= data.length;
  }
}

test("refitting under byte pressure reclaims only the previous fit and preserves original-relative bubble anchors", () => {
  const state = fixture();
  saveArtworkFit(state.api, "book", state.job, fittedImage(state.job));
  const previous = state.scene.mangaArt[state.key], original = state.job.sourceAsset;
  const speech = state.targets.find(target => target.field === "mangaSpeechPositions");
  const thought = state.targets.find(target => target.field === "mangaThoughtPositions");
  assert.ok(setMangaSpeechPosition(state.project, speech.target, null));
  const next = current(state), job = captureArtworkFitJob(state.project, next.plan, next.item), result = fittedImage(job, 150);
  const previousBytes = state.project.assets[previous].data.length;
  fillArtworkBytes(state.project, state.scene, Math.max(0, result.data.length - Math.floor(previousBytes / 2)));
  const before = copy(state.project), history = state.history.length;
  try { saveArtworkFit(state.api, "book", job, result); }
  catch (error) { throw state.api.lastError || error; }
  assert.equal(state.project.assets[previous], undefined, "only the superseded fit is released to make room");
  assert.equal(state.project.assets[original].data, state.job.sourceData, "the untouched original remains available for all future fits");
  const position = state.scene[thought.field][state.key][thought.key], box = job.geometry.source;
  assert.ok(Math.abs((position.anchor.x * job.geometry.width - box.x) / box.w - .7) < 1e-10);
  assert.ok(Math.abs((position.anchor.y * job.geometry.height - box.y) / box.h - .6) < 1e-10);
  assert.equal(state.history.length, history + 1);
  assert.deepEqual(state.history.at(-1), before, "Undo restores the old fitted picture and every reference together");
  assert.ok(artworkIsCurrent(state.project, current(state).plan, current(state).item));
});

test("a fit cannot reclaim an image that a board reference still uses, and failed recovery is atomic", () => {
  const state = fixture();
  saveArtworkFit(state.api, "book", state.job, fittedImage(state.job));
  const previous = state.scene.mangaArt[state.key];
  state.scene.board ??= { notes: [], images: [] };
  state.scene.board.images.push({ id: "shared-fit", asset: previous, caption: "Saved reference", referenceOnly: true, x: 0, y: 0 });
  const next = current(state), job = captureArtworkFitJob(state.project, next.plan, next.item), result = fittedImage(job, 180);
  fillArtworkBytes(state.project, state.scene, Math.floor(result.data.length / 2));
  const before = copy(state.project), history = state.history.length;
  assert.throws(() => saveArtworkFit(state.api, "book", job, result), /MB project limit/);
  assert.deepEqual(state.project, before);
  assert.equal(state.history.length, history);
});
