import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject } from '../src/model.js';
import { chapterBeats, artPlan, renderScenePanels, renderPages, mangaLetteringLanes, visualThoughtEntries, letteringCharacterHeads } from '../src/writing/manga-render.js';
import { mangaLetteringEntries } from '../src/writing/manga-lettering-display.js';
import { mangaHTML } from '../src/writing/manga-export.js';
import { captureArtworkJob } from '../src/writing/art-job.js';
import { visualThoughtLayout, thoughtCloudPath } from '../src/writing/visual-thought-layout.js';
import { makePNG } from '../scripts/png.mjs';

const png = value => 'data:image/png;base64,' + makePNG(3, 2, () => [value, 40, 60]).toString('base64');
function story(draft = 'A thinks, “The garden waits above the station.”') {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft, dialogue: '', notes: 'Two-shot of A and B.', expressions: {} });
  p.assets['main-picture'] = { name: 'Main scene.png', data: png(60) };
  p.assets.garden = { name: 'Garden.png', data: png(120) };
  p.assets.key = { name: 'Key.png', data: png(180) };
  const beats = chapterBeats(p);
  p.scenes[0].mangaArt = Object.fromEntries(beats.map(b => [b.key, 'main-picture']));
  return p;
}
function assign(p, who = 'pa', image = 'garden') {
  const b = chapterBeats(p).find(b => mangaLetteringEntries(b, { personas: p.personas }).some(e => e.kind === 'thought' && (e.thinkerId || e.line?.speakerId) === who));
  assert.ok(b, 'authored thought has a panel');
  const map = p.scenes[0].mangaThoughtImages ??= {};
  (map[b.key] ??= {})[who] = image;
  return b.key;
}
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const box = a => ({ x: +a.x, y: +a.y, w: +a.width, h: +a.height });
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const contains = (outer, inner) => inner.x >= outer.x - .001 && inner.y >= outer.y - .001 && inner.x + inner.w <= outer.x + outer.w + .001 && inner.y + inner.h <= outer.y + outer.h + .001;

test('assigned image thoughts replace only their display text and retain source-addressed editing', () => {
  const p = story(), key = assign(p), before = structuredClone(p);
  const b = chapterBeats(p).find(b => b.key === key), entry = visualThoughtEntries(b, { personas: p.personas })[0];
  assert.equal(entry.image.assetId, 'garden'); assert.equal(entry.image.data, p.assets.garden.data);
  assert.equal(mangaLetteringEntries(b, { personas: p.personas })[0].kind, 'thought', 'raw semantic entry is unchanged');
  for (const art of [true, false]) {
    const svg = renderScenePanels(p, p.scenes[0].id, { art, rtl: false }).find(v => v.key === key).svg;
    assert.match(svg, /class="m-thought-image"/);
    assert.match(svg, /data-edit="para" data-from="speech"[^>]*data-index="0"[^>]*data-sentence="0"[^>]*data-speaker="pa"[^>]*data-thought="true"/);
    assert.match(svg, /<title>A thinks, “The garden waits above the station\.”<\/title>/);
    assert.doesNotMatch(svg, /<text\b[^>]*>THE GARDEN WAITS/);
    const cloud = attrs(svg.match(/<image class="m-thought-image"[^>]+>/)[0]);
    assert.equal(cloud.href, p.assets.garden.data);
    assert.equal(cloud.preserveAspectRatio, 'xMidYMid slice', 'image fills the entire cloud crop');
    assert.match(cloud['clip-path'], /^url\(#.+-thought-0\)$/);
  }
  assert.deepEqual(p, before, 'rendering never mutates the source or image mapping');
});

test('reserved side clouds and all thought dots stay beside the main art at narrow and wide sizes', () => {
  for (const width of [40, 124, 356, 580]) for (const height of [110, 240, 800]) for (const count of [1, 2, 3]) for (const side of [.25, .5, .75]) {
    const region = { x: 7, y: 11, w: width, h: height }, layout = visualThoughtLayout(region, count, side);
    assert.ok(contains(region, layout.art));
    const occupied = [];
    for (const cloud of layout.clouds) {
      assert.ok(contains(region, cloud)); assert.ok(!overlaps(cloud, layout.art));
      for (const old of occupied) assert.ok(!overlaps(cloud, old));
      occupied.push(cloud);
      for (const d of cloud.dots) {
        const dot = { x: d.x - d.r - .5, y: d.y - d.r - .5, w: 2 * (d.r + .5), h: 2 * (d.r + .5) };
        assert.ok(contains(region, dot)); assert.ok(!overlaps(dot, layout.art)); assert.ok(!overlaps(dot, cloud));
      }
      const numbers = thoughtCloudPath(cloud).match(/-?\d+(?:\.\d+)?/g).map(Number);
      for (let i = 0; i < numbers.length; i += 2) assert.ok(contains(cloud, { x: numbers[i], y: numbers[i + 1], w: 0, h: 0 }), 'every scallop control point is bounded');
    }
  }
});

test('actual generated SVG uses separate unclipped main picture and fully filled cloud regions', () => {
  const p = story(); assign(p);
  for (const { svg } of renderScenePanels(p, p.scenes[0].id, { art: true, rtl: false })) {
    const main = attrs(svg.match(/<image class="m-generated-panel"[^>]+>/)[0]);
    const cloud = attrs(svg.match(/<image class="m-thought-image"[^>]+>/)[0]);
    assert.equal(main.href, p.assets['main-picture'].data); assert.equal(main.preserveAspectRatio, 'xMidYMid meet');
    assert.ok(!overlaps(box(main), box(cloud)), 'neither cloud nor its picture can cover any part of the main image');
    const [width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
    assert.ok(+main.height >= height * .7); assert.ok(contains({ x: 0, y: 0, w: width, h: height }, box(cloud)));
  }
});

test('Drawings place a single image thought beside the actual face in tall book pages and scene previews', () => {
  for (const notes of ['Close-up of A.', 'Two-shot of A and B.', 'Wide establishing view of A and B.']) {
    const p = story(); p.scenes[0].notes = notes;
    const key = assign(p), beat = chapterBeats(p).find(b => b.key === key);
    const pages = renderPages(p, { art: false, rtl: false });
    const panels = renderScenePanels(p, p.scenes[0].id, { art: false, rtl: false });
    for (const svg of [...pages, ...panels.map(panel => panel.svg)]) {
      const a = attrs(svg.match(/<g class="m-panel-art"[^>]+>/)[0]);
      const art = { x: +a['data-art-x'], y: +a['data-art-y'], w: +a['data-art-width'], h: +a['data-art-height'] };
      const cloud = box(attrs(svg.match(/<image class="m-thought-image"[^>]+>/)[0]));
      const head = letteringCharacterHeads(beat, art.w, art.h, { generatedMode: false }).pa;
      assert.ok(Number.isFinite(head?.y));
      const actualY = cloud.y + cloud.h / 2, headY = art.y + head.y;
      // The cloud follows the drawn head exactly, unless the panel edge requires
      // moving it inward; even then the face stays within its vertical span.
      assert.ok(headY >= cloud.y && headY <= cloud.y + cloud.h, `${notes}: cloud must sit at face height`);
      const edgeLimited = cloud.y - art.y < 6.001 || art.y + art.h - cloud.y - cloud.h < 6.001;
      assert.ok(Math.abs(actualY - headY) < .001 || edgeLimited, 'only panel bounds may displace its center');
      assert.ok(!overlaps(art, cloud));
      assert.ok(cloud.y >= art.y && cloud.y + cloud.h <= art.y + art.h);
    }
  }
});

test('missing or invalid thought assignments retain readable thought text, including unquoted thoughts', () => {
  const p = story('A thinks that no one must find the hidden key.');
  const key = assign(p, 'pa', 'absent');
  let svg = renderScenePanels(p, p.scenes[0].id, { rtl: false })[0].svg;
  assert.match(svg, /class="m-thought-body"/); assert.match(svg, /data-thought="true"/); assert.doesNotMatch(svg, /m-thought-image/);
  p.scenes[0].mangaThoughtImages[key].pa = 'garden';
  svg = renderScenePanels(p, p.scenes[0].id, { rtl: false })[0].svg;
  assert.match(svg, /class="m-thought-image"/); assert.match(svg, /data-edit="para"[^>]*data-speaker="pa"[^>]*data-thought="true"/);
});

test('words before an image thought stay above it and words after stay below', () => {
  for (const [draft, expected] of [
    ['A says, “Look.” B thinks, “The garden waits.”', 'top'],
    ['B thinks, “The garden waits.” A says, “Look.”', 'bottom'],
  ]) {
    const p = story(draft), key = assign(p, 'pb'), b = chapterBeats(p).find(b => b.key === key);
    const lanes = mangaLetteringLanes(b, 580, { personas: p.personas, height: 600 });
    assert.equal(lanes[expected].blocks[0].text, 'LOOK.');
    assert.equal(lanes[expected === 'top' ? 'bottom' : 'top'].blocks.length, 0);
  }
});

test('multiple thinkers get separate images, with no hidden text repeated in a cloud', () => {
  const p = story('A thinks, “The garden waits.” B thinks, “Keep the key.”');
  assign(p, 'pa', 'garden'); assign(p, 'pb', 'key');
  const panels = renderScenePanels(p, p.scenes[0].id, { rtl: false }), svg = panels.map(v => v.svg).join('');
  assert.equal((svg.match(/class="m-thought-image"/g) || []).length, 2);
  assert.match(svg, /data-thought="true"/); assert.doesNotMatch(svg, /<text\b[^>]*>(THE GARDEN|KEEP THE KEY)/);
  assert.ok(svg.includes(p.assets.garden.data)); assert.ok(svg.includes(p.assets.key.data));
});

test('thought images preserve panel identities, build prompts and provenance and export the same composition', () => {
  const p = story(), before = artPlan(p, { rtl: false });
  const jobs = before.map(item => captureArtworkJob(p, before, item).source), keys = chapterBeats(p).map(b => b.key), draft = p.scenes[0].draft;
  assign(p);
  const after = artPlan(p, { rtl: false });
  assert.deepEqual(after, before); assert.deepEqual(after.map(item => captureArtworkJob(p, after, item).source), jobs);
  assert.deepEqual(chapterBeats(p).map(b => b.key), keys); assert.equal(p.scenes[0].draft, draft);
  const pages = renderPages(p, { rtl: false }), output = mangaHTML(p);
  assert.ok(pages.every(svg => output.includes(svg))); assert.match(output, /m-thought-image/);
});
