import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { filledComicPages } from "../src/writing/manga-filled-layout.js";

const PAGE = { w: 640, h: 905, top: 38, bottom: 48, side: 30, gx: 9, gy: 16 };
const near = (a, b) => assert.ok(Math.abs(a - b) < .00001, `${a} should equal ${b}`);
const area = cell => ({ x: cell.pts[0][0], y: cell.pts[0][1], w: cell.pts[1][0] - cell.pts[0][0], h: cell.pts[3][1] - cell.pts[0][1] });
const beat = (i, extra = {}) => ({ key: `p${i}`, sceneId: "scene", kind: "two", layoutAspect: 1, ...extra });
const overlap = (a, b) => a.x < b.x + b.w - .001 && a.x + a.w > b.x + .001 && a.y < b.y + b.h - .001 && a.y + a.h > b.y + .001;
const coordinates = pages => pages.map(page => page.cells.map(cell => [cell.beat.key, cell.pts, cell.artAspect]));

function verify(pages, beats, page = PAGE) {
  assert.ok(pages);
  assert.deepEqual(pages.flatMap(page => page.cells.map(cell => cell.beat)), beats, "each source beat occurs exactly once in order");
  for (const result of pages) {
    assert.equal(result.filled, true); assert.equal(result.compact, true);
    assert.ok(result.cells.length >= 1 && result.cells.length <= 6);
    const boxes = result.cells.map(area);
    near(Math.min(...boxes.map(box => box.x)), page.side);
    near(Math.max(...boxes.map(box => box.x + box.w)), page.w - page.side);
    near(Math.min(...boxes.map(box => box.y)), page.top);
    near(Math.max(...boxes.map(box => box.y + box.h)), page.h - page.bottom);
    boxes.forEach((box, i) => {
      assert.ok(Object.values(box).every(Number.isFinite));
      assert.ok(box.w >= Math.min(220, page.w - 2 * page.side) - .001);
      assert.ok(box.x >= page.side - .001 && box.y >= page.top - .001);
      assert.ok(box.x + box.w <= page.w - page.side + .001 && box.y + box.h <= page.h - page.bottom + .001);
      assert.ok(box.h >= result.cells[i].letteringHeight + 120 - .001, "text keeps a real illustration area");
      for (const prior of boxes.slice(0, i)) assert.ok(!overlap(box, prior), "panels never overlap");
    });
    // Every elementary empty rectangle is part of a narrow horizontal or
    // vertical gutter; there is no empty bottom or abandoned column region.
    const xs = [...new Set(boxes.flatMap(box => [box.x, box.x + box.w]))].sort((a, b) => a - b);
    const ys = [...new Set(boxes.flatMap(box => [box.y, box.y + box.h]))].sort((a, b) => a - b);
    for (let x = 1; x < xs.length; x++) for (let y = 1; y < ys.length; y++) {
      const cx = (xs[x - 1] + xs[x]) / 2, cy = (ys[y - 1] + ys[y]) / 2;
      if (boxes.some(box => cx > box.x - .00001 && cx < box.x + box.w + .00001 && cy > box.y - .00001 && cy < box.y + box.h + .00001)) continue;
      assert.ok(xs[x] - xs[x - 1] <= page.gx + .001 || ys[y] - ys[y - 1] <= page.gy + .001,
        "only the configured gutters may remain empty");
    }
  }
}

test("mixed artwork preferences produce full-area comic pages without empty bottoms or copied beats", () => {
  const beats = Array.from({ length: 42 }, (_, i) => beat(i, { kind: i % 5 ? "two" : "establish", layoutAspect: [1.5, 1, 2 / 3][i % 3] }));
  const before = structuredClone(beats), options = { page: PAGE, measure: () => 164, lettering: () => 44 };
  const pages = filledComicPages(beats, options);
  verify(pages, beats);
  assert.ok(pages.every(page => page.cells.length >= 2));
  assert.ok(new Set(pages.map(page => page.signature)).size >= 3, "different content creates varied arrangements");
  assert.ok(pages.some(page => /tall-/.test(page.signature)), "tall and stacked comic compositions are available");
  for (const page of pages) page.cells.forEach(cell => {
    const box = area(cell);
    near(cell.artAspect, box.w / (box.h - 44));
    assert.equal(cell.beat, beats.find(beat => beat.key === cell.beat.key));
  });
  assert.deepEqual(filledComicPages(beats, options), pages);
  assert.deepEqual(beats, before);
});

test("chronology mirrors for right-to-left while both directions fill exactly the same page", () => {
  const beats = Array.from({ length: 11 }, (_, i) => beat(i, { layoutAspect: [2 / 3, 1.5, 1.5][i % 3] }));
  const options = { page: PAGE, measure: () => 148, lettering: () => 28 };
  const ltr = filledComicPages(beats, options), rtl = filledComicPages(beats, { ...options, rtl: true });
  verify(ltr, beats); verify(rtl, beats);
  assert.equal(ltr.length, rtl.length);
  for (let p = 0; p < ltr.length; p++) for (let i = 0; i < ltr[p].cells.length; i++) {
    const left = area(ltr[p].cells[i]), right = area(rtl[p].cells[i]);
    near(right.x, PAGE.w - left.x - left.w); near(right.y, left.y); near(right.w, left.w); near(right.h, left.h);
  }
});

test("adjacent pages rebalance an awkward final remainder instead of leaving a lone reply", () => {
  const beats = Array.from({ length: 7 }, (_, i) => beat(i));
  const pages = filledComicPages(beats, { page: PAGE, measure: () => 164, lettering: () => 44 });
  verify(pages, beats);
  assert.equal(pages.length, 2);
  assert.ok(pages.every(page => page.cells.length >= 3), "seven beats divide into two balanced pages");
  const one = [beat(0, { kind: "reveal", layoutAspect: 1.5 })];
  const hero = filledComicPages(one, { page: PAGE });
  verify(hero, one);
  near(area(hero[0].cells[0]).w, 580); near(area(hero[0].cells[0]).h, 819);
});

test("frozen aspect preferences keep the shared plan stable while saved art and bubble positions change", () => {
  const beats = Array.from({ length: 15 }, (_, i) => beat(i, { layoutAspect: undefined, requestedAspect: [1, 1.5, 2 / 3][i % 3] }));
  const options = { page: PAGE, measure: clean => {
    assert.equal(clean.artwork, undefined); assert.equal(clean.speechPositions, undefined); assert.equal(clean.thoughtPositions, undefined);
    return 164;
  }, lettering: () => 44 };
  const before = filledComicPages(beats, options);
  for (const item of beats) {
    item.artwork = `newly-generated-${item.key}`;
    item.speechPositions = { s0: { x: .25, y: .5 } };
    item.thoughtPositions = { t1: { x: .75, y: .2 } };
  }
  const after = filledComicPages(beats, options);
  assert.deepEqual(coordinates(after), coordinates(before));
  beats[0].layoutAspect = 1.5;
  beats[0].requestedAspect = 1.5;
  const seeded = coordinates(filledComicPages(beats, options));
  beats[0].requestedAspect = .5;
  assert.deepEqual(coordinates(filledComicPages(beats, options)), seeded, "frozen layoutAspect wins over later request metadata");
});

test("readable text, image-thought columns and scene boundaries constrain the tiling without shrinking type", () => {
  const beats = Array.from({ length: 13 }, (_, i) => beat(i, { sceneId: i < 6 ? "one" : "two", sceneTitle: i === 6 ? "Later" : undefined,
    words: i % 4 * 8 + 14, visualThought: i === 3, layoutAspect: [1.5, 1, 2 / 3][i % 3] }));
  const lettering = (beat, width) => 20 + Math.ceil(beat.words * 7 / (width - 32)) * 22;
  const pages = filledComicPages(beats, { page: PAGE, measure: (beat, width) => lettering(beat, width) + 120,
    lettering, illustrationWidth: (beat, width) => beat.visualThought ? width * .54 : width });
  verify(pages, beats);
  for (const page of pages) for (const cell of page.cells) {
    const box = area(cell), letters = lettering(cell.beat, box.w);
    assert.equal(cell.letteringHeight, letters);
    near(cell.artAspect, box.w * (cell.beat.visualThought ? .54 : 1) / (box.h - letters));
    if (cell.beat.sceneTitle) assert.equal(box.x, PAGE.side, "new scenes start their own horizontal group");
  }
});

test("impossible lettering and malformed geometry return a safe failure instead of clipped content", () => {
  assert.equal(filledComicPages([beat(0)], { page: PAGE, measure: () => 900 }), null);
  assert.equal(filledComicPages([beat(0)], { page: PAGE, lettering: () => 800 }), null);
  assert.equal(filledComicPages([beat(0)], { page: PAGE, lettering: () => NaN }), null);
  assert.equal(filledComicPages([beat(0)], { page: { ...PAGE, w: 20 } }), null);
  assert.equal(filledComicPages([beat(0)], { page: PAGE, illustrationWidth: () => 9999 }), null);
  assert.deepEqual(filledComicPages([], { page: PAGE }), []);
  assert.equal(filledComicPages(null, { page: PAGE }), null);
  const narrow = { ...PAGE, w: 300 };
  const beats = [beat(0), beat(1), beat(2)];
  verify(filledComicPages(beats, { page: narrow }), beats, narrow);
});

test("planning 1,200 panels remains bounded and exact", () => {
  const beats = Array.from({ length: 1200 }, (_, i) => beat(i, { sceneId: `scene${Math.floor(i / 30)}`, layoutAspect: [1.5, 1, 2 / 3][i % 3] }));
  let measures = 0, letters = 0;
  const started = performance.now();
  const pages = filledComicPages(beats, { page: PAGE, measure: () => { measures++; return 164; }, lettering: () => { letters++; return 44; } });
  const elapsed = performance.now() - started;
  verify(pages, beats);
  assert.ok(measures <= beats.length * 12, `cached width measurements remain linear: ${measures}`);
  assert.ok(letters <= beats.length * 1800, `candidate checks remain bounded: ${letters}`);
  assert.ok(elapsed < 4000, `1,200 panels planned in ${elapsed.toFixed(0)}ms`);
});
