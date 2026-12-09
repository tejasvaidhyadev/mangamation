import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { chapterBeats, artPlan, renderScenePanels, renderPages } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { setMangaThoughtPosition } from "../src/writing/manga-thought-position.js";
import { makePNG } from "../scripts/png.mjs";

const image = value => "data:image/png;base64," + makePNG(3, 2, () => [value, 40, 60]).toString("base64");
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const groups = svg => [...svg.matchAll(/<g class="m-edit"([^>]*)>([\s\S]*?)<\/g>/g)]
  .map(match => ({ ...attrs(match[1]), content: match[2], raw: match[0] }));
const thoughts = svg => groups(svg).filter(group => group["data-thought"] === "true");
const rect = (group, prefix = "data-drag-") => ({ x: +group[prefix + "x"], y: +group[prefix + "y"], w: +group[prefix + "width"], h: +group[prefix + "height"] });
const contains = (outer, inner) => inner.x >= outer.x - .001 && inner.y >= outer.y - .001 && inner.x + inner.w <= outer.x + outer.w + .001 && inner.y + inner.h <= outer.y + outer.h + .001;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const picture = svg => attrs(svg.match(/<image class="m-generated-panel"[^>]+>/)[0]);
const pictureRect = value => ({ x: +value.x, y: +value.y, w: +value.width, h: +value.height });

function story({ visual = false, draft = 'A thinks, “The garden waits above the station.”', notes = 'Two-shot of A and B.' } = {}) {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft, dialogue: "", notes, expressions: {} });
  p.assets["main-picture"] = { name: "Main picture.png", data: image(60) };
  p.assets.garden = { name: "Garden.png", data: image(120) };
  const targets = [];
  for (const beat of chapterBeats(p)) {
    (p.scenes[0].mangaArt ??= {})[beat.key] = "main-picture";
    for (const [thoughtIndex, entry] of mangaLetteringEntries(beat, { personas: p.personas }).entries()) {
      if (entry.kind !== "thought") continue;
      const speaker = entry.thinkerId || entry.line?.speakerId;
      targets.push({ scene: beat.sceneId, panel: beat.key, thoughtIndex, speaker });
      if (visual) ((p.scenes[0].mangaThoughtImages ??= {})[beat.key] ??= {})[speaker] = "garden";
    }
  }
  assert.ok(targets.length);
  return { p, scene: p.scenes[0], targets };
}
const panel = (p, target, art = true) => renderScenePanels(p, target.scene, { art, rtl: false }).find(value => value.key === target.panel).svg;

for (const visual of [false, true]) test(`${visual ? "image" : "text"} thoughts can overlay artwork without replacing the picture or moving other lettering`, () => {
  const { p, targets: [target] } = story({ visual });
  const before = panel(p, target), original = thoughts(before)[0];
  assert.equal(original.tabindex, "0"); assert.equal(original.role, "button");
  assert.match(original["aria-label"], /drag or use arrow keys/);
  assert.equal(original.transform, undefined, "drag starts in the immediate parent's coordinate space");
  assert.equal(original["data-thought-index"], String(target.thoughtIndex));
  assert.ok(setMangaThoughtPosition(p, target, { x: .1, y: .35 }));
  const after = panel(p, target), moved = thoughts(after)[0];
  assert.notDeepEqual(rect(moved), rect(original));
  const originalPicture = picture(before), nextPicture = picture(after);
  assert.equal(nextPicture.href, originalPicture.href); assert.equal(nextPicture.preserveAspectRatio, "xMidYMid meet");
  assert.ok(+nextPicture.width >= +originalPicture.width && +nextPicture.height >= +originalPicture.height,
    "positioning never shrinks, crops or replaces the picture; an empty text lane can enlarge it");
  if (visual) assert.deepEqual(nextPicture, originalPicture, "image clouds retain their original reserved column");
  assert.ok(overlaps(rect(moved), pictureRect(picture(after))), "the thought can be moved onto the artwork");
  assert.ok(contains(rect(moved, "data-drag-bound-"), rect(moved)));
  assert.deepEqual(groups(after).filter(group => group["data-thought"] !== "true").map(group => group.raw),
    groups(before).filter(group => group["data-thought"] !== "true").map(group => group.raw));
  assert.ok(setMangaThoughtPosition(p, target, null));
  assert.equal(panel(p, target), before, "automatic placement restores the exact previous composition");
});

test("complete image clouds, their connector dots, and text thoughts remain inside panel bounds in pages and previews", () => {
  for (const visual of [false, true]) for (const art of [true, false]) for (const [x, y] of [[0, 0], [1, 1], [0, 1], [1, 0], [.5, .5]]) {
    const { p, targets } = story({ visual, draft: 'A thinks, “No one must find the garden.” B thinks, “Keep the hidden key.”', notes: 'Wide establishing view then a close-up of A. Mood: tense.' });
    for (const target of targets) assert.ok(setMangaThoughtPosition(p, target, { x, y }));
    for (const svg of [...renderPages(p, { art, rtl: false }), ...renderScenePanels(p, p.scenes[0].id, { art, rtl: false }).map(item => item.svg)]) {
      assert.doesNotMatch(svg, /NaN|undefined/);
      for (const group of thoughts(svg)) {
        const moved = rect(group), bounds = rect(group, "data-drag-bound-");
        assert.ok(contains(bounds, moved));
        assert.equal(group.transform, undefined);
        if (visual) {
          const cloud = attrs(group.content.match(/<image class="m-thought-image"[^>]+>/)[0]);
          assert.ok(contains(moved, pictureRect(cloud)));
          for (const [, tag] of group.content.matchAll(/<circle([^>]+)>/g)) {
            const dot = attrs(tag), radius = +dot.r + (+dot["stroke-width"] || 0) / 2;
            assert.ok(contains(moved, { x: +dot.cx - radius, y: +dot.cy - radius, w: radius * 2, h: radius * 2 }));
          }
        } else {
          const body = attrs(group.content.match(/<rect class="m-thought-body"[^>]+>/)[0]), stroke = +body["stroke-width"] / 2;
          assert.ok(contains(moved, { x: +body.x - stroke, y: +body.y - stroke, w: +body.width + stroke * 2, h: +body.height + stroke * 2 }));
        }
      }
    }
  }
});

test("moving one thought retains every other thought position, source text, page count, and image request", () => {
  const { p, targets } = story({ visual: true, draft: 'A thinks, “The garden waits.” B thinks, “Keep the key.”' });
  const saved = structuredClone(p), beforePages = renderPages(p, { rtl: false }), beforePlan = artPlan(p, { rtl: false });
  const beforeJobs = beforePlan.map(item => captureArtworkJob(p, beforePlan, item).source);
  const otherBefore = beforePages.flatMap(thoughts).filter(group => group["data-speaker"] !== targets[0].speaker).map(group => group.raw);
  assert.ok(setMangaThoughtPosition(p, targets[0], { x: .2, y: .3 }));
  const afterPages = renderPages(p, { rtl: false }), afterPlan = artPlan(p, { rtl: false });
  assert.equal(afterPages.length, beforePages.length);
  assert.deepEqual(afterPlan, beforePlan);
  assert.deepEqual(afterPlan.map(item => captureArtworkJob(p, afterPlan, item).source), beforeJobs);
  assert.deepEqual(afterPages.flatMap(thoughts).filter(group => group["data-speaker"] !== targets[0].speaker).map(group => group.raw), otherBefore);
  assert.equal(p.scenes[0].draft, saved.scenes[0].draft);
  assert.deepEqual(p.assets, saved.assets);
  const beforeRender = structuredClone(p), exported = mangaHTML(p);
  assert.ok(afterPages.every(svg => exported.includes(svg)), "downloaded reader retains the same thought positions");
  assert.deepEqual(p, beforeRender, "render and export never mutate the project");
});
