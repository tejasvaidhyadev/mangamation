import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { artPlan, chapterBeats, layoutPages, layoutDisplayPages, mangaLetteringLanes, captureMangaBubbleAnchors,
  renderPages, renderScenePanels, PAGE } from "../src/writing/manga-render.js";
import { captureArtworkJob, artworkIsCurrent, imageHash } from "../src/writing/art-job.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { makePNG } from "../scripts/png.mjs";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";

const picture = "data:image/png;base64," + makePNG(3, 3, () => [60, 80, 110]).toString("base64");
const attrs = markup => Object.fromEntries([...markup.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const identity = beat => `${beat.sceneId}:${beat.key}`;
const options = p => ({ rtl: false, personas: p.personas });
const paintedBeats = p => chapterBeats(p).map(beat => ({ ...beat,
  artwork: p.assets[p.scenes.find(scene => scene.id === beat.sceneId).mangaArt?.[beat.key]]?.data }));
const coordinates = pages => pages.map(page => page.cells.map(cell => ({ id: identity(cell.beat), pts: cell.pts })));
const near = (a, b) => assert.ok(Math.abs(a - b) < .00001, `${a} should equal ${b}`);
function safe(cell) {
  const [a, b, c, d] = cell.pts;
  const x = Math.max(a[0], d[0], PAGE.side), y = Math.max(a[1], b[1], PAGE.top);
  return { x, y, w: Math.min(b[0], c[0], PAGE.w - PAGE.side) - x,
    h: Math.min(c[1], d[1], PAGE.h - PAGE.bottom) - y };
}
function fixture() {
  const p = JSON.parse(readFileSync(new URL("../docs/test-stories/mind-the-gulf-reference-demo.mangamation.json", import.meta.url), "utf8"));
  p.assets.compactPicture = { name: "Saved square panel.png", data: picture };
  for (const beat of chapterBeats(p))
    (p.scenes.find(scene => scene.id === beat.sceneId).mangaArt ??= {})[beat.key] = "compactPicture";
  return p;
}
const speech = (pages, target) => pages.flatMap(svg => [...svg.matchAll(/<g class="m-edit"([^>]*)>/g)].map(match => attrs(match[1])))
  .find(group => group["data-panel"] === target.panel && group["data-scene"] === target.scene && group["data-speech-index"] === String(target.speechIndex));
const rect = (group, prefix = "data-drag-") => ({ x: +group[prefix + "x"], y: +group[prefix + "y"], w: +group[prefix + "width"], h: +group[prefix + "height"] });
const anchor = group => {
  const bubble = rect(group), image = rect(group, "data-drag-art-");
  return { x: (bubble.x + bubble.w / 2 - image.x) / image.w, y: (bubble.y + bubble.h / 2 - image.y) / image.h };
};

test("the complete reference story uses fewer pages without changing panels, source order or exported composition", () => {
  const p = fixture();
  // Reproduce the square/landscape/portrait mix requested for this complete
  // story instead of pretending all 41 generated pictures are identical.
  for (const item of artPlan(p, { rtl: false })) {
    const [width, height] = item.size.split("x").map(Number), key = `ratio-${item.size}`;
    p.assets[key] ??= { name: item.size, data: "data:image/png;base64," + makePNG(width / 512, height / 512, () => [60, 80, 110]).toString("base64") };
    p.scenes.find(scene => scene.id === item.sceneId).mangaArt[item.key] = key;
  }
  const before = structuredClone(p), beats = paintedBeats(p);
  const legacy = layoutPages(beats, options(p)), compact = layoutDisplayPages(beats, options(p));
  assert.equal(beats.length, 41, "exercise the full portable five-scene story");
  assert.ok(compact.length < legacy.length, "saved artwork packs more closely while keeping room for readable frames");
  assert.deepEqual(compact.flatMap(page => page.cells.map(cell => identity(cell.beat))), beats.map(identity));
  const rendered = renderPages(p, { rtl: false });
  assert.equal(rendered.length, compact.length);
  const renderedIds = rendered.flatMap(svg => [...svg.matchAll(/<g data-beat="([^"]+)" data-scene="([^"]+)"/g)].map(([, key, scene]) => `${scene}:${key}`));
  assert.deepEqual(renderedIds, beats.map(identity));
  assert.equal(new Set(renderedIds).size, beats.length, "no copied or omitted frames");
  assert.deepEqual(renderPages(p, { rtl: false }), rendered, "repeat rendering is stable");
  const exported = mangaHTML(p);
  assert.ok(rendered.every(svg => exported.includes(svg)));
  assert.deepEqual(p, before, "compacting does not rewrite story, pictures or author positions");
});

test("compact frames keep complete pixels and fixed-size text while generation requests remain unchanged", () => {
  const p = fixture(), plan = artPlan(p, { rtl: false });
  const jobs = plan.map(item => captureArtworkJob(p, plan, item));
  plan.forEach((item, index) => {
    const scene = p.scenes.find(scene => scene.id === item.sceneId);
    (scene.mangaArtSources ??= {})[item.key] = jobs[index].source + ":" + imageHash(p, picture);
  });
  const before = structuredClone(p), compact = layoutDisplayPages(paintedBeats(p), options(p));
  renderPages(p, { rtl: false }).forEach((svg, pageIndex) => {
    const images = [...svg.matchAll(/<image class="m-generated-panel"[^>]+>/g)].map(match => attrs(match[0]));
    assert.equal(images.length, compact[pageIndex].cells.length);
    images.forEach((image, index) => {
      const cell = compact[pageIndex].cells[index], area = safe(cell);
      const left = Math.min(...cell.pts.map(point => point[0])), top = Math.min(...cell.pts.map(point => point[1]));
      assert.equal(image.href, picture); assert.equal(image.preserveAspectRatio, "xMidYMid meet");
      assert.ok(+image.height >= 120 - .001);
      assert.ok(left + +image.x >= area.x - .001 && left + +image.x + +image.width <= area.x + area.w + .001);
      assert.ok(top + +image.y >= area.y - .001 && top + +image.y + +image.height <= area.y + area.h + .001);
    });
    for (const [, words] of svg.matchAll(/<g class="m-panel-lettering [^"]+"[^>]*>([\s\S]*?<\/g>)<\/g>/g))
      for (const [tag] of words.matchAll(/<text\b[^>]+>/g))
        if (!tag.includes('class="m-speaker-name"')) assert.equal(+attrs(tag)["font-size"], 14);
  });
  const afterPlan = artPlan(p, { rtl: false });
  assert.deepEqual(afterPlan, plan);
  assert.deepEqual(afterPlan.map(item => captureArtworkJob(p, afterPlan, item).source), jobs.map(job => job.source));
  assert.ok(afterPlan.every(item => artworkIsCurrent(p, afterPlan, item)));
  assert.deepEqual(p, before);
});

function legacyTarget(p) {
  for (const page of layoutPages(paintedBeats(p), options(p))) for (const cell of page.cells) {
    const area = safe(cell), lanes = mangaLetteringLanes(cell.beat, area.w, { ...options(p), height: area.h });
    if (lanes.bottom.blocks.length !== 1 || lanes.bottom.blocks[0].kind !== "dialogue" || area.h - lanes.height < area.w) continue;
    const block = lanes.bottom.blocks[0];
    return { area, lanes, block, target: { scene: cell.beat.sceneId, panel: cell.beat.key,
      speechIndex: block.readingIndex, speaker: block.line?.speakerId } };
  }
  assert.fail("fixture needs a width-limited original frame with one spoken line");
}

test("legacy manual placements keep their image-relative center when old tall pages compact", () => {
  const p = fixture(), { area, lanes, block, target } = legacyTarget(p);
  const position = { x: .45, y: .5 };
  assert.ok(setMangaSpeechPosition(p, target, position));
  const before = structuredClone(p), frames = coordinates(layoutDisplayPages(paintedBeats(p), options(p)));
  // The old square image is width-limited, so its original centered pixel box
  // remains unchanged when the empty spoken lane is released.
  const oldImageY = lanes.top.height + (area.h - lanes.height - area.w) / 2;
  const expected = {
    x: (position.x * (area.w - block.w) + block.w / 2) / area.w,
    y: (position.y * (area.h - block.h) + block.h / 2 - oldImageY) / area.w,
  };
  const book = renderPages(p, { rtl: false });
  const preview = renderScenePanels(p, target.scene, { rtl: false }).map(panel => panel.svg);
  for (const pages of [book, preview]) {
    const group = speech(pages, target); assert.ok(group);
    near(anchor(group).x, expected.x); near(anchor(group).y, expected.y);
  }
  assert.deepEqual(coordinates(layoutDisplayPages(paintedBeats(p), options(p))), frames);
  assert.deepEqual(p, before, "legacy compatibility anchors remain display-only");
});

test("new image-anchored drags preserve page bounds and agree between book, scene preview and export", () => {
  const p = fixture(), { target } = legacyTarget(p);
  const frames = coordinates(layoutDisplayPages(paintedBeats(p), options(p)));
  const plan = artPlan(p, { rtl: false }), hashes = plan.map(item => captureArtworkJob(p, plan, item).source);
  const position = { x: .1, y: .1, anchor: { x: .5, y: .45 } };
  assert.ok(setMangaSpeechPosition(p, target, position));
  const saved = structuredClone(p), book = renderPages(p, { rtl: false });
  const preview = renderScenePanels(p, target.scene, { rtl: false }).map(panel => panel.svg);
  for (const pages of [book, preview]) {
    const group = speech(pages, target); assert.ok(group);
    near(anchor(group).x, position.anchor.x); near(anchor(group).y, position.anchor.y);
  }
  assert.deepEqual(coordinates(layoutDisplayPages(paintedBeats(p), options(p))), frames, "dragging cannot repaginate its own coordinate space");
  assert.ok(book.every(svg => mangaHTML(p).includes(svg))); assert.deepEqual(p, saved);
  const after = artPlan(p, { rtl: false });
  assert.deepEqual(after.map(item => captureArtworkJob(p, after, item).source), hashes);
  assert.ok(setMangaSpeechPosition(p, target, null));
  assert.deepEqual(coordinates(layoutDisplayPages(paintedBeats(p), options(p))), frames, "Reset also preserves panel placement");
});

test("fitted text overlays release only their snapshotted lanes while captions and other words keep their space", () => {
  const beat = { kind: "two", sceneId: "scene", cast: ["a", "b"], emotions: {}, text: "The key belongs to A.",
    dialogue: [{ speakerId: "a", text: "Keep it safe.", lineIndex: 0 }, { speakerId: "b", text: "I will.", lineIndex: 1 }] };
  const entries = mangaLetteringEntries(beat), spoken = entries.findIndex(entry => entry.kind === "dialogue");
  assert.ok(spoken >= 0);
  beat.fitOverlays = [`s${spoken}`, "s255"];
  const original = mangaLetteringLanes(beat, 280, { height: 420 });
  const fitted = mangaLetteringLanes(beat, 280, { height: 420, excludeOverlays: true });
  assert.equal(fitted.overlays.length, 1);
  assert.equal(fitted.overlays[0].readingIndex, spoken);
  assert.ok(fitted.height < original.height);
  const kept = [...fitted.top.blocks, ...fitted.bottom.blocks];
  assert.ok(kept.some(block => block.kind === "caption"), "caption lanes are always protected");
  assert.ok(kept.some(block => block.kind === "dialogue"), "unsnapshotted dialogue still reserves a lane");
  assert.deepEqual([...kept, ...fitted.overlays].sort((a, b) => a.readingIndex - b.readingIndex).map(block => block.text),
    [...original.top.blocks, ...original.bottom.blocks].sort((a, b) => a.readingIndex - b.readingIndex).map(block => block.text));
});

test("an explicit fit tightens a complete story without clipping bubbles, dropping panels or invalidating saved artwork", () => {
  const p = fixture(), plan = artPlan(p, { rtl: false });
  const sources = plan.map(item => captureArtworkJob(p, plan, item).source);
  plan.forEach((item, index) => {
    const scene = p.scenes.find(scene => scene.id === item.sceneId);
    (scene.mangaArtSources ??= {})[item.key] = sources[index] + ":" + imageHash(p, picture);
  });
  for (const beat of chapterBeats(p)) {
    const scene = p.scenes.find(scene => scene.id === beat.sceneId);
    mangaLetteringEntries(beat, { personas: p.personas }).forEach((entry, index) => {
      if (!["dialogue", "thought"].includes(entry.kind)) return;
      const field = entry.kind === "dialogue" ? "mangaSpeechPositions" : "mangaThoughtPositions";
      const key = `${entry.kind === "dialogue" ? "s" : "t"}${index}`;
      ((scene[field] ??= {})[beat.key] ??= {})[key] = { x: .5, y: .5, anchor: { x: .5, y: .45 } };
    });
  }
  const before = renderPages(p, { rtl: false });
  const legacy = coordinates(layoutPages(paintedBeats(p), options(p)));
  assert.ok(fitMangaPages(p));
  const saved = structuredClone(p), fitted = renderPages(p, { rtl: false });
  assert.ok(fitted.length < before.length, `${before.length} pages should fit more closely; got ${fitted.length}`);
  const beatIds = pages => pages.flatMap(svg => [...svg.matchAll(/<g data-beat="([^"]+)" data-scene="([^"]+)"/g)]
    .map(([, panel, scene]) => `${scene}:${panel}`));
  assert.deepEqual(beatIds(fitted), beatIds(before), "every exact panel appears once, in source order");
  const labels = pages => pages.flatMap(svg => [...svg.matchAll(/<g class="m-edit"([^>]*)>/g)].map(match => attrs(match[1])))
    .filter(group => group["data-speech-index"] !== undefined || group["data-thought-index"] !== undefined);
  assert.deepEqual(labels(fitted).map(group => group["aria-label"]), labels(before).map(group => group["aria-label"]));
  for (const group of labels(fitted)) {
    const bubble = rect(group), bounds = rect(group, "data-drag-bound-");
    assert.ok(bubble.x >= bounds.x - .001 && bubble.y >= bounds.y - .001 &&
      bubble.x + bubble.w <= bounds.x + bounds.w + .001 && bubble.y + bubble.h <= bounds.y + bounds.h + .001,
    "complete nameplate, tail and body remain inside the panel");
  }
  assert.deepEqual(coordinates(layoutPages(paintedBeats(p), options(p))), legacy, "the legacy layout fallback remains available unchanged");
  const afterPlan = artPlan(p, { rtl: false });
  const authored = items => items.map(({ frame, size, ...item }) => item);
  assert.deepEqual(authored(afterPlan), authored(plan), "reflow changes frame targets, never story prompts, cast or panel identities");
  assert.ok(afterPlan.every(item => artworkIsCurrent(p, afterPlan, item)), "saved artwork stays current across request-orientation changes");
  const images = fitted.flatMap(svg => [...svg.matchAll(/<image class="m-generated-panel"[^>]*>/g)].map(match => attrs(match[0])));
  assert.equal(images.length, plan.length);
  assert.ok(images.every(image => image.href === picture && image.preserveAspectRatio === "xMidYMid meet"),
    "every unchanged picture stays linked and uncropped until an explicit image adjustment is applied");
  assert.ok(fitted.every(svg => mangaHTML(p).includes(svg)), "downloads use the fitted pages");
  assert.deepEqual(p, saved, "fitted rendering is read-only");
});

test("anchor capture preserves the exact legacy image placement and existing explicit anchors", () => {
  const p = fixture(), { target } = legacyTarget(p);
  assert.ok(setMangaSpeechPosition(p, target, { x: .45, y: .5 }));
  const before = structuredClone(p), rendered = speech(renderPages(p, { rtl: false }), target);
  const captured = captureMangaBubbleAnchors(p);
  const value = captured[target.scene].speechPositions[target.panel][`s${target.speechIndex}`];
  near(value.anchor.x, anchor(rendered).x); near(value.anchor.y, anchor(rendered).y);
  assert.deepEqual(p, before);
  assert.ok(fitMangaPages(p));
  const fitted = speech(renderPages(p, { rtl: false }), target);
  near(anchor(fitted).x, value.anchor.x); near(anchor(fitted).y, value.anchor.y);
  assert.deepEqual(captureMangaBubbleAnchors(p)[target.scene].speechPositions[target.panel][`s${target.speechIndex}`], value);
});
