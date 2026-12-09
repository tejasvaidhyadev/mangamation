import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { createStore } from "idb-keyval";
import { defaultProject } from "../src/default-project.js";
import { copy, validateProject } from "../src/model.js";
import { ProjectLibrary } from "../src/library.js";
import { removeUnusedArtwork, artworkCapacity } from "../src/media.js";
import { MAX_PROJECT_ARTWORK_BYTES } from "../src/project-limits.js";
import { mangaBuildPlan } from "../src/writing/manga-render.js";
import { artworkIsCurrent, assertArtworkSaveCapacity } from "../src/writing/art-job.js";
import { captureArtworkFitJob, saveArtworkFit, artworkNeedsFitting } from "../src/writing/manga-art-fit.js";
import { makePNG } from "../scripts/png.mjs";

const tinyImage = color => ({ name: `Reference ${color}.png`,
  data: "data:image/png;base64," + makePNG(2, 2, () => [color, 90, 130]).toString("base64") });
const gcd = (a, b) => b ? gcd(b, a % b) : a;
function fittedImage(job, color) {
  const divisor = gcd(job.geometry.width, job.geometry.height);
  return { name: `Synthetic fitted panel ${color}.png`, data: "data:image/png;base64," +
    makePNG(job.geometry.width / divisor, job.geometry.height / divisor, () => [color, 100, 160]).toString("base64") };
}

const withoutPixels = project => ({ ...project, assets: Object.fromEntries(Object.entries(project.assets)
  .map(([id, { data, ...metadata }]) => [id, { ...metadata, byteLength: data.length }])) });
function sameProject(actual, expected, message) {
  assert.deepEqual(withoutPixels(actual), withoutPixels(expected), message);
  for (const [id, asset] of Object.entries(expected.assets))
    assert.ok(actual.assets[id]?.data === asset.data, `${message}: ${id} retains exact image bytes`);
}
const story = project => ({ title: project.title, subtitle: project.subtitle, personas: project.personas, nets: project.nets,
  scenes: project.scenes.map(({ mangaArt, mangaArtSources, mangaArtFits, mangaSpeechPositions, mangaThoughtPositions, ...scene }) => scene) });
const freshness = project => {
  const plan = mangaBuildPlan(project, { rtl: false });
  return plan.map(item => ({ sceneId: item.sceneId || null, key: item.key,
    current: artworkIsCurrent(project, plan, item) }));
};

function largeBook() {
  const project = defaultProject();
  const initialFreshness = freshness(project);
  let referenceIndex = 0;
  const pin = asset => {
    const scene = project.scenes[referenceIndex % project.scenes.length];
    scene.board.images.push({ id: `capacity-reference-${referenceIndex++}`, asset, caption: "Board-only reference",
      x: 30, y: 30, referenceOnly: true });
  };
  // Keep any unattached earlier drawings explicitly referenced, so passing
  // capacity cannot depend on deleting them.
  const used = copy(project);
  removeUnusedArtwork(used);
  for (const id of Object.keys(project.assets)) if (!used.assets[id]) pin(id);
  let index = 0;
  while (Object.keys(project.assets).length < 120) {
    const id = `asset-capacity-${index}`;
    project.assets[id] = tinyImage(index++);
    pin(id);
  }
  assert.equal(artworkCapacity(project).files, 120, "all 120 fixture files are referenced");
  assert.equal(Object.keys(validateProject(project).assets).length, 120);
  assert.deepEqual(freshness(project), initialFreshness,
    "board-only references preserve every existing freshness state, including outdated artwork");
  return project;
}

function historyApi(project) {
  const history = [], future = [];
  const api = { project, projectId: "large-book", commit(fn) {
    const before = copy(api.project);
    try {
      fn();
      validateProject(api.project, { restoreSuggestions: true });
      history.push(before);
      if (history.length > 30) history.shift();
      future.length = 0;
      return true;
    } catch (error) {
      api.project = before;
      throw error;
    }
  } };
  return { api, history,
    undo() { assert.ok(history.length); future.push(copy(api.project)); api.project = history.pop(); },
    redo() { assert.ok(future.length); history.push(copy(api.project)); api.project = future.pop(); },
  };
}

test("the saved 120-file book completes 18 background fits, survives Undo and reopen, and does not accumulate repeat fits", async t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("This regression must not make an AI or network request."); });
  const initial = largeBook(), before = copy(initial), authored = copy(story(initial));
  const state = historyApi(initial);
  const firstPlan = mangaBuildPlan(initial, { rtl: false });
  const targets = firstPlan.filter(item => item.sceneId && artworkIsCurrent(initial, firstPlan, item))
    .slice(0, 18).map(({ sceneId, key }) => ({ sceneId, key }));
  assert.equal(targets.length, 18);
  const selected = new Set(targets.map(target => initial.scenes.find(scene => scene.id === target.sceneId).mangaArt[target.key]));
  const protectedImages = Object.fromEntries(Object.entries(initial.assets).filter(([id]) => !selected.has(id)));
  const originalSources = new Map(targets.map(target => {
    const scene = initial.scenes.find(scene => scene.id === target.sceneId);
    const source = scene.mangaArtFits[target.key].sourceAsset;
    return [`${target.sceneId}:${target.key}`, { id: source, data: initial.assets[source].data }];
  }));
  const verifyRetained = () => {
    assert.deepEqual(story(state.api.project), authored, "fitting never rewrites the story, staging or reference assignments");
    for (const [id, asset] of Object.entries(protectedImages))
      assert.ok(state.api.project.assets[id]?.data === asset.data, `${id}: cover, untouched panels, originals and references remain exact`);
    const capacity = artworkCapacity(state.api.project);
    assert.equal(capacity.files, 120, "each fitted output replaces only its own old output");
    assert.ok(capacity.bytes < MAX_PROJECT_ARTWORK_BYTES);
    for (const scene of state.api.project.scenes) {
      for (const id of Object.values(scene.mangaArt)) assert.ok(state.api.project.assets[id], "every current panel has image bytes");
      for (const fit of Object.values(scene.mangaArtFits)) assert.ok(state.api.project.assets[fit.sourceAsset], "every original survives");
    }
  };
  const runFits = (round) => {
    let highWater = Object.keys(state.api.project.assets).length;
    for (const [index, target] of targets.entries()) {
      const plan = mangaBuildPlan(state.api.project, { rtl: false });
      const item = plan.find(value => value.sceneId === target.sceneId && value.key === target.key);
      const job = captureArtworkFitJob(state.api.project, plan, item);
      const original = originalSources.get(`${target.sceneId}:${target.key}`);
      assert.equal(job.sourceAsset, original.id, "refits use the untouched original, never a previous fitted result");
      assert.ok(job.sourceData === original.data);
      assert.doesNotThrow(() => assertArtworkSaveCapacity(state.api.project, job, { fit: true }), "preflight must not stop at the former 120-file ceiling");
      const previous = copy(state.api.project), output = fittedImage(job, 30 + round * 40 + index);
      saveArtworkFit(state.api, state.api.projectId, job, output);
      sameProject(state.history.at(-1), previous, "the complete prior book is retained as one Undo step");
      const after = mangaBuildPlan(state.api.project, { rtl: false });
      const updated = after.find(value => value.sceneId === target.sceneId && value.key === target.key);
      assert.equal(artworkNeedsFitting(state.api.project, updated), false, `fit ${index + 1}/18 fills its frame`);
      assert.ok(artworkIsCurrent(state.api.project, after, updated));
      verifyRetained();
      highWater = Math.max(highWater, Object.keys(state.api.project.assets).length);
      assert.ok(highWater <= 121, "only the last replaced output may await ordinary cleanup");
    }
    return highWater;
  };

  runFits(0);
  const firstCompleted = copy(state.api.project);
  assert.equal(state.history.length, 18, "all 18 saved fits have their own Undo step");
  for (let index = 0; index < 18; index++) state.undo();
  sameProject(state.api.project, before, "Undo restores the exact original 120-file book");
  for (let index = 0; index < 18; index++) state.redo();
  sameProject(state.api.project, firstCompleted, "Redo restores all 18 fitted outputs and their provenance");

  const store = createStore(`mangamation-large-book-${Date.now()}`, "projects");
  const library = new ProjectLibrary(store);
  const record = await library.create(state.api.project);
  const reopened = await new ProjectLibrary(store).open(record.id);
  sameProject(reopened.project, firstCompleted, "the complete fitted book reopens from browser storage");
  state.api.project = reopened.project;
  const count = Object.keys(state.api.project.assets).length;
  runFits(1);
  assert.equal(Object.keys(state.api.project.assets).length, count, "repeating all 18 fits does not grow the live file count");
  for (let index = 0; index < 18; index++) state.undo();
  sameProject(state.api.project, firstCompleted, "Undo can recover every output from before the repeated fit pass");
  for (let index = 0; index < 18; index++) state.redo();
  const completed = copy(state.api.project);
  removeUnusedArtwork(state.api.project);
  assert.equal(Object.keys(state.api.project.assets).length, 120, "normal cleanup removes only the final superseded fitted output");
  verifyRetained();
  await library.save(record.id, state.api.project, record.revision);
  const final = await new ProjectLibrary(store).open(record.id);
  sameProject(final.project, state.api.project, "the repeated fits remain valid after another save and reopen");
  assert.deepEqual(final.project.scenes.map(scene => scene.mangaArt), completed.scenes.map(scene => scene.mangaArt));
  assert.equal(network.mock.callCount(), 0, "all regression images are generated locally; no AI requests are sent");
});
