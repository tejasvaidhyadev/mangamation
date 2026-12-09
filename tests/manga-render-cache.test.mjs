import test from "node:test";
import assert from "node:assert/strict";
import { exampleProject } from "../src/model.js";
import { layoutDisplayPages, chapterBeats, renderPages, mangaPageFrames } from "../src/writing/manga-render.js";
import { makePNG } from "../scripts/png.mjs";

let coldId = 0;
const coldRenderer = () => import(`../src/writing/manga-render.js?cache-test=${++coldId}`);
const geometry = pages => pages.map(({ beats, cells, ...page }) => ({ ...page,
  keys: beats.map(beat => beat.key), cells: cells.map(({ beat, ...cell }) => ({ ...cell, key: beat.key })) }));
const picture = (w, h) => "data:image/png;base64," + makePNG(w, h, () => [60, 80, 110]).toString("base64");
function fixture() {
  return { options: { rtl: false, personas: [{ id: "a", name: "Aiko" }, { id: "r", name: "Ren" }] },
    beats: Array.from({ length: 6 }, (_, index) => ({ key: `p${index}`, sceneId: "gate", kind: "two", filledPage: true,
      layoutAspect: index % 2 ? 1.5 : 1, text: "Aiko walks to the gate.", cast: ["a", "r"],
      dialogue: [{ speakerId: "a", text: "Will we find the letter?" }, { speakerId: "r", text: "Perhaps." }],
      placements: [{ id: "a", x: 20, y: 50 }, { id: "r", x: 80, y: 50 }] })) };
}

test("filled geometry cache follows text, staging, names, overlays, aspect, direction and visual thoughts", async t => {
  const changes = {
    writing: ({ beats }) => { beats[0].dialogue[0].text = "We need to find the hidden letter before the last train leaves the platform."; },
    staging: ({ beats }) => { beats[0].placements.reverse(); beats[0].placements[0].x = 20; beats[0].placements[1].x = 80; },
    "persona names": ({ options }) => { options.personas[0].name = "Khayri"; },
    "fit overlays": ({ beats }) => { beats[0].fitOverlays = ["s0", "s1"]; },
    "frozen aspect": ({ beats }) => { beats[0].layoutAspect = .35; },
    direction: ({ options }) => { options.rtl = true; },
    "visual thought": ({ beats }) => {
      beats[0].dialogue[0].kind = "thought";
      beats[0].thoughtImages = { a: { data: picture(2, 2) } };
    },
  };
  for (const [label, change] of Object.entries(changes)) await t.test(label, async () => {
    const value = fixture();
    layoutDisplayPages(value.beats, value.options);
    change(value);
    const actual = layoutDisplayPages(value.beats, value.options);
    const cold = await coldRenderer();
    assert.deepEqual(geometry(actual), geometry(cold.layoutDisplayPages(value.beats, value.options)));
    actual.flatMap(page => page.cells).forEach((cell, index) => assert.equal(cell.beat, value.beats[index]));
  });
});

test("geometry reuse returns current images and positions and isolates returned coordinates", async () => {
  const { beats, options } = fixture();
  beats[0].artwork = picture(2, 3);
  const first = layoutDisplayPages(beats, options), original = structuredClone(geometry(first));
  first[0].cells[0].pts[0][0] = -9000;
  first[0].beats.pop();
  const next = structuredClone(beats);
  next[0].artwork = picture(3, 2);
  next[0].speechPositions = { s0: { x: .9, y: .8 } };
  next[0].thoughtPositions = { t0: { x: .2, y: .3 } };
  const reused = layoutDisplayPages(next, options);
  assert.deepEqual(geometry(reused), original);
  assert.equal(reused[0].cells[0].beat, next[0]);
  assert.equal(reused[0].cells[0].beat.artwork, next[0].artwork);
  assert.deepEqual(reused[0].cells[0].beat.speechPositions, next[0].speechPositions);
  const cold = await coldRenderer();
  assert.deepEqual(reused, cold.layoutDisplayPages(next, options));
});

test("visual-thought pixel changes use the live image but removing it changes geometry", async () => {
  const { beats, options } = fixture();
  beats[0].dialogue[0].kind = "thought";
  beats[0].thoughtImages = { a: { data: picture(2, 3) } };
  const first = geometry(layoutDisplayPages(beats, options));
  beats[0].thoughtImages.a.data = picture(3, 2);
  const replaced = layoutDisplayPages(beats, options);
  assert.deepEqual(geometry(replaced), first);
  assert.equal(replaced[0].cells[0].beat.thoughtImages.a.data, beats[0].thoughtImages.a.data);
  delete beats[0].thoughtImages;
  const cold = await coldRenderer();
  const removed = geometry(layoutDisplayPages(beats, options));
  assert.deepEqual(removed, geometry(cold.layoutDisplayPages(beats, options)));
  assert.notDeepEqual(removed, first);
});

function illustratedProject() {
  const project = exampleProject();
  project.assets.picture = { name: "panel.png", data: picture(2, 3) };
  project.mangaPageFit = { version: 1, aspects: {} };
  for (const beat of chapterBeats(project)) {
    const scene = project.scenes.find(scene => scene.id === beat.sceneId);
    (scene.mangaArt ??= {})[beat.key] = "picture";
    // Exercise the original-frame compatibility conversion as well as the
    // current page plan. The renderer must not change these saved positions.
    (scene.mangaSpeechPositions ??= {})[beat.key] = { s0: { x: .2, y: .3 } };
    (project.mangaPageFit.aspects[scene.id] ??= {})[beat.key] = 1;
  }
  return project;
}

test("asset aspect memo updates both mutated asset data and replacement asset objects", async () => {
  const project = illustratedProject(), before = structuredClone(project);
  const initial = renderPages(project, { rtl: false });
  assert.deepEqual(renderPages(project, { rtl: false }), initial);
  assert.deepEqual(project, before, "rendering does not rewrite positions, artwork or the story");
  const frames = mangaPageFrames(project);
  for (const replace of [false, true]) {
    const data = replace ? picture(7, 2) : picture(2, 7);
    if (replace) project.assets.picture = { name: "replacement.png", data };
    else project.assets.picture.data = data;
    const cold = await coldRenderer();
    assert.deepEqual(renderPages(project, { rtl: false }), cold.renderPages(project, { rtl: false }));
    assert.deepEqual(mangaPageFrames(project), frames, "new pixels do not change frozen frames");
  }
});

test("repeated project and direction switches do not leak cached geometry between books", async () => {
  for (let index = 0; index < 7; index++) {
    const { beats, options } = fixture();
    options.rtl = !!(index % 2);
    beats.forEach(beat => { beat.sceneId = `scene-${index}`; beat.layoutAspect += index * .1; });
    const cold = await coldRenderer();
    assert.deepEqual(layoutDisplayPages(beats, options), cold.layoutDisplayPages(beats, options));
  }
  const { beats, options } = fixture(), cold = await coldRenderer();
  assert.deepEqual(layoutDisplayPages(beats, options), cold.layoutDisplayPages(beats, options));
});
