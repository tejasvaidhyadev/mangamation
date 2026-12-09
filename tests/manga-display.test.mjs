import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject, copy } from '../src/model.js';
import { artPlan, chapterBeats, layoutDisplayPages, renderPages, renderScenePanels, renderCover, PAGE } from '../src/writing/manga-render.js';
import { mangaArtworkStatus } from '../src/writing/manga-status.js';
import { mangaHTML } from '../src/writing/manga-export.js';
import { createBookRefresh } from '../src/writing/manga-book.js';
import { makePNG } from '../scripts/png.mjs';

const png = 'data:image/png;base64,' + makePNG(3, 2, () => [20, 60, 100]).toString('base64');
const attr = (markup, name) => Number(markup.match(new RegExp(`\\b${name}="([^"]+)"`))?.[1]);
function addImages(project, data = png) {
  project.assets.generated = { name: 'Saved panel.png', type: 'image/png', data };
  for (const item of artPlan(project, { rtl: false })) {
    const scene = project.scenes.find(scene => scene.id === item.sceneId);
    scene.mangaArt ??= {}; scene.mangaArt[item.key] = 'generated';
  }
}

test('generated mode leaves explicit placeholders, while Drawings remains an explicit complete preview', () => {
  const p = figureOneProject(), before = copy(p);
  const count = chapterBeats(p).length;
  const generated = renderPages(p, { rtl: false }).join('');
  assert.equal([...generated.matchAll(/class="m-art-pending"/g)].length, count);
  assert.match(generated, /Not generated/); assert.match(generated, /Build manga/);
  assert.doesNotMatch(renderPages(p, { art: false }).join(''), /m-art-pending|m-generated-panel/);
  assert.match(renderCover(p), /Cover not generated/);
  assert.doesNotMatch(renderCover(p, { art: false }), /m-art-pending/);
  assert.match(mangaArtworkStatus(p).text, /not generated/);
  assert.doesNotMatch(mangaArtworkStatus(p).text, /built-in/);
  assert.deepEqual(p, before, 'rendering never rewrites the saved story or title');
});

test('complete generated images fit inside the safe interior of slanted and wide panels in preview and export', () => {
  const p = figureOneProject(); p.scenes.forEach(scene => { scene.duration = 8; });
  const panorama = 'data:image/png;base64,' + makePNG(4, 1, () => [20, 60, 100]).toString('base64');
  addImages(p, panorama);
  const layouts = layoutDisplayPages(chapterBeats(p).map(beat => ({ ...beat, artwork: panorama })), { rtl: false, personas: p.personas });
  const pages = renderPages(p, { rtl: false });
  let wide = 0;
  pages.forEach((page, index) => {
    const images = [...page.matchAll(/<image class="m-generated-panel"[^>]+>/g)].map(match => match[0]);
    assert.equal(images.length, layouts[index].cells.length);
    images.forEach((image, n) => {
      assert.match(image, /preserveAspectRatio="xMidYMid meet"/);
      const points = layouts[index].cells[n].pts;
      const left = Math.min(...points.map(point => point[0])), top = Math.min(...points.map(point => point[1]));
      const x0 = left + attr(image, 'x'), y0 = top + attr(image, 'y');
      const x1 = x0 + attr(image, 'width'), y1 = y0 + attr(image, 'height');
      assert.ok(x0 >= PAGE.side && x1 <= PAGE.w - PAGE.side + 1e-8);
      assert.ok(y0 >= PAGE.top && y1 <= PAGE.h - PAGE.bottom + 1e-8);
      assert.ok(x0 >= Math.max(points[0][0], points[3][0]) && x1 <= Math.min(points[1][0], points[2][0]) + 1e-8);
      assert.ok(y0 >= Math.max(points[0][1], points[1][1]) && y1 <= Math.min(points[2][1], points[3][1]) + 1e-8);
      if (attr(image, 'width') / attr(image, 'height') > 2) wide++;
    });
    assert.ok(mangaHTML(p).includes(page), 'export embeds the same uncropped page');
  });
  assert.ok(wide > 0, 'exercise the wide cells that previously clipped heads');
  for (const scene of p.scenes) for (const panel of renderScenePanels(p, scene.id)) {
    assert.match(panel.svg, /class="m-generated-panel"[^>]+preserveAspectRatio="xMidYMid meet"/);
  }
});

test('cover keeps its complete image below a capped editable title band, including long saved titles', () => {
  const p = figureOneProject(); addImages(p); p.mangaCover = 'generated';
  for (const title of [p.title, 'A long title with many words '.repeat(7).trim(), 'A'.repeat(200)]) {
    p.title = title;
    const svg = renderCover(p);
    const image = svg.match(/<image class="m-generated-cover"[^>]+>/)[0];
    const band = svg.match(/<rect class="m-cover-title-band"[^>]+>/)[0];
    assert.match(image, /preserveAspectRatio="xMidYMid meet"/);
    assert.ok(attr(band, 'height') <= 204);
    assert.ok(attr(image, 'y') >= attr(band, 'height') + 44);
    assert.ok(attr(image, 'y') + attr(image, 'height') <= PAGE.h - 46);
    assert.match(svg, /data-edit="storytitle"/); assert.match(svg, /data-edit="booktitle"/);
    assert.equal(p.title, title);
    const titleText = svg.split('data-edit="storytitle"')[1].split('</g>')[0];
    const displayed = [...titleText.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(match => match[1]).join('');
    assert.equal(displayed.replace(/\s/g, ''), title.replace(/^Mangamation\s*[—-]\s*/, '').toUpperCase().replace(/\s/g, ''));
  }
});

test('unverified saved images stay visible and are reported as needing an update', () => {
  const p = figureOneProject(); addImages(p); p.mangaCover = 'generated';
  const status = mangaArtworkStatus(p);
  assert.equal(status.missing, 0); assert.ok(status.outdated > 0);
  assert.match(status.text, /need updating/);
  assert.doesNotMatch(renderPages(p).join(''), /m-art-pending/);
  assert.ok(renderCover(p).includes(png));
  assert.ok(!renderPages(p, { art: false }).join('').includes(png));
});

test('live reader updates display saved art and status, defer safely during editing, and stop after closing', () => {
  const p = figureOneProject(); let editing = false, renders = 0, visible;
  const refresh = createBookRefresh({ isEditing: () => editing, render: () => {
    renders++; visible = { pages: renderPages(p).join(''), status: mangaArtworkStatus(p).text };
  } });
  assert.equal(refresh.request(), true); assert.match(visible.pages, /m-art-pending/);
  editing = true; addImages(p);
  assert.equal(refresh.request(), false); assert.equal(refresh.request(), false);
  assert.equal(renders, 1); assert.match(visible.pages, /m-art-pending/, 'the editor keeps its original DOM');
  editing = false;
  assert.equal(refresh.flush(), true); assert.equal(renders, 2, 'queued saves coalesce into one current rendering after Cancel or Save');
  assert.ok(visible.pages.includes(png)); assert.doesNotMatch(visible.pages, /m-art-pending/);
  assert.match(visible.status, /need updating/); assert.equal(refresh.flush(), false);
  editing = true; refresh.request(); refresh.destroy(); editing = false;
  assert.equal(refresh.flush(), false); assert.equal(refresh.request(), false); assert.equal(renders, 2);
});

test('Drawings follows the authored setting for a departure shot', () => {
  const p = figureOneProject(), scene = p.scenes.find(scene => scene.id === 'departure');
  scene.settingLocked = true; scene.background = 'forest'; scene.notes = 'A rear view from behind.';
  const forest = renderScenePanels(p, scene.id, { art: false }).find(panel => panel.kind === 'away')?.svg;
  assert.ok(forest, 'the scene includes a departure shot');
  scene.background = 'road';
  const road = renderScenePanels(p, scene.id, { art: false }).find(panel => panel.kind === 'away')?.svg;
  assert.notEqual(forest, road, 'a departure must not force a road over an authored forest');
});

test('Drawings also hides legacy panel images without deleting them', () => {
  const p = figureOneProject(), beat = chapterBeats(p)[0], scene = p.scenes.find(scene => scene.id === beat.sceneId);
  p.assets.legacy = { name: 'Older panel.png', type: 'image/png', data: png };
  scene.panels = [{ caption: beat.source || beat.text, artwork: 'legacy' }];
  assert.ok(renderPages(p).join('').includes(png));
  assert.ok(!renderPages(p, { art: false }).join('').includes(png));
  assert.equal(scene.panels[0].artwork, 'legacy');
});
