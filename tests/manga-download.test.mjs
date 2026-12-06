import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject, newProject, copy } from '../src/model.js';
import { artPlan, renderPages, renderCover } from '../src/writing/manga-render.js';
import { mangaExportPages, mangaHTML } from '../src/writing/manga-export.js';
import { mangaDownloadSnapshot, mangaFilename, mangaRasterSource, mangaPagePNG, saveMangaDownload } from '../src/writing/manga-download.js';
import { makePNG } from '../scripts/png.mjs';

const raster = 'data:image/png;base64,' + makePNG(3, 2, () => [30, 60, 90]).toString('base64');
function illustrated() {
  const project = figureOneProject(); project.scenes.forEach(scene => { scene.duration = 8; });
  project.assets.test = { name: 'Panel.png', type: 'image/png', data: raster };
  for (const item of artPlan(project, { rtl: false })) {
    const scene = project.scenes.find(scene => scene.id === item.sceneId);
    (scene.mangaArt ??= {})[item.key] = 'test';
  }
  project.mangaCover = 'test';
  return project;
}
function globals(t, replacements) {
  const descriptors = Object.fromEntries(Object.keys(replacements).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, replacements);
  t.after(() => { for (const [key, descriptor] of Object.entries(descriptors)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  } });
}

test('whole-book downloads include the cover and every page in the selected display mode', () => {
  const project = illustrated(), before = copy(project);
  for (const art of [true, false]) {
    const pages = mangaExportPages(project, { art });
    assert.deepEqual(pages, [renderCover(project, { art }), ...renderPages(project, { rtl: false, art })]);
    const html = mangaHTML(project, { art });
    assert.equal((html.match(/<article\b/g) || []).length, pages.length);
    let previous = -1;
    for (const page of pages) { const index = html.indexOf(page); assert.ok(index > previous); previous = index; }
    assert.equal(html.includes(raster), art, 'Drawings downloads never silently switch to generated images');
    assert.match(html, /window.print\(\)/); assert.match(html, /Print \/ Save as PDF/);
    assert.doesNotMatch(html, /(?:src|href)="https?:/);
  }
  assert.deepEqual(project, before);
  assert.throws(() => mangaExportPages(newProject()), /Add a scene/);
});

test('current-page downloads follow the actual bookmark, including cover and final-page clamping', () => {
  const project = illustrated(), pages = mangaExportPages(project);
  for (let page = 0; page < pages.length; page++) {
    const selected = mangaDownloadSnapshot(project, { page });
    assert.equal(selected.svg, pages[page]); assert.equal(selected.page, page);
    assert.equal(selected.label, page ? `Page ${page}` : 'Cover');
    assert.ok(selected.pageFilename.endsWith(page ? `page-${String(page).padStart(2, '0')}` : 'cover'));
  }
  assert.equal(mangaDownloadSnapshot(project, { page: 999 }).svg, pages.at(-1));
  assert.equal(mangaDownloadSnapshot(project, { page: NaN }).svg, pages[0]);
  const originalTitle = project.title;
  const snapshot = mangaDownloadSnapshot(project, { art: false, page: 1 });
  project.title = 'Changed after opening Download'; project.scenes[0].draft = 'Changed later.';
  assert.equal(snapshot.title, originalTitle);
  assert.doesNotMatch(snapshot.svg, /Changed later/);
});

test('download filenames stay portable without removing readable Unicode names', () => {
  assert.equal(mangaFilename('  雨の物語 / Chapter: one?  '), '雨の物語 Chapter one');
  assert.equal(mangaFilename('CON'), 'Mangamation');
  assert.equal(mangaFilename('...'), 'Mangamation');
  assert.equal(mangaFilename('x'.repeat(99) + '.extra').endsWith('.'), false);
  assert.ok(mangaFilename('x'.repeat(200)).length <= 100);
});

test('PNG preparation preserves the complete shared page with explicit intrinsic dimensions', () => {
  const project = illustrated(), svg = mangaDownloadSnapshot(project, { page: 1 }).svg;
  const prepared = mangaRasterSource(svg);
  assert.equal(prepared.width, 1280); assert.equal(prepared.height, 1810);
  assert.match(prepared.svg, /^<svg width="640" height="905"/);
  assert.ok(prepared.svg.includes(raster)); assert.match(prepared.svg, /preserveAspectRatio="xMidYMid meet"/);
  assert.equal(prepared.svg.replace('<svg width="640" height="905"', '<svg'), svg);
  assert.throws(() => mangaRasterSource('<svg/>'), /usable size/);
});

test('PNG encoding draws the complete page locally and releases temporary URLs on success or failure', async t => {
  const project = illustrated(), svg = mangaDownloadSnapshot(project, { page: 1 }).svg;
  const created = [], revoked = [], drawn = [];
  t.mock.method(URL, 'createObjectURL', blob => { created.push(blob); return `blob:test-${created.length}`; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  let decodeFails = false;
  class Image { async decode() { if (decodeFails) throw new Error('decode failed'); } }
  const canvas = { getContext: () => ({ fillRect() {}, drawImage: (...args) => drawn.push(args) }), toBlob: callback => callback(new Blob(['png'], { type: 'image/png' })) };
  globals(t, { Image, document: { fonts: { ready: Promise.resolve() }, createElement: tag => { assert.equal(tag, 'canvas'); return canvas; } } });
  const blob = await mangaPagePNG(svg);
  assert.equal(blob.type, 'image/png'); assert.equal(canvas.width, 1280); assert.equal(canvas.height, 1810);
  assert.deepEqual(drawn[0].slice(1), [0, 0, 1280, 1810]);
  assert.equal(await created[0].text(), mangaRasterSource(svg).svg);
  assert.deepEqual(revoked, ['blob:test-1']);
  decodeFails = true;
  await assert.rejects(mangaPagePNG(svg), /Download the page as SVG instead/);
  assert.deepEqual(revoked, ['blob:test-1', 'blob:test-2']);
});

test('file download keeps its requested name/type and removes its temporary link and URL', async t => {
  const created = [], revoked = [], timers = []; let clicks = 0, removed = 0;
  t.mock.method(URL, 'createObjectURL', blob => { created.push(blob); return 'blob:download'; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  const link = { click() { clicks++; }, remove() { removed++; } };
  globals(t, { document: { createElement: () => link, body: { appendChild: node => assert.equal(node, link) } }, setTimeout: fn => timers.push(fn) });
  saveMangaDownload('My story-page-02.svg', '<svg/>', 'image/svg+xml;charset=utf-8');
  assert.equal(link.download, 'My story-page-02.svg'); assert.equal(link.href, 'blob:download');
  assert.equal(created[0].type, 'image/svg+xml;charset=utf-8'); assert.equal(await created[0].text(), '<svg/>');
  assert.equal(clicks, 1); assert.equal(removed, 1); assert.deepEqual(revoked, []);
  timers[0](); assert.deepEqual(revoked, ['blob:download']);
});


test('downloads preserve the current bounded text layout and correct chapter text', () => {
  const project = illustrated();
  project.subtitle = 'Chapter 7 · The promise';
  const pages = renderPages(project, { rtl: false, art: true });
  const letteredPage = pages.findIndex(svg => /textLength=/.test(svg));
  assert.ok(letteredPage >= 0, 'the story includes lettering after its opening visual panels');
  const current = mangaDownloadSnapshot(project, { page: letteredPage + 1 });
  const rendered = pages[letteredPage];
  assert.equal(current.svg, rendered, 'the downloaded page is exactly the visible renderer output');
  assert.match(current.svg, /class="m-panel-lettering /);
  assert.doesNotMatch(current.svg, /data-lettering=|data-offset-[xy]=/, 'removed drag metadata is not exported');
  const lengths = [...current.svg.matchAll(/textLength="([\d.]+)"/g)].map(match => Number(match[1]));
  assert.ok(lengths.length > 0);
  assert.ok(lengths.every(length => length > 0 && length <= 640), 'lettering widths remain bounded by the page');
  const html = mangaHTML(project);
  assert.ok(html.includes(current.svg), 'HTML and PDF printing retain the bounded page unchanged');
  assert.ok(html.includes(current.pages[0]), 'the complete cover is present');
  assert.match(current.pages[0], /CHAPTER 7/);
  assert.doesNotMatch(current.pages[0], />CHAPTER 1</);
  const pngSource = mangaRasterSource(current.svg).svg;
  assert.equal(pngSource.replace('<svg width="640" height="905"', '<svg'), current.svg, 'PNG preparation only adds intrinsic page dimensions');
});
