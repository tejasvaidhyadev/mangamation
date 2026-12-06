import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { artPlan, chapterBeats, intendedCharacterAnchors, letteringCharacterHeads,
  mangaLetteringLanes, mangaLetteringMinHeight, renderScenePanels } from "../src/writing/manga-render.js";
import { captureArtworkJob } from "../src/writing/art-job.js";

const speaker = block => block.thinkerId || block.line?.speakerId;
const center = block => block.x + block.w / 2;
function beat(lines = [["b", "First."], ["a", "Then."]]) {
  return { kind: "two", sceneId: "scene", cast: ["a", "b"], text: "", source: "", emotions: {},
    placements: [{ id: "a", x: 10, y: 40 }, { id: "b", x: 30, y: 40 }],
    dialogue: lines.map(([speakerId, text, kind], lineIndex) => ({ speakerId, text, lineIndex, ...(kind ? { kind } : {}) })) };
}
function assertSafe(layout, width, height, rtl = false) {
  assert.ok(layout.height <= height * .3 + .001, "at least 70% of the frame remains artwork");
  const blocks = layout.bottom.blocks;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    assert.ok([block.x, block.y, block.w, block.h].every(Number.isFinite));
    assert.ok(block.x >= 0 && block.x + block.w <= width + .001);
    assert.ok(block.y >= 0 && block.y + block.h <= layout.bottom.height + .001);
    if (!i) continue;
    const previous = blocks[i - 1];
    assert.ok(block.y >= previous.y + previous.h || (rtl ? block.x + block.w <= previous.x : block.x >= previous.x + previous.w), "source order is readable without overlapping shapes");
  }
}

test("generated anchors preserve relative staged sides, center solo shots, and tolerate absent placements", () => {
  const b = beat(), before = structuredClone(b);
  assert.deepEqual(intendedCharacterAnchors(b), { a: { x: .25, y: .4 }, b: { x: .75, y: .4 } });
  b.placements.reverse();
  assert.equal(intendedCharacterAnchors(b).a.x, .25);
  assert.equal(intendedCharacterAnchors({ ...b, kind: "close", cast: ["a"] }).a.x, .5);
  assert.equal(intendedCharacterAnchors({ ...b, placements: [] }).b.x, .75);
  assert.equal(intendedCharacterAnchors({ ...b, placements: [{ id: "a", x: NaN }] }).a.x, .25);
  b.placements.reverse(); assert.deepEqual(b, before);
});

test("a right-side speaker followed by a left-side reply wraps down without reversing the exchange", () => {
  const b = beat(), before = structuredClone(b), height = mangaLetteringMinHeight(b, 580);
  const lanes = mangaLetteringLanes(b, 580, { height }), [first, reply] = lanes.bottom.blocks;
  assert.deepEqual(lanes.bottom.blocks.map(speaker), ["b", "a"]);
  assert.equal(center(first), 435); assert.equal(center(reply), 145);
  assert.ok(reply.y >= first.y + first.h);
  assertSafe(lanes, 580, height);
  assert.deepEqual(b, before);
});

test("speech in matching reading order shares a row, and thoughts follow their own thinker", () => {
  for (const rtl of [false, true]) {
    const b = beat(rtl ? [["b", "I wonder.", "thought"], ["a", "Stay."]] : [["a", "I wonder.", "thought"], ["b", "Stay."]]);
    const height = mangaLetteringMinHeight(b, 580, { rtl });
    const lanes = mangaLetteringLanes(b, 580, { rtl, height });
    assert.equal(lanes.bottom.blocks[0].kind, "thought");
    assert.equal(lanes.bottom.blocks[0].thinkerId, rtl ? "b" : "a");
    assert.equal(lanes.bottom.blocks[0].y, lanes.bottom.blocks[1].y);
    assertSafe(lanes, 580, height, rtl);
  }
});

test("Drawings anchors use the rendered foreground figure rather than its opposite staged side", () => {
  const b = { ...beat([["a", "First."], ["b", "Then."]]), front: "a", variant: 1 };
  const width = 580, height = mangaLetteringMinHeight(b, width, { generatedMode: false });
  const lanes = mangaLetteringLanes(b, width, { height, generatedMode: false });
  const heads = letteringCharacterHeads(b, width, height - lanes.height, { generatedMode: false });
  assert.ok(intendedCharacterAnchors(b).a.x < intendedCharacterAnchors(b).b.x, "stage places A left");
  assert.ok(heads.a.x > heads.b.x, "the actual foreground composition puts A right");
  assert.ok(center(lanes.bottom.blocks[0]) > center(lanes.bottom.blocks[1]));
  assertSafe(lanes, width, height);
  b.bubbleSides = { a: "left", b: "right" };
  assert.deepEqual(letteringCharacterHeads(b, width, height - lanes.height, { generatedMode: false }), heads, "generated-image corrections do not mislabel built-in figures");
});

test("narrow widths, missing speakers, and different drawing shapes retain complete bounded lettering", () => {
  for (const generatedMode of [true, false]) for (const width of [124, 180, 356, 580]) for (const variant of [0, 1, 2]) {
    const b = { ...beat([["missing", "Keep the key."], ["a", "I will stay.", "thought"]]), variant };
    const height = mangaLetteringMinHeight(b, width, { generatedMode });
    const lanes = mangaLetteringLanes(b, width, { height, generatedMode });
    assertSafe(lanes, width, height);
    assert.deepEqual(lanes.bottom.blocks.map(block => block.text), ["KEEP THE KEY.", "I WILL STAY."]);
  }
});

test("page expansion cannot steal the 70% artwork area when a built-in shot changes composition", () => {
  for (const width of [220, 356, 580]) for (const variant of [0, 1, 2]) for (const kind of ["two", "ots", "close"]) {
    const b = { ...beat([["a", "Keep the key."], ["b", "I will stay."]]), kind, variant, wide: true, front: "b" };
    const minimum = mangaLetteringMinHeight(b, width, { generatedMode: false });
    for (const height of [minimum, minimum + 50, minimum * 1.5, minimum * 2])
      assertSafe(mangaLetteringLanes(b, width, { generatedMode: false, height }), width, height);
  }
});

test("generated side corrections preserve panel keys, image requests, source text and editable attribution", () => {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  const scene = p.scenes[0];
  Object.assign(scene, { duration: 1, notes: "Two-shot of A and B.", draft: '“Keep the key,” B thinks.\n\n“I will stay,” A says.', dialogue: "" });
  const beforeText = scene.draft, beforePlan = artPlan(p, { rtl: false }), item = beforePlan[0];
  const source = captureArtworkJob(p, beforePlan, item).source;
  const b = chapterBeats(p)[0];
  p.assets["asset-test"] = { name: "Panel", data: "data:image/png;base64,AAAA" };
  scene.mangaArt = { [b.key]: "asset-test" };
  const assignedPlan = artPlan(p, { rtl: false });
  scene.mangaBubbleSides = { [b.key]: { pa: "right", pb: "left" } };
  const afterPlan = artPlan(p, { rtl: false });
  assert.deepEqual(afterPlan, assignedPlan);
  assert.equal(captureArtworkJob(p, afterPlan, afterPlan[0]).source, source);
  assert.equal(scene.draft, beforeText);
  assert.equal(chapterBeats(p)[0].key, b.key);
  assert.deepEqual(chapterBeats(p)[0].bubbleSides, scene.mangaBubbleSides[b.key]);
  const svg = renderScenePanels(p, scene.id, { rtl: false })[0].svg;
  assert.match(svg, /class="m-thought-body"/);
  for (const id of ["pa", "pb"]) assert.ok(new RegExp(`<g class="m-edit"[^>]*data-speaker="${id}"[^>]*data-panel="${b.key}"`).test(svg), id);
  assert.match(svg, /data-from="speech"/);
});
