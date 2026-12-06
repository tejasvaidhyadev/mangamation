import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { artPlan, mangaBuildPlan } from "../src/writing/manga-render.js";
import { artworkIsCurrent, captureArtworkJob, imageHash, saveArtworkJob } from "../src/writing/art-job.js";
import { expandMangaBuildTargets } from "../src/writing/manga-build-plan.js";
import { makePNG } from "../scripts/png.mjs";

const sizes = ["1024x1024", "1536x1024", "1024x1536"];
const image = value => ({ name: "drawing.png", type: "image/png", data: "data:image/png;base64," + makePNG(2, 2, () => [value, 80, 90]).toString("base64") });
function fixture() {
  const project = figureOneProject(), scene = project.scenes[0];
  project.scenes = [scene];
  Object.assign(scene, { draft: "A waits beside the gate.", action: "A waits beside the gate.", dialogue: "", notes: "", duration: 1, cast: ["pa"], placements: [{ id: "pa", x: 25, y: 50 }] });
  project.assets = { portrait: image(20), panel: image(100) };
  scene.board = { notes: [], pos: {}, images: [{ id: "drawing", asset: "portrait", caption: "A", x: 0, y: 0, link: { kind: "persona", id: "pa" } }] };
  const item = artPlan(project, { rtl: false })[0];
  return { project, scene, item };
}
function stamp(project, item, size) {
  const previousItem = { ...item, size }, job = captureArtworkJob(project, [previousItem], previousItem);
  const source = job.source + ":" + imageHash(project, project.assets.panel.data);
  if (item.kind === "cover") { project.mangaCover = "panel"; project.mangaCoverSource = source; }
  else {
    const scene = project.scenes.find(value => value.id === item.sceneId);
    scene.mangaArt = { [item.key]: "panel" };
    scene.mangaArtSources = { [item.key]: source };
  }
}

test("page reflow reuses intact panel artwork across supported raster orientations without changing its provenance", () => {
  for (const savedSize of sizes) for (const currentSize of sizes) {
    const { project, item } = fixture();
    stamp(project, item, savedSize);
    const resized = { ...item, size: currentSize }, before = copy(project);
    assert.ok(artworkIsCurrent(project, [resized], resized), `${savedSize} remains usable in ${currentSize}`);
    assert.deepEqual(expandMangaBuildTargets(project, [resized]), [], "reflow alone never queues a paid rebuild");
    assert.deepEqual(project, before, "freshness checks do not rewrite source hashes or saved images");
  }
});

test("orientation reuse still rejects changed pose, identity, prompt, context and saved pixels", () => {
  const changes = {
    pose: ({ scene }) => { scene.placements[0].x = 75; },
    identity: ({ project }) => { project.assets.portrait = image(40); },
    prompt: ({ scene }) => { scene.notes = "A storm breaks over the gate."; },
    context: ({ item }) => { item.sourceContext = "A different hidden fact."; },
    pixels: ({ project }) => { project.assets.panel = image(120); },
  };
  for (const [name, change] of Object.entries(changes)) {
    const state = fixture();
    stamp(state.project, state.item, "1024x1536");
    state.item.size = "1536x1024";
    change(state);
    assert.equal(artworkIsCurrent(state.project, [state.item], state.item), false, name);
  }
});

test("cover provenance and unsupported legacy raster sizes are not loosened", () => {
  const { project, item } = fixture();
  stamp(project, item, "512x512");
  assert.equal(artworkIsCurrent(project, [item], item), false);
  const cover = mangaBuildPlan(project, { rtl: false }).at(-1);
  stamp(project, cover, "1536x1024");
  assert.equal(artworkIsCurrent(project, [cover], cover), false, "cover orientation is fixed");
});

test("an in-flight image still requires the exact request size before it can save", () => {
  const { project, item } = fixture();
  const differentSize = sizes.find(size => size !== item.size), oldItem = { ...item, size: differentSize };
  const job = captureArtworkJob(project, [oldItem], oldItem);
  const before = copy(project);
  const api = { project, projectId: "story", commit(fn) { fn(); return true; } };
  assert.throws(() => saveArtworkJob(api, "story", job, image(160)), /changed while its image was drawing/);
  assert.deepEqual(project, before);
  const current = captureArtworkJob(project, [item], item);
  saveArtworkJob(api, "story", current, image(180));
  const plan = artPlan(project, { rtl: false });
  assert.ok(artworkIsCurrent(project, plan, plan[0]));
});
