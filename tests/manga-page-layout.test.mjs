import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chapterBeats, layoutPages, layoutDisplayPages, renderPages, artPlan, mangaLetteringLanes, mangaLetteringMinHeight, PAGE } from "../src/writing/manga-render.js";
import { reflowComicPage } from "../src/writing/manga-page-layout.js";
import { artworkIsCurrent, captureArtworkJob, imageHash } from "../src/writing/art-job.js";
import { makePNG } from "../scripts/png.mjs";

const source = JSON.parse(readFileSync(new URL("../docs/test-stories/the-empty-envelope.mangamation.json", import.meta.url), "utf8"));
const story = () => structuredClone(source.project || source);
const identity = beat => `${beat.sceneId}:${beat.key}`;
const bounds = cell => ({
  x0: Math.min(...cell.pts.map(point => point[0])), x1: Math.max(...cell.pts.map(point => point[0])),
  y0: Math.min(...cell.pts.map(point => point[1])), y1: Math.max(...cell.pts.map(point => point[1])),
});
const safeBounds = cell => ({
  x0: Math.max(cell.pts[0][0], cell.pts[3][0], PAGE.side),
  x1: Math.min(cell.pts[1][0], cell.pts[2][0], PAGE.w - PAGE.side),
  y0: Math.max(cell.pts[0][1], cell.pts[1][1], PAGE.top),
  y1: Math.min(cell.pts[2][1], cell.pts[3][1], PAGE.h - PAGE.bottom),
});
const EPS = 1e-5;
const overlaps = (a, b) => a.x0 < b.x1 - EPS && a.x1 > b.x0 + EPS && a.y0 < b.y1 - EPS && a.y1 > b.y0 + EPS;

function checkPages(pages, beats, options = {}) {
  assert.deepEqual(pages.flatMap(page => page.cells.map(cell => identity(cell.beat))), beats.map(identity), "every authored panel appears exactly once in source order");
  for (const page of pages) {
    const safe = page.cells.map(safeBounds);
    for (let index = 0; index < page.cells.length; index++) {
      const cell = page.cells[index], box = bounds(cell), area = safe[index];
      assert.equal(cell.pts.length, 4);
      assert.ok(cell.pts.flat().every(Number.isFinite));
      assert.ok(box.x0 >= -PAGE.bleed - EPS && box.x1 <= PAGE.w + PAGE.bleed + EPS && box.y0 >= -PAGE.bleed - EPS && box.y1 <= PAGE.h + PAGE.bleed + EPS, "frames stay within page/intentional bleed bounds");
      assert.ok(area.x1 > area.x0 && area.y1 > area.y0);
      for (const previous of safe.slice(0, index)) assert.equal(overlaps(area, previous), false, "panel interiors do not overlap");
      const width = area.x1 - area.x0, height = area.y1 - area.y0;
      const lanes = mangaLetteringLanes(cell.beat, width, { ...options, height });
      assert.ok(lanes.height <= height * .3 + EPS, "measured lettering leaves at least 70% of the frame for illustration");
      const blocks = [...lanes.top.blocks, ...lanes.bottom.blocks.map(block => ({ ...block, y: height - lanes.bottom.height + block.y }))];
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i], rect = { x0: block.x, y0: block.y, x1: block.x + block.w, y1: block.y + block.h };
        assert.ok(rect.x0 >= -EPS && rect.x1 <= width + EPS && rect.y0 >= -EPS && rect.y1 <= height + EPS);
        assert.ok(rect.y1 <= lanes.top.height + EPS || rect.y0 >= height - lanes.bottom.height - EPS, "words stay outside the artwork rectangle");
        for (const other of blocks.slice(0, i)) assert.equal(overlaps(rect, { x0: other.x, y0: other.y, x1: other.x + other.w, y1: other.y + other.h }), false);
      }
    }
  }
}

test("the readable mystery keeps its exact panels while gaining a mixed page instead of repeated strips", () => {
  const p = story(), before = structuredClone(p), beats = chapterBeats(p), untouched = structuredClone(beats);
  const options = { rtl: false, personas: p.personas }, pages = layoutPages(beats, options);
  checkPages(pages, beats, options);
  assert.ok(pages.length <= 4, "variation does not require an extra page per frame");
  assert.ok(pages.some(page => page.cells.some((cell, i) => i && Math.abs(bounds(cell).y0 - bounds(page.cells[i - 1]).y0) < EPS)), "at least one adjacent pair shares a readable horizontal row");
  assert.ok(pages.some(page => {
    const widths = page.cells.map(cell => safeBounds(cell).x1 - safeBounds(cell).x0);
    return widths.some(width => width > (PAGE.w - PAGE.side * 2) * .9) && widths.some(width => width < (PAGE.w - PAGE.side * 2) * .7);
  }), "the page has a full-width moment and smaller neighboring frames");
  assert.deepEqual(layoutPages(beats, options), pages, "layout is deterministic");
  assert.deepEqual(beats, untouched); assert.deepEqual(p, before);
});

test("LTR and RTL preserve exact chronological panels, safe lettering and direction within shared rows", () => {
  const p = story(), beats = chapterBeats(p);
  for (const rtl of [false, true]) for (const generatedMode of [true, false]) {
    const options = { rtl, generatedMode, personas: p.personas }, pages = layoutPages(beats, options);
    checkPages(pages, beats, options);
    for (const page of pages) for (let i = 1; i < page.cells.length; i++) {
      const a = bounds(page.cells[i - 1]), b = bounds(page.cells[i]);
      if (Math.abs(a.y0 - b.y0) < EPS && Math.abs(a.y1 - b.y1) < EPS)
        assert.ok(rtl ? a.x0 >= b.x1 - EPS : a.x1 <= b.x0 + EPS, "shared row follows the requested reading direction");
    }
  }
});

const simpleBeat = (kind, index, extra = {}) => ({ key: `panel${index}`, sceneId: "scene", kind, cast: ["a", "b"],
  placements: [{ id: "a", x: 20, y: 50 }, { id: "b", x: 80, y: 50 }], text: "", source: "", dialogue: [], emotions: {}, ...extra });
function measured(beats, rtl = false) {
  return reflowComicPage(beats, { page: PAGE, rtl,
    measure: (beat, width) => mangaLetteringMinHeight(beat, width, { rtl }),
    lettering: (beat, width, height) => mangaLetteringLanes(beat, width, { rtl, height }).height });
}

test("compact reactions share space while a reveal keeps visual emphasis", () => {
  const compact = ["close", "hands", "close", "hands", "close", "close"].map((kind, i) => simpleBeat(kind, i));
  const compactPages = measured(compact);
  checkPages(compactPages, compact);
  assert.ok(compactPages.some(page => page.cells.some(cell => bounds(cell).x1 - bounds(cell).x0 < 400)), "small visual beats can share a row");
  const reveal = [simpleBeat("reveal", 0), simpleBeat("close", 1), simpleBeat("hands", 2)];
  const revealPages = measured(reveal);
  checkPages(revealPages, reveal);
  const cells = revealPages.flatMap(page => page.cells), first = bounds(cells[0]);
  assert.ok(first.x1 - first.x0 >= (PAGE.w - PAGE.side * 2) * .5, "a reveal does not become a narrow sliver");
  assert.deepEqual(measured(reveal), revealPages);
});

test("saved illustration proportions guide placement without cropping or changing the shot", () => {
  const pair = (width, height) => {
    const artwork = "data:image/png;base64," + makePNG(width, height, () => [30, 40, 50]).toString("base64");
    return [simpleBeat("close", 0, { artwork }), simpleBeat("close", 1, { artwork })];
  };
  const landscape = pair(3, 2), portrait = pair(2, 3);
  const widePages = measured(landscape), tallPages = measured(portrait);
  checkPages(widePages, landscape); checkPages(tallPages, portrait);
  assert.equal(widePages[0].signature, "1-1", "landscape artwork gets wide frames");
  assert.equal(tallPages[0].signature, "2", "portraits can share a row instead of becoming wide letterboxes");
  assert.ok([...landscape, ...portrait].every(beat => beat.kind === "close"));
});

test("a crowded exchange affects its measured row without clipping its short neighboring panels", () => {
  const beats = [simpleBeat("close", 0), simpleBeat("two", 1, { dialogue: [
    { speakerId: "b", text: "Keep the original key; the copied one will not fit.", lineIndex: 0 },
    { speakerId: "a", text: "I will keep it safe until tomorrow.", lineIndex: 1 },
  ] }), simpleBeat("hands", 2), simpleBeat("close", 3, { text: "No one knows the hidden code." })];
  const pages = measured(beats);
  checkPages(pages, beats);
  assert.ok(pages.length <= 3);
  assert.equal(pages.flatMap(page => page.cells).filter(cell => cell.beat.key === "panel1").length, 1);
  assert.equal(beats[1].dialogue[0].text, "Keep the original key; the copied one will not fit.");
});

test("a feasible five-panel conversation does not strand its ordinary final reply", () => {
  const exchange = [
    { speakerId: "b", text: "Keep it safe.", lineIndex: 0 },
    { speakerId: "a", text: "I will.", lineIndex: 1 },
  ];
  const beats = [
    simpleBeat("establish", 0, { text: "No one knows the hidden code." }),
    simpleBeat("close", 1, { text: "No one knows the hidden code." }),
    simpleBeat("two", 2, { dialogue: structuredClone(exchange) }),
    simpleBeat("two", 3, { dialogue: structuredClone(exchange) }),
    simpleBeat("close", 4, { dialogue: [{ speakerId: "a", text: "I will stay.", lineIndex: 2 }] }),
  ];
  const pages = measured(beats);
  checkPages(pages, beats);
  assert.equal(pages.length, 2, "a third page is not needed to avoid the orphan");
  assert.deepEqual(pages.map(page => page.cells.length), [3, 2], "the final reply shares a page with its preceding exchange");
});

test("mixed pages retain saved pixels and provenance and render the same protected artwork geometry", () => {
  const p = story(), data = "data:image/png;base64," + makePNG(3, 2, () => [70, 80, 90]).toString("base64");
  p.assets["asset-layout"] = { name: "Saved illustration.png", data };
  for (const item of artPlan(p, { rtl: false })) {
    const scene = p.scenes.find(scene => scene.id === item.sceneId);
    (scene.mangaArt ??= {})[item.key] = "asset-layout";
  }
  const plan = artPlan(p, { rtl: false });
  for (const item of plan) {
    const scene = p.scenes.find(scene => scene.id === item.sceneId), job = captureArtworkJob(p, plan, item);
    (scene.mangaArtSources ??= {})[item.key] = job.source + ":" + imageHash(p, data);
  }
  const before = structuredClone(p), pages = renderPages(p, { rtl: false });
  const layouts = layoutDisplayPages(chapterBeats(p).map(beat => ({ ...beat, artwork: data })), { rtl: false, personas: p.personas });
  assert.equal(pages.length, layouts.length);
  const attr = (markup, name) => Number(markup.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1]);
  pages.forEach((svg, pageIndex) => {
    const rectangles = [...svg.matchAll(/<g class="m-panel-art"([^>]+)>/g)].map(match => match[1]);
    assert.equal(rectangles.length, layouts[pageIndex].cells.length);
    rectangles.forEach((markup, index) => {
      const safe = safeBounds(layouts[pageIndex].cells[index]);
      assert.ok(attr(markup, "data-art-height") >= 120 - EPS, "compact frames retain visible artwork without inflating a text quota");
      assert.ok(attr(markup, "data-art-width") > 0);
      assert.ok(attr(markup, "data-art-height") <= safe.y1 - safe.y0 + EPS);
    });
    assert.ok([...svg.matchAll(/<image class="m-generated-panel"[^>]+>/g)].every(([image]) => image.includes('preserveAspectRatio="xMidYMid meet"')));
    assert.match(svg, /m-outside-lettering/);
    const letters = [...svg.matchAll(/<g class="m-panel-lettering [^"]+"[^>]*>([\s\S]*?<\/g>)<\/g>/g)].map(match => match[1]).join("");
    for (const [tag] of letters.matchAll(/<text\b[^>]+>/g))
      if (!tag.includes('class="m-speaker-name"')) assert.equal(attr(tag, "font-size"), 14, "compact lettering keeps its readable font size");
  });
  assert.ok(plan.every(item => artworkIsCurrent(p, plan, item)));
  assert.deepEqual(p, before, "rendering does not rewrite artwork, source hashes, authoring or positions");
});
