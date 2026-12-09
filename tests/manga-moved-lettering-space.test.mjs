import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { artPlan, chapterBeats, mangaLetteringLanes, renderPages, renderScenePanels } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { setMangaThoughtPosition } from "../src/writing/manga-thought-position.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { makePNG } from "../scripts/png.mjs";

const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const groups = svg => [...svg.matchAll(/<g class="m-edit"([^>]*)>([\s\S]*?)<\/g>/g)]
  .map(match => ({ ...attrs(match[1]), content: match[2], raw: match[0] }));
const artBox = svg => {
  const a = attrs(svg.match(/<g class="m-panel-art"[^>]+>/)[0]);
  return { x: +a["data-art-x"], y: +a["data-art-y"], w: +a["data-art-width"], h: +a["data-art-height"] };
};
const dragBox = g => ({ x: +g["data-drag-x"], y: +g["data-drag-y"], w: +g["data-drag-width"], h: +g["data-drag-height"] });
const imageTag = svg => svg.match(/<image class="m-generated-panel"[^>]+>/)[0];
const imageBox = svg => { const a = attrs(imageTag(svg)); return { x: +a.x, y: +a.y, w: +a.width, h: +a.height }; };
const actualPixels = (rect, aspect) => { const h = Math.min(rect.h, rect.w / aspect); return { x: rect.x + (rect.w - h * aspect) / 2, y: rect.y + (rect.h - h) / 2, w: h * aspect, h }; };
const frames = p => renderScenePanels(p, p.scenes[0].id, { rtl: false });
const panel = (p, key) => frames(p).find(frame => frame.key === key).svg;
function fixture(draft = 'A says, “Keep the key.”', { width = 2, height = 3 } = {}) {
  const p = figureOneProject(), scene = p.scenes[0]; p.scenes = [scene];
  Object.assign(scene, { duration: 1, draft, dialogue: "", notes: "Two-shot of A and B.", expressions: {} });
  p.assets.picture = { name: "Saved.png", data: "data:image/png;base64," + makePNG(width, height, () => [60, 80, 100]).toString("base64") };
  for (const beat of chapterBeats(p)) (scene.mangaArt ??= {})[beat.key] = "picture";
  return p;
}
function move(p, beat, index, position = { x: .2, y: .25 }) {
  const entry = mangaLetteringEntries(beat, { personas: p.personas })[index];
  const target = { scene: beat.sceneId, panel: beat.key, speaker: entry.line?.speakerId };
  return entry.kind === "thought"
    ? setMangaThoughtPosition(p, { ...target, thoughtIndex: index }, position)
    : setMangaSpeechPosition(p, { ...target, speechIndex: index }, position);
}

test("moving the only speech bubble gives its empty lane to height-limited artwork and Reset restores it", () => {
  const p = fixture(), beat = chapterBeats(p)[0], before = panel(p, beat.key), old = artBox(before);
  assert.ok(move(p, beat, 0));
  const after = panel(p, beat.key), next = artBox(after);
  assert.equal(next.x, old.x); assert.equal(next.y, old.y); assert.equal(next.w, old.w);
  assert.ok(next.h > old.h);
  const oldPixels = actualPixels(imageBox(before), 2 / 3), newPixels = actualPixels(imageBox(after), 2 / 3);
  assert.ok(newPixels.w * newPixels.h > oldPixels.w * oldPixels.h, "actual picture pixels grow, not just the clipping rectangle");
  assert.equal(attrs(imageTag(after)).href, attrs(imageTag(before)).href);
  assert.equal(attrs(imageTag(after)).preserveAspectRatio, "xMidYMid meet");
  assert.ok(move(p, beat, 0, null)); assert.equal(panel(p, beat.key), before);
});

test("mixed rows protect the remaining bubble at its original coordinates", () => {
  for (const draft of ['A says, “Yes.” B says, “No.”', 'B says, “Yes.” A says, “No.”']) {
    const p = fixture(draft), beat = chapterBeats(p)[0], before = panel(p, beat.key);
    const oldGroups = groups(before), fixed = oldGroups.find(g => g["data-speech-index"] === "1");
    assert.ok(fixed); assert.ok(move(p, beat, 0));
    const after = panel(p, beat.key), fixedAfter = groups(after).find(g => g["data-speech-index"] === "1"), rect = artBox(after);
    assert.deepEqual(dragBox(fixedAfter), dragBox(fixed));
    assert.ok(rect.y + rect.h <= dragBox(fixed).y - 4 + .001, "art ends before the occupied row");
    assert.ok(rect.h >= artBox(before).h);
  }
});

test("captions stay fixed and protected, including a fact after spoken dialogue", () => {
  const p = fixture('A says, “Keep the key,” because it belongs to B.\n\nThe key belongs to B.');
  const before = frames(p), beats = chapterBeats(p);
  for (const beat of beats) {
    const entries = mangaLetteringEntries(beat, { personas: p.personas });
    entries.forEach((entry, index) => { if (entry.kind === "dialogue") assert.ok(move(p, beat, index)); });
  }
  const after = frames(p);
  for (const original of before) {
    const updated = after.find(frame => frame.key === original.key);
    const captionGroups = svg => groups(svg).filter(g => g.content.includes('class="m-caption-area"')).map(g => g.raw);
    assert.deepEqual(captionGroups(updated.svg), captionGroups(original.svg));
    if (!groups(original.svg).some(g => g["data-speech-index"] !== undefined)) assert.equal(updated.svg, original.svg);
    else assert.equal(artBox(updated.svg).y, artBox(original.svg).y, "the caption's top margin remains reserved");
  }
});

test("a moved top thought releases its text lane while an image cloud keeps its original shape", () => {
  const p = fixture('A thinks, “I worry.” B thinks, “I remember the bridge.”'), scene = p.scenes[0];
  const beat = chapterBeats(p)[0]; scene.mangaThoughtImages = { [beat.key]: { pb: "picture" } };
  const before = panel(p, beat.key), originalCloud = groups(before).find(g => g.content.includes('class="m-thought-image"'));
  assert.ok(originalCloud); assert.ok(artBox(before).y > 0);
  assert.ok(move(p, chapterBeats(p)[0], 0));
  const after = panel(p, beat.key);
  assert.equal(artBox(after).y, 0); assert.ok(artBox(after).h > artBox(before).h);
  const cloudAfter = groups(after).find(g => g.content.includes('class="m-thought-image"'));
  assert.equal(cloudAfter.content, originalCloud.content, "the image, outline and connector dots stay fixed");
  assert.deepEqual(dragBox(cloudAfter), dragBox(originalCloud));
});

test("invalid manual positions and bogus caption positions release no protected space", () => {
  for (const value of [null, [], "bad", {}, { x: -1, y: .5 }, { x: .5, y: Infinity }, { x: .5, y: "0.5" }]) {
    const p = fixture(), scene = p.scenes[0], beat = chapterBeats(p)[0], before = panel(p, beat.key);
    scene.mangaSpeechPositions = { [beat.key]: { s0: value } };
    assert.equal(panel(p, beat.key), before);
  }
  const p = fixture('The key belongs to B.'), beat = chapterBeats(p)[0], before = panel(p, beat.key);
  p.scenes[0].mangaSpeechPositions = { [beat.key]: { s0: { x: .2, y: .2 } } };
  p.scenes[0].mangaThoughtPositions = { [beat.key]: { t0: { x: .2, y: .2 } } };
  assert.equal(panel(p, beat.key), before);
});

test("width-limited art keeps exactly the same pixels and viewport instead of recentering after a drag", () => {
  const p = fixture('A says, “Keep the key.”', { width: 3, height: 1 });
  const beat = chapterBeats(p)[0], before = panel(p, beat.key); assert.ok(move(p, beat, 0));
  const after = panel(p, beat.key);
  assert.ok(artBox(after).h > artBox(before).h);
  assert.equal(imageTag(after), imageTag(before));
  assert.deepEqual(actualPixels(imageBox(after), 3), actualPixels(imageBox(before), 3));
});

test("lane reclaim is display-only: planning, source, counts, saved coordinates and exports stay stable", () => {
  const p = fixture('A says, “Keep the key.” B thinks, “I must stay.”'), before = structuredClone(p);
  const plan = artPlan(p, { rtl: false }), hashes = plan.map(item => captureArtworkJob(p, plan, item).source);
  const pageCount = renderPages(p, { rtl: false }).length, beat = chapterBeats(p)[0];
  const lanes = mangaLetteringLanes(beat, 356, { personas: p.personas, height: 600 });
  for (let i = 0; i < mangaLetteringEntries(beat, { personas: p.personas }).length; i++) assert.ok(move(p, beat, i));
  const after = artPlan(p, { rtl: false }); assert.deepEqual(after, plan);
  assert.deepEqual(after.map(item => captureArtworkJob(p, after, item).source), hashes);
  assert.deepEqual(mangaLetteringLanes(chapterBeats(p)[0], 356, { personas: p.personas, height: 600 }), lanes);
  const saved = structuredClone(p), pages = renderPages(p, { rtl: false });
  assert.equal(pages.length, pageCount); assert.deepEqual(renderPages(p, { rtl: false }), pages);
  assert.ok(pages.every(svg => mangaHTML(p).includes(svg))); assert.deepEqual(p, saved);
  delete p.scenes[0].mangaSpeechPositions; delete p.scenes[0].mangaThoughtPositions;
  assert.deepEqual(p, before);
});
