import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { artPlan, chapterBeats, mangaLetteringLanes, renderPages, renderScenePanels,
  speakerBadgeLayout, speechTailPoints } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { makePNG } from "../scripts/png.mjs";

const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const groups = svg => [...svg.matchAll(/<g class="m-edit"([^>]*)>([\s\S]*?)<\/g>/g)]
  .map(match => ({ ...attrs(match[1]), content: match[2], raw: match[0] }));
const speeches = svg => groups(svg).filter(group => group["data-speech-index"] !== undefined);
const rect = (group, prefix = "data-drag-") => ({ x: +group[prefix + "x"], y: +group[prefix + "y"], w: +group[prefix + "width"], h: +group[prefix + "height"] });
const contains = (a, b) => b.x >= a.x - .001 && b.y >= a.y - .001 && b.x + b.w <= a.x + a.w + .001 && b.y + b.h <= a.y + a.h + .001;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const box = tag => { const a = attrs(tag); return { x: +a.x, y: +a.y, w: +a.width, h: +a.height }; };
const fixedLettering = svg => groups(svg).filter(g => g["data-speech-index"] === undefined).map(({ content, raw, ...address }) => ({
  address: Object.fromEntries(Object.entries(address).filter(([key]) => !key.startsWith("data-drag-drop-art-"))),
  body: content.match(/<rect class="m-(?:thought-body|caption-area)"[^>]+>/)?.[0],
  words: [...content.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(match => match[1]),
}));
function story() {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft: 'A says, “Keep the key.” B thinks, “I must stay.”', dialogue: "", notes: "Two-shot of A and B.", expressions: {} });
  p.assets.picture = { name: "Panel.png", data: "data:image/png;base64," + makePNG(3, 2, () => [70, 90, 120]).toString("base64") };
  for (const b of chapterBeats(p)) (p.scenes[0].mangaArt ??= {})[b.key] = "picture";
  const targetBeat = chapterBeats(p).find(b => mangaLetteringEntries(b, { personas: p.personas }).some(e => e.kind === "dialogue"));
  const entries = mangaLetteringEntries(targetBeat, { personas: p.personas });
  const speechIndex = entries.findIndex(e => e.kind === "dialogue");
  return { p, target: { scene: targetBeat.sceneId, panel: targetBeat.key, speechIndex, speaker: entries[speechIndex].line.speakerId } };
}
const panel = (p, target, art = true) => renderScenePanels(p, target.scene, { rtl: false, art }).find(x => x.key === target.panel).svg;

test("speaker badges stay in existing padding, avoid tails, and keep full long names accessible", () => {
  const beat = { kind: "close", sceneId: "s", cast: ["a"], emotions: {}, text: "", dialogue: [{ speakerId: "a", text: "No.", lineIndex: 0 }] };
  const block = mangaLetteringLanes(beat, 160, { height: 400 }).bottom.blocks[0], before = structuredClone(block);
  for (const head of [{ x: block.x + block.w / 2, y: -100 }, { x: 1000, y: 1000 }, { x: -1000, y: -1000 }]) {
    const badge = speakerBadgeLayout(block, "Professor Long-Named Character", head);
    assert.equal(badge.size, 10); assert.match(badge.label, /…$/);
    assert.equal(badge.fullName, "Professor Long-Named Character");
    assert.ok(contains(block, badge));
    const points = speechTailPoints(block, head);
    const tail = { x: Math.min(...points.map(p => p[0])) - 1, y: Math.min(...points.map(p => p[1])) - 1,
      w: Math.max(...points.map(p => p[0])) - Math.min(...points.map(p => p[0])) + 2,
      h: Math.max(...points.map(p => p[1])) - Math.min(...points.map(p => p[1])) + 2 };
    assert.ok(!overlaps(badge, tail), "the speaker name cannot conceal the tail");
  }
  assert.equal(speakerBadgeLayout(block, "", null), null);
  assert.equal(speakerBadgeLayout(block, undefined, null), null);
  assert.equal(speakerBadgeLayout({ ...block, kind: "caption" }, "A", null), null);
  assert.deepEqual(block, before);
});

test("dialogue and thought bubbles identify the actual speaker without changing source or captions", () => {
  const { p } = story(), before = structuredClone(p);
  const svg = renderScenePanels(p, p.scenes[0].id, { rtl: false }).map(x => x.svg).join("");
  const speech = speeches(svg)[0], thought = groups(svg).find(g => g["data-thought"] === "true");
  assert.match(speech.content, /class="m-speaker-name"[^>]*>A<\/text>/);
  assert.match(speech["aria-label"], /A says:.*Move speech bubble; drag or use arrow keys/);
  assert.match(thought["aria-label"], /B thinks:.*Move thought bubble; drag or use arrow keys/);
  assert.match(thought.content, /class="m-speaker-name"[^>]*>B<\/text>/);
  for (const g of groups(svg).filter(g => g["data-speech-index"] === undefined && g["data-thought"] !== "true"))
    assert.doesNotMatch(g.content, /m-speaker-name/);
  assert.deepEqual(p, before);
  const longName = "Professor Long-Named Character";
  p.personas[0].name = longName;
  p.scenes[0].draft = `${longName} says, “No.”`;
  const named = renderScenePanels(p, p.scenes[0].id, { rtl: false }).flatMap(x => speeches(x.svg))[0];
  assert.match(named["aria-label"], /Professor Long-Named Character says:/);
  assert.match(named.content, /<title>Professor Long-Named Character says:/);
});

test("speech can move over its picture while the full bubble and name stay bounded and captions remain fixed", () => {
  for (const art of [true, false]) for (const [x, y] of [[0, 0], [1, 1], [0, 1], [1, 0], [.5, .5]]) {
    const { p, target } = story(), before = panel(p, target, art);
    assert.ok(setMangaSpeechPosition(p, target, { x, y }));
    const after = panel(p, target, art), speech = speeches(after)[0], bounds = rect(speech, "data-drag-bound-"), moved = rect(speech);
    assert.equal(speech.tabindex, "0"); assert.equal(speech.role, "button");
    assert.ok(contains(bounds, moved));
    for (const [, tag] of speech.content.matchAll(/<rect([^>]+)>/g)) {
      const a = attrs(tag), stroke = (+a["stroke-width"] || 0) / 2;
      assert.ok(contains(moved, { x: +a.x - stroke, y: +a.y - stroke, w: +a.width + stroke * 2, h: +a.height + stroke * 2 }));
    }
    assert.deepEqual(fixedLettering(after), fixedLettering(before), "unmoved lettering keeps its position, address and words");
    if (art && y === .5) assert.ok(overlaps(moved, box(after.match(/<image class="m-generated-panel"[^>]+>/)[0])));
    if (art) {
      const previous = attrs(before.match(/<image class="m-generated-panel"[^>]+>/)[0]);
      const next = attrs(after.match(/<image class="m-generated-panel"[^>]+>/)[0]);
      assert.equal(next.href, previous.href); assert.equal(next.preserveAspectRatio, "xMidYMid meet");
      assert.ok(+next.width >= +previous.width && +next.height >= +previous.height, "a moved bubble can give its empty lane to the same uncropped image");
    }
    assert.ok(setMangaSpeechPosition(p, target, null)); assert.equal(panel(p, target, art), before);
  }
});

test("positioning speech preserves page count, image requests, all wording and exported placement", () => {
  const { p, target } = story(), source = structuredClone(p), beforePlan = artPlan(p, { rtl: false });
  const hashes = beforePlan.map(item => captureArtworkJob(p, beforePlan, item).source), count = renderPages(p, { rtl: false }).length;
  assert.ok(setMangaSpeechPosition(p, target, { x: .2, y: .4 }));
  const afterPlan = artPlan(p, { rtl: false }), pages = renderPages(p, { rtl: false });
  assert.deepEqual(afterPlan, beforePlan);
  assert.deepEqual(afterPlan.map(item => captureArtworkJob(p, afterPlan, item).source), hashes);
  assert.equal(pages.length, count); assert.equal(p.scenes[0].draft, source.scenes[0].draft);
  assert.equal(p.scenes[0].dialogue, source.scenes[0].dialogue); assert.deepEqual(p.assets, source.assets);
  const beforeExport = structuredClone(p), html = mangaHTML(p);
  assert.ok(pages.every(svg => html.includes(svg))); assert.deepEqual(p, beforeExport);
});
