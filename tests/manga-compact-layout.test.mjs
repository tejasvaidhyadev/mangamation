import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { compactComicPages } from "../src/writing/manga-compact-layout.js";
import { makePNG } from "../scripts/png.mjs";

const PAGE = { w: 640, h: 905, side: 30, top: 38, bottom: 48, gx: 9, gy: 16 };
const picture = (w = 4, h = 4) => "data:image/png;base64," + makePNG(w, h, () => [40, 60, 90]).toString("base64");
const square = picture();
const beat = (i, extra = {}) => ({ key: `p${i}`, sceneId: "s1", kind: "two", artwork: square, ...extra });
const area = cell => ({ x: cell.pts[0][0], y: cell.pts[0][1], w: cell.pts[1][0] - cell.pts[0][0], h: cell.pts[3][1] - cell.pts[0][1] });
const overlaps = (a, b) => a.x < b.x + b.w - .001 && a.x + a.w > b.x + .001 && a.y < b.y + b.h - .001 && a.y + a.h > b.y + .001;
function check(pages, beats, { rtl = false } = {}) {
  assert.ok(pages);
  assert.deepEqual(pages.flatMap(page => page.cells.map(cell => cell.beat)), beats);
  for (const page of pages) {
    assert.ok(page.cells.length <= 6);
    for (let i = 0; i < page.cells.length; i++) {
      const cell = page.cells[i], b = area(cell);
      assert.equal(cell.beat, beats.find(beat => beat.key === cell.beat.key), "the actual source beat is retained");
      assert.ok(cell.pts.flat().every(Number.isFinite));
      assert.ok(b.w > 0 && b.h > 0);
      assert.ok(b.x >= PAGE.side - .001 && b.x + b.w <= PAGE.w - PAGE.side + .001);
      assert.ok(b.y >= PAGE.top - .001 && b.y + b.h <= PAGE.h - PAGE.bottom + .001);
      for (const earlier of page.cells.slice(0, i)) assert.ok(!overlaps(b, area(earlier)));
      if (i && Math.abs(b.y - area(page.cells[i - 1]).y) < .001) {
        const prior = area(page.cells[i - 1]);
        assert.ok(rtl ? b.x + b.w <= prior.x + .001 : prior.x + prior.w <= b.x + .001);
        assert.equal(cell.beat.sceneId, page.cells[i - 1].beat.sceneId, "new scenes start on a separate row");
      }
    }
  }
}

test("42 square panels compact across old page breaks while keeping natural frame heights", () => {
  const beats = Array.from({ length: 42 }, (_, i) => beat(i)), before = structuredClone(beats);
  const options = { page: PAGE, measure: () => 140, lettering: () => 36 };
  const pages = compactComicPages(beats, options);
  check(pages, beats);
  assert.equal(area(pages[0].cells[0]).w, PAGE.w - PAGE.side * 2, "the opening has a full-width illustration");
  assert.ok(pages.length <= 12, `42 panels use ${pages.length} compact pages rather than15`);
  assert.ok(pages.at(-1).cells.length > 1, "no avoidable final solo reply page");
  for (const page of pages) for (const cell of page.cells) {
    const b = area(cell);
    assert.ok(Math.abs(b.h - (b.w + 36)) < .001, "square art gets a square art frame plus its measured lettering");
  }
  assert.deepEqual(compactComicPages(beats, options), pages);
  assert.deepEqual(beats, before);
});

test("actual image proportions guide unequal row widths without cropping or distorting saved artwork", () => {
  const beats = [beat(0, { artwork: picture(6, 4) }), beat(1, { artwork: picture(4, 6) })];
  const page = { ...PAGE, h: 500 };
  const pages = compactComicPages(beats, { page, measure: () => 140, lettering: () => 28 });
  check(pages, beats);
  const pair = pages[0].cells.slice(0, 2).map(area);
  assert.equal(pair[0].y, pair[1].y);
  assert.ok(pair[0].w > pair[1].w, "a landscape picture receives more width than a portrait");
  assert.ok(pair.every(cell => cell.w >= 220), "two-column pictures remain large enough to read");
  assert.ok(Math.abs(pair[0].h - 28 - pair[0].w / 1.5) < .001);
  assert.ok(Math.abs(pair[1].h - 28 - pair[1].w / (2 / 3)) < .001, "each frame fits its own image rather than stretching to the row's taller neighbour");
  assert.ok(pair.every(cell => cell.y + cell.h <= page.h - page.bottom + .001));
  assert.equal(pages[0].cells[0].beat.artwork, beats[0].artwork);
});

test("a broad opening can share its page with the next row instead of stranding half a page", () => {
  const beats = [beat(0, { kind: "establish", artwork: picture(6, 4), letters: 44.4 }),
    beat(1, { letters: 66.8 }), beat(2, { artwork: picture(4, 6), letters: 0 }),
    beat(3, { letters: 66.8 }), beat(4, { artwork: picture(6, 4), letters: 0 })];
  const options = { page: PAGE, measure: beat => beat.letters + 120, lettering: beat => beat.letters };
  const pages = compactComicPages(beats, options);
  check(pages, beats);
  assert.ok(pages[0].cells.length >= 3, "the introductory picture and next two frames fit together");
  const first = area(pages[0].cells[0]), next = pages[0].cells.slice(1, 3).map(area);
  assert.ok(first.w >= .86 * (PAGE.w - 2 * PAGE.side), "the introduction remains prominent");
  assert.ok(first.w < PAGE.w - 2 * PAGE.side, "the width makes room for a complete following row");
  assert.ok(Math.abs(first.h - first.w / 1.5 - 44.4) < .001, "the artwork keeps its natural proportions");
  assert.ok(next.every(frame => frame.y >= first.y + first.h + PAGE.gy - .001));
  assert.ok(next.every(frame => frame.w >= 220), "the following text and portrait keep generous widths");
  assert.ok(Math.max(...next.map(frame => frame.y + frame.h)) > PAGE.h - PAGE.bottom - 65,
    "the opening page uses its available height");
});

test("one tall picture beside two short pictures fills useful space without narrow columns", () => {
  const beats = [beat(0, { artwork: picture(4, 6) }), beat(1, { artwork: picture(6, 4) }),
    beat(2, { artwork: picture(6, 4) }), beat(3), beat(4)];
  for (const rtl of [false, true]) {
    const pages = compactComicPages(beats, { page: PAGE, rtl, opening: false, measure: () => 140, lettering: () => 28 });
    check(pages, beats, { rtl });
    assert.equal(pages.length, 1, "the stacked column brings five readable frames onto one page");
    assert.match(pages[0].signature, /tall-first/);
    const [tall, upper, lower] = pages[0].cells.slice(0, 3).map(area);
    assert.ok(tall.h > upper.h);
    assert.equal(upper.x, lower.x);
    assert.ok(lower.y >= upper.y + upper.h + PAGE.gy - .001);
    assert.ok([tall, upper, lower].every(frame => frame.w >= 220));
  }
});

test("fixed-size text and scene entry rows remain readable in both directions", () => {
  const beats = Array.from({ length: 17 }, (_, i) => beat(i, { sceneId: i < 7 ? "s1" : "s2", sceneTitle: i === 0 || i === 7 ? "Opening" : undefined,
    kind: i % 4 === 0 ? "establish" : "close", words: 18 + i % 3 * 7 }));
  const letters = (beat, width) => Math.ceil(beat.words * 7 / (width - 32)) * 23 + 24;
  for (const rtl of [false, true]) {
    const pages = compactComicPages(beats, { page: PAGE, rtl,
      measure: (beat, width) => letters(beat, width) + 120, lettering: letters });
    check(pages, beats, { rtl });
    for (const page of pages) for (const cell of page.cells) {
      const b = area(cell);
      assert.ok(b.h >= letters(cell.beat, b.w) + 120 - .001);
    }
    for (const page of pages) for (const cell of page.cells) {
      const row = page.cells.filter(other => Math.abs(area(cell).y - area(other).y) < .001);
      assert.ok(row.length <= 2, "text-heavy panels are never squeezed into three narrow columns");
    }
  }
});

test("manual bubble maps cannot move the compact page breaks or frames", () => {
  const beats = Array.from({ length: 20 }, (_, i) => beat(i));
  const measure = (beat, width) => {
    assert.equal(beat.speechPositions, undefined); assert.equal(beat.thoughtPositions, undefined);
    return 140;
  };
  const before = compactComicPages(beats, { page: PAGE, measure, lettering: () => 40 });
  beats[0].speechPositions = { s0: { x: .5, y: .3 } };
  beats[3].thoughtPositions = { t0: { x: .7, y: .8 } };
  const after = compactComicPages(beats, { page: PAGE, measure, lettering: () => 40 });
  assert.deepEqual(after.map(p => p.cells.map(c => [c.beat.key, c.pts])), before.map(p => p.cells.map(c => [c.beat.key, c.pts])));
  assert.deepEqual(after[0].cells[0].beat.speechPositions, beats[0].speechPositions);
});

test("visual-thought art columns, tall portraits and unknown images have bounded natural fallbacks", () => {
  const beats = [beat(0, { thoughtImages: { a: { data: square } } }), beat(1, { artwork: picture(1, 12) }), beat(2, { artwork: "unavailable" })];
  const pages = compactComicPages(beats, { page: PAGE, measure: () => 180, lettering: () => 44,
    illustrationWidth: (beat, width) => beat.thoughtImages ? width * .54 : width });
  check(pages, beats);
  assert.ok(pages.every(page => page.cells.every(cell => area(cell).h <= PAGE.h - PAGE.top - PAGE.bottom)));
  assert.equal(compactComicPages([beat(0)], { page: PAGE, measure: () => 9999 }), null);
  assert.deepEqual(compactComicPages([], { page: PAGE }), []);
});

test("packing 1,200 panels uses bounded work rather than a chapter-wide combinatorial search", () => {
  const beats = Array.from({ length: 1200 }, (_, i) => beat(i, { sceneId: `scene${Math.floor(i / 30)}`, kind: i % 5 === 0 ? "action" : "close" }));
  let calls = 0;
  const started = performance.now();
  const pages = compactComicPages(beats, { page: PAGE, measure: () => { calls++; return 150; }, lettering: () => 36 });
  const elapsed = performance.now() - started;
  check(pages, beats);
  assert.ok(calls < beats.length * 60, `measurement work is bounded: ${calls} calls`);
  assert.ok(elapsed < 3000, `1,200 panels packed in ${elapsed.toFixed(0)} ms`);
});
