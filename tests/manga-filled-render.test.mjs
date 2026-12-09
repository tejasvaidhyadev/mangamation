import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { artPlan, chapterBeats, mangaPageFrames, renderPages, renderScenePanels, PAGE } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { captureArtworkJob, artworkIsCurrent, imageHash } from "../src/writing/art-job.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { makePNG } from "../scripts/png.mjs";

const attrs = value => Object.fromEntries([...value.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const identity = item => `${item.sceneId}:${item.key}`;
const near = (a, b, tolerance = .00001) => assert.ok(Math.abs(a - b) <= tolerance, `${a} should equal ${b}`);
const picture = (w, h) => "data:image/png;base64," + makePNG(w, h, () => [75, 100, 125]).toString("base64");
const shape = frame => [identity(frame), frame.page, frame.x, frame.y, frame.w, frame.h, frame.art];
const speechTargets = p => chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas })
  .flatMap((entry, index) => entry.kind === "dialogue" ? [{ scene: beat.sceneId, panel: beat.key, speechIndex: index,
    speaker: entry.line?.speakerId }] : []));

function fixture() {
  const p = JSON.parse(readFileSync(new URL("../docs/test-stories/mind-the-gulf-reference-demo.mangamation.json", import.meta.url), "utf8"));
  const ratios = [[3, 2], [2, 2], [2, 3]];
  ratios.forEach(([w, h], index) => {
    p.assets[`11111111-1111-4111-8111-11111111111${index}`] = { name: `Saved picture ${index}.png`, data: picture(w, h) };
  });
  chapterBeats(p).forEach((beat, index) => {
    const scene = p.scenes.find(scene => scene.id === beat.sceneId);
    (scene.mangaArt ??= {})[beat.key] = `11111111-1111-4111-8111-11111111111${index % ratios.length}`;
  });
  return p;
}

function completeTiling(frames) {
  const pages = new Map();
  for (const frame of frames) (pages.get(frame.page) || pages.set(frame.page, []).get(frame.page)).push(frame);
  for (const cells of pages.values()) {
    assert.ok(cells.length <= 6);
    near(Math.min(...cells.map(cell => cell.x)), PAGE.side);
    near(Math.max(...cells.map(cell => cell.x + cell.w)), PAGE.w - PAGE.side);
    near(Math.min(...cells.map(cell => cell.y)), PAGE.top);
    near(Math.max(...cells.map(cell => cell.y + cell.h)), 857, .00001);
    cells.forEach((cell, index) => {
      assert.ok(cell.w >= 220 - .001 && cell.art.h >= 120 - .001);
      assert.ok(cell.art.x >= -.001 && cell.art.y >= -.001 && cell.art.x + cell.art.w <= cell.w + .001 && cell.art.y + cell.art.h <= cell.h + .001);
      for (const prior of cells.slice(0, index)) assert.ok(!(cell.x < prior.x + prior.w - .001 && cell.x + cell.w > prior.x + .001 &&
        cell.y < prior.y + prior.h - .001 && cell.y + cell.h > prior.y + .001));
    });
    const xs = [...new Set(cells.flatMap(cell => [cell.x, cell.x + cell.w]))].sort((a, b) => a - b);
    const ys = [...new Set(cells.flatMap(cell => [cell.y, cell.y + cell.h]))].sort((a, b) => a - b);
    for (let x = 1; x < xs.length; x++) for (let y = 1; y < ys.length; y++) {
      const cx = (xs[x - 1] + xs[x]) / 2, cy = (ys[y - 1] + ys[y]) / 2;
      if (cells.some(cell => cx > cell.x - .00001 && cx < cell.x + cell.w + .00001 && cy > cell.y - .00001 && cy < cell.y + cell.h + .00001)) continue;
      assert.ok(xs[x] - xs[x - 1] <= PAGE.gx + .001 || ys[y] - ys[y - 1] <= PAGE.gy + .001,
        "any unpainted region is a narrow gutter, never an unused bottom or column");
    }
  }
}

function renderedCells(pages) {
  return pages.flatMap((svg, page) => [...svg.matchAll(/<g data-beat="([^"]+)" data-scene="([^"]+)"[^>]*transform="translate\(([-.\d]+) ([-.\d]+)\)">([\s\S]*?)(?=<g data-beat=|$)/g)]
    .map(([, key, sceneId, x, y, body]) => {
      const clip = body.match(/<clipPath[^>]*><path d="([^"]+)"/)[1];
      const points = [...clip.matchAll(/([-.\d]+) ([-.\d]+)/g)].map(([, x, y]) => [+x, +y]);
      const art = attrs(body.match(/<g class="m-panel-art"[^>]*>/)[0]);
      const image = attrs(body.match(/<image class="m-generated-panel"[^>]*>/)[0]);
      return { key, sceneId, page, x: +x, y: +y,
        w: Math.max(...points.map(point => point[0])), h: Math.max(...points.map(point => point[1])),
        art: { x: +art["data-art-x"], y: +art["data-art-y"], w: +art["data-art-width"], h: +art["data-art-height"] }, image };
    }));
}

test("the first page fit tiles every page and renders all 41 original panels exactly once", () => {
  const p = fixture();
  for (const target of speechTargets(p).slice(0, 3))
    assert.ok(setMangaSpeechPosition(p, target, { x: .5, y: .45, anchor: { x: .5, y: .45 } }));
  const before = structuredClone(p), ids = chapterBeats(p).map(identity);
  assert.equal(ids.length, 41);
  assert.ok(fitMangaPages(p));
  const fitted = structuredClone(p), frames = mangaPageFrames(p), rendered = renderedCells(renderPages(p, { rtl: false }));
  completeTiling(frames);
  assert.deepEqual(frames.map(identity), ids);
  assert.deepEqual(rendered.map(identity), ids);
  assert.equal(new Set(rendered.map(identity)).size, 41);
  for (let i = 0; i < frames.length; i++) {
    const expected = frames[i], actual = rendered[i];
    assert.equal(actual.page, expected.page);
    for (const field of ["x", "y", "w", "h"]) near(actual[field], expected[field], .051);
    for (const field of ["x", "y", "w", "h"]) near(actual.art[field], expected.art[field]);
    assert.equal(actual.image.preserveAspectRatio, "xMidYMid meet", "unadjusted saved pixels are never cropped or stretched");
  }
  assert.deepEqual(p.assets, before.assets);
  assert.deepEqual(p.scenes.map(scene => [scene.draft, scene.dialogue, scene.cast]), before.scenes.map(scene => [scene.draft, scene.dialogue, scene.cast]));
  assert.deepEqual(p, fitted, "rendering does not rewrite the fitted project");
});

test("generation, book, scene previews and downloads share the same frame and protected art rectangle", () => {
  const p = fixture(); fitMangaPages(p);
  const before = structuredClone(p), frames = mangaPageFrames(p), plan = artPlan(p, { rtl: false });
  assert.equal(plan.length, frames.length);
  plan.forEach((item, i) => {
    assert.deepEqual(item.frame, frames[i]);
    const ratio = item.frame.art.w / item.frame.art.h;
    assert.equal(item.size, ratio >= 1.25 ? "1536x1024" : ratio <= .8 ? "1024x1536" : "1024x1024");
  });
  for (const scene of p.scenes) for (const panel of renderScenePanels(p, scene.id, { rtl: false })) {
    const expected = frames.find(frame => frame.sceneId === scene.id && frame.key === panel.key);
    const view = attrs(panel.svg.match(/<svg[^>]*>/)[0]).viewBox.split(" ").map(Number);
    near(view[2], expected.w); near(view[3], expected.h);
    const actual = renderedCells([panel.svg])[0];
    for (const field of ["x", "y", "w", "h"]) near(actual.art[field], expected.art[field]);
  }
  const pages = renderPages(p, { rtl: false }), exported = mangaHTML(p);
  assert.ok(pages.every(svg => exported.includes(svg)), "download includes the exact book pages");
  assert.deepEqual(p, before);
});

test("saved-art freshness survives orientation changes from fitting but still detects authored changes", () => {
  const p = fixture(), original = artPlan(p, { rtl: false });
  for (const item of original) {
    const scene = p.scenes.find(scene => scene.id === item.sceneId), data = p.assets[scene.mangaArt[item.key]].data;
    (scene.mangaArtSources ??= {})[item.key] = captureArtworkJob(p, original, item).source + ":" + imageHash(p, data);
  }
  assert.ok(original.every(item => artworkIsCurrent(p, original, item)));
  fitMangaPages(p);
  const fitted = artPlan(p, { rtl: false });
  assert.ok(fitted.some((item, i) => item.size !== original[i].size), "exercise changed request orientations");
  assert.ok(fitted.every(item => artworkIsCurrent(p, fitted, item)), "same pictures and authored inputs remain current");
  p.scenes[0].settingDescription = "The identical action now takes place inside a tiled station with a red clock.";
  const changed = artPlan(p, { rtl: false });
  assert.ok(changed.filter(item => item.sceneId === p.scenes[0].id).some(item => !artworkIsCurrent(p, changed, item)),
    "orientation compatibility cannot hide a real authored scene change");
});

test("moving a bubble and replacing generated pictures cannot repaginate the frozen plan", () => {
  const p = fixture(); fitMangaPages(p);
  const initial = mangaPageFrames(p).map(shape), seed = structuredClone(p.mangaPageFit);
  const target = speechTargets(p)[0];
  assert.ok(target);
  assert.ok(setMangaSpeechPosition(p, target, { x: .5, y: .45, anchor: { x: .5, y: .45 } }));
  assert.deepEqual(mangaPageFrames(p).map(shape), initial, "a drag does not change the coordinate frame beneath it");
  p.assets["11111111-1111-4111-8111-111111111110"].data = picture(2, 7);
  p.assets["11111111-1111-4111-8111-111111111111"].data = picture(7, 2);
  assert.deepEqual(mangaPageFrames(p).map(shape), initial, "new model output ratios cannot reflow an already selected plan");
  assert.deepEqual(p.mangaPageFit, seed);
  const current = renderedCells(renderPages(p, { rtl: false }));
  current.forEach((frame, i) => {
    near(frame.x, initial[i][2], .051); near(frame.y, initial[i][3], .051);
    near(frame.w, initial[i][4], .051); near(frame.h, initial[i][5], .051);
  });
});
