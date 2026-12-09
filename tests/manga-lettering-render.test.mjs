import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject, copy } from '../src/model.js';
import { chapterBeats, artPlan, renderPages, renderScenePanels, renderCover, layoutDisplayPages, boundedLetteringLines, PAGE } from '../src/writing/manga-render.js';
import { mangaHTML } from '../src/writing/manga-export.js';
import { makePNG } from '../scripts/png.mjs';

const image = 'data:image/png;base64,' + makePNG(3, 2, () => [80, 90, 100]).toString('base64');
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const number = (a, key, fallback = 0) => a[key] === undefined ? fallback : Number(a[key]);
const EPS = 1e-5;
const plain = value => value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
function fresh({ generated = false, draft = 'A and B examine an envelope.', dialogue = '' } = {}) {
  const p = figureOneProject(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft, dialogue, notes: 'Two-shot of A and B.', expressions: {} });
  if (generated) attach(p);
  return p;
}
function attach(p) {
  p.assets.illustration = { name: 'Saved illustration.png', type: 'image/png', data: image };
  for (const item of artPlan(p, { rtl: false })) (p.scenes.find(s => s.id === item.sceneId).mangaArt ??= {})[item.key] = 'illustration';
}
const panel = p => renderScenePanels(p, p.scenes[0].id, { rtl: false })[0];
const union = boxes => ({ x0: Math.min(...boxes.map(b => b.x0)), y0: Math.min(...boxes.map(b => b.y0)), x1: Math.max(...boxes.map(b => b.x1)), y1: Math.max(...boxes.map(b => b.y1)) });
const inside = (box, safe, why) => {
  assert.ok(box.x0 >= safe.x0 - EPS && box.y0 >= safe.y0 - EPS && box.x1 <= safe.x1 + EPS && box.y1 <= safe.y1 + EPS, `${why}: ${JSON.stringify(box)} outside ${JSON.stringify(safe)}`);
};

// Read real SVG primitives rather than trusting a data-box declaration. SVG
// textLength fixes the actual rendered advance, including fallback-font cases.
function inspectLettering(svg, safeFor, { compact = false } = {}) {
  const artBoxes = new Map([...svg.matchAll(/<g data-beat="([^"]+)" data-scene="([^"]+)"[^>]*><clipPath[^>]*>[\s\S]*?<\/clipPath><clipPath[^>]*><rect([^>]+)\/><\/clipPath>/g)].map(([, key, scene, rect]) => {
    const a = attrs(rect); return [scene + ':' + key, { x0: number(a,'x'), y0: number(a,'y'), x1: number(a,'x') + number(a,'width'), y1: number(a,'y') + number(a,'height') }];
  }));
  const groups = [...svg.matchAll(/<g class="m-panel-lettering [^"]+"([^>]+)>([\s\S]*?<\/g>)<\/g>/g)];
  assert.ok(groups.length, 'actual panel lettering exists');
  for (const [, outer, content] of groups) {
    const a = attrs(outer), [tx, ty, scale] = a.transform.match(/translate\(([-.\d]+) ([-.\d]+)\) scale\(([-.\de+]+)\)/).slice(1).map(Number);
    const transform = box => ({ x0: tx + box.x0 * scale, x1: tx + box.x1 * scale, y0: ty + box.y0 * scale, y1: ty + box.y1 * scale });
    const safe = safeFor(a), occupied = [], art = artBoxes.get(a['data-scene'] + ':' + a['data-panel']);
    assert.ok(art, 'actual illustration clipping rectangle exists');
    assert.ok(art.y1 - art.y0 >= (compact ? 120 : (safe.y1 - safe.y0) * .70) - EPS,
      compact ? 'compact illustration keeps its minimum visible height' : 'illustration retains at least 70% of the safe frame height');
    assert.ok(content.includes('</g>'), 'the final editable block is included in the inspection');
    for (const [, editAttrs, body] of content.matchAll(/<g class="m-edit"([^>]+)>([\s\S]*?)<\/g>/g)) {
      const primitives = [], ellipseTag = body.match(/<ellipse[^>]+>/)?.[0], ellipse = ellipseTag && attrs(ellipseTag);
      const rectTag = body.match(/<rect[^>]+>/)?.[0], container = rectTag && attrs(rectTag);
      const badgeTag = body.match(/<rect class="m-speaker-badge"[^>]+>/)?.[0], badge = badgeTag && attrs(badgeTag);
      for (const match of body.matchAll(/<(rect|ellipse|circle|path|text)\b([^>]*)(?:>([\s\S]*?)<\/text>|\/>)/g)) {
        const kind = match[1], item = attrs(match[2]), stroke = number(item, 'stroke-width') / 2;
        let box;
        if (kind === 'rect') box = { x0: number(item, 'x') - stroke, y0: number(item, 'y') - stroke, x1: number(item, 'x') + number(item, 'width') + stroke, y1: number(item, 'y') + number(item, 'height') + stroke };
        if (kind === 'ellipse') box = { x0: number(item, 'cx') - number(item, 'rx') - stroke, y0: number(item, 'cy') - number(item, 'ry') - stroke, x1: number(item, 'cx') + number(item, 'rx') + stroke, y1: number(item, 'cy') + number(item, 'ry') + stroke };
        if (kind === 'circle') box = { x0: number(item, 'cx') - number(item, 'r') - stroke, y0: number(item, 'cy') - number(item, 'r') - stroke, x1: number(item, 'cx') + number(item, 'r') + stroke, y1: number(item, 'cy') + number(item, 'r') + stroke };
        if (kind === 'path') {
          assert.match(item.d, /^[MLZ0-9e+.,\s-]+$/, 'tail path is a bounded polygon');
          const values = item.d.match(/[-+]?(?:\d*\.?\d+)(?:e[-+]?\d+)?/g).map(Number), xs = values.filter((_, i) => i % 2 === 0), ys = values.filter((_, i) => i % 2);
          box = { x0: Math.min(...xs) - stroke, y0: Math.min(...ys) - stroke, x1: Math.max(...xs) + stroke, y1: Math.max(...ys) + stroke };
          if (container?.class === 'm-speech-body') assert.ok(xs[1] < number(container, 'x') - 2 || xs[1] > number(container, 'x') + number(container, 'width') + 2 || ys[1] < number(container, 'y') - 2 || ys[1] > number(container, 'y') + number(container, 'height') + 2, 'the actual rendered tail remains visible beyond its rounded body');
        }
        if (kind === 'text') {
          assert.equal(item.lengthAdjust, 'spacingAndGlyphs', 'glyph advances are constrained in actual SVG');
          assert.ok(number(item, 'textLength') > 0);
          const width = number(item, 'textLength'), x = number(item, 'x'), size = number(item, 'font-size');
          const left = x - (item['text-anchor'] === 'middle' ? width / 2 : item['text-anchor'] === 'end' ? width : 0);
          box = { x0: left, x1: left + width, y0: number(item, 'y') - size * 1.15, y1: number(item, 'y') + size * .45 };
          if (ellipse) for (const x of [box.x0, box.x1]) for (const y of [box.y0, box.y1]) {
            const radius = ((x - number(ellipse, 'cx')) / number(ellipse, 'rx')) ** 2 + ((y - number(ellipse, 'cy')) / number(ellipse, 'ry')) ** 2;
            assert.ok(radius < 1, 'each full glyph-height corner stays inside the balloon ellipse');
          }
          // The display-only speaker badge has its own bounded background at
          // the balloon edge. Spoken words still fit their original body.
          const textContainer = item.class === 'm-speaker-name' ? badge : container;
          if (textContainer) {
            const stroke = number(textContainer, 'stroke-width') / 2;
            const inner = { x0: number(textContainer, 'x') + stroke, y0: number(textContainer, 'y') + stroke,
              x1: number(textContainer, 'x') + number(textContainer, 'width') - stroke, y1: number(textContainer, 'y') + number(textContainer, 'height') - stroke };
            inside(box, inner, 'glyph rectangle stays in its own caption or speech body');
            const radius = Math.max(0, number(textContainer, 'rx') - stroke);
            if (radius) for (const x of [box.x0, box.x1]) for (const y of [box.y0, box.y1]) {
              const cx = Math.max(inner.x0 + radius, Math.min(inner.x1 - radius, x));
              const cy = Math.max(inner.y0 + radius, Math.min(inner.y1 - radius, y));
              assert.ok((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2 + EPS, 'glyph corners clear the rounded balloon corners');
            }
          }
        }
        assert.ok(box); primitives.push(box); inside(transform(box), safe, `${kind} in ${editAttrs}`);
      }
      assert.ok(primitives.length);
      const bounds = transform(union(primitives));
      assert.ok(bounds.y1 <= art.y0 + EPS || bounds.y0 >= art.y1 - EPS, 'all lettering stays above or below the actual illustration');
      for (const other of occupied) assert.ok(bounds.x1 <= other.x0 + EPS || bounds.x0 >= other.x1 - EPS || bounds.y1 <= other.y0 + EPS || bounds.y0 >= other.y1 - EPS, 'complete lettering shapes do not overlap');
      occupied.push(bounds);
    }
  }
}

test('small external lettering lanes keep complete artwork clear and ignore obsolete drag offsets', () => {
  const p = fresh({ generated: true, dialogue: 'B: What could be inside?' }), before = panel(p);
  const size = before.svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  const art = attrs(before.svg.match(/<image class="m-generated-panel"[^>]+>/)[0]);
  assert.equal(number(art, 'width'), size[0]); assert.ok(number(art, 'height') >= size[1] * .70); assert.ok(number(art, 'height') < size[1]);
  assert.equal(art.preserveAspectRatio, 'xMidYMid meet');
  assert.doesNotMatch(before.svg, /m-lettering-band|data-lettering=|data-offset-/);
  p.scenes[0].mangaLettering = { [before.key]: { 'para:0:0': { x: 1, y: -1 }, 'line:0': { x: -1, y: 1 } } };
  assert.equal(panel(p).svg, before.svg, 'old saved movement cannot bring rejected overflow back');
  assert.equal(renderScenePanels(p, p.scenes[0].id).length, chapterBeats(p).length);
});

test('wide glyphs, unbroken words and every balloon tail fit the actual SVG geometry', () => {
  for (const generated of [false, true]) {
    const p = fresh({ generated, draft: 'MWWW MWWW MWWW. Pneumonoultramicroscopicsilicovolcanoconiosis ' + 'W'.repeat(80) + ' TAILMARK.', dialogue: 'B: ' + 'MWWW '.repeat(14) + 'FINALPROMISE!' });
    const panels = renderScenePanels(p, p.scenes[0].id, { rtl: false });
    for (const { svg } of panels) {
      const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
      inspectLettering(svg, () => ({ x0: 0, y0: 0, x1: width, y1: height }));
    }
    const svg = panels.map(panel => panel.svg).join('');
    assert.match(svg, /TAILMARK/); assert.match(svg, /FINALPROMISE/); assert.doesNotMatch(svg, /…/);
    const lettering = [...svg.matchAll(/<g class="m-panel-lettering [^"]+"[^>]*>([\s\S]*?<\/g>)<\/g>/g)].map(m => m[1]).join('');
    const text = plain([...lettering.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join('')).replace(/\s/g, '');
    assert.ok(text.includes('Pneumonoultramicroscopicsilicovolcanoconiosis'));
    assert.ok(text.includes('W'.repeat(80)));
  }
});

test('complete lettering stays in the inner rectangle of slanted, narrow and wide page panels', () => {
  const p = figureOneProject(); p.scenes.forEach(scene => { scene.duration = 8; }); attach(p);
  const layouts = layoutDisplayPages(chapterBeats(p).map(beat => ({ ...beat, artwork: image })), { rtl: false, personas: p.personas });
  renderPages(p, { rtl: false }).forEach((svg, page) => inspectLettering(svg, a => {
    const cell = layouts[page].cells.find(c => c.beat.key === a['data-panel'] && c.beat.sceneId === a['data-scene']);
    assert.ok(cell);
    const [tl, tr, br, bl] = cell.pts, left = Math.min(...cell.pts.map(p => p[0])), top = Math.min(...cell.pts.map(p => p[1]));
    return { x0: Math.max(tl[0], bl[0], PAGE.side) - left, y0: Math.max(tl[1], tr[1], PAGE.top) - top,
      x1: Math.min(tr[0], br[0], PAGE.w - PAGE.side) - left, y1: Math.min(bl[1], br[1], PAGE.h - PAGE.bottom) - top };
  }, { compact: !!layouts[page].compact }));
});

test('dense one-panel content retains every line without clipping while complete shapes fit', () => {
  const p = fresh({ draft: Array.from({ length: 20 }, (_, i) => `A studies lantern${i} beside the doorway.`).join('\n\n'),
    dialogue: Array.from({ length: 20 }, (_, i) => `B: Remember promise${i}.`).join('\n') });
  const panels = renderScenePanels(p, p.scenes[0].id, { rtl: false });
  assert.ok(panels.length > 1);
  for (const { svg } of panels) {
    const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
    inspectLettering(svg, () => ({ x0: 0, y0: 0, x1: width, y1: height }));
  }
  const svg = panels.map(panel => panel.svg).join('');
  assert.match(svg, /m-outside-lettering/); assert.doesNotMatch(svg, /…/);
  for (let i = 0; i < 20; i++) { assert.ok(svg.includes(`lantern${i}`)); assert.ok(svg.includes(`PROMISE${i}`)); }
  assert.equal((svg.match(/data-from="speech"|data-edit="line"/g) || []).length, 20);
  const before = copy(p); renderPages(p); assert.deepEqual(p, before);
});

test('long-word wrapping preserves the complete source characters, and cover glyph widths are bounded', () => {
  const source = 'WWWWWWWWWWWWWWWWWWWW Pneumonoultramicroscopicsilicovolcanoconiosis';
  const lines = boundedLetteringLines(source, 70, 14);
  assert.ok(lines.length > 2); assert.equal(lines.join('').replace(/\s/g, ''), source.replace(/\s/g, ''));
  const p = fresh(); p.title = 'W'.repeat(200); p.subtitle = 'W'.repeat(200);
  const svg = renderCover(p, { art: false });
  for (const [, markup, contents] of svg.matchAll(/<text([^>]+)>([^<]+)<\/text>/g)) {
    const a = attrs(markup);
    if (!/^W+$/.test(contents)) continue;
    assert.equal(a.lengthAdjust, 'spacingAndGlyphs');
    const x = number(a, 'x'), width = number(a, 'textLength');
    assert.ok(x - width / 2 >= 0 && x + width / 2 <= PAGE.w);
  }
});

test('downloads contain the exact restored bounded layout and editable source addresses', () => {
  const p = fresh({ generated: true, dialogue: 'B: Keep it safe.' });
  const pages = renderPages(p, { rtl: false }), output = mangaHTML(p);
  assert.ok(pages.every(svg => output.includes(svg)));
  assert.match(output, /class="m-edit" data-edit="para" data-scene=/);
  assert.match(output, /class="m-edit" data-edit="line" data-scene=/);
  assert.doesNotMatch(output, /m-lettering-band|data-lettering=/);
});


test('thought bubbles including their dotted tail stay wholly outside generated artwork', () => {
  const p = fresh({ generated: true, draft: 'A thinks, “No one must see the hidden key.”', dialogue: '' });
  const panels = renderScenePanels(p, p.scenes[0].id, { rtl: false });
  assert.ok(panels.some(panel => panel.svg.includes('m-thought-body')));
  for (const { svg } of panels) {
    const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
    inspectLettering(svg, () => ({ x0: 0, y0: 0, x1: width, y1: height }));
  }
});
