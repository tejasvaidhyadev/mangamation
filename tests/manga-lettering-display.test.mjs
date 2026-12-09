import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conciseMangaText, mangaLetteringEntries } from '../src/writing/manga-lettering-display.js';
import { chapterBeats, artPlan, renderPages, renderScenePanels, speechTailPoints } from '../src/writing/manga-render.js';
import { makePNG } from '../scripts/png.mjs';

const source = JSON.parse(fs.readFileSync(new URL('../docs/test-stories/the-empty-envelope.mangamation.json', import.meta.url)));
const fresh = () => structuredClone(source.project || source);
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const number = (a, key) => Number(a[key] || 0);
// Attribution is display metadata, not an extra line of the authored story.
const textOf = svg => [...svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)]
  .filter(match => attrs(match[1]).class !== 'm-speaker-name').map(match => match[2]).join(' ')
  .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function groups(svg) {
  return [...svg.matchAll(/<g class="m-panel-lettering [^"]+"[^>]*>([\s\S]*?<\/g>)<\/g>/g)].map(match =>
    [...match[1].matchAll(/<g class="m-edit"([^>]+)>([\s\S]*?)<\/g>/g)].map(([, edit, body]) => {
      const a = attrs(body.match(/<rect[^>]+>/)[0]);
      const points = [...body.matchAll(/<path d="([^"]+)"/g)].flatMap(match => {
        const values = match[1].match(/[-+]?(?:\d*\.?\d+)(?:e[-+]?\d+)?/g).map(Number);
        return values.filter((_, i) => i % 2 === 0).map((x, i) => [x, values[i * 2 + 1]]);
      });
      const x0 = Math.min(number(a, 'x') - 1, ...points.map(p => p[0] - 1));
      const y0 = Math.min(number(a, 'y') - 1, ...points.map(p => p[1] - 1));
      const x1 = Math.max(number(a, 'x') + number(a, 'width') + 1, ...points.map(p => p[0] + 1));
      const y1 = Math.max(number(a, 'y') + number(a, 'height') + 1, ...points.map(p => p[1] + 1));
      return { edit: attrs(edit), text: textOf(body), body: a, points, x0, y0, x1, y1 };
    }));
}

test('display-only shortening retains complete qualifiers, negation and quoted literal wording', () => {
  assert.equal(conciseMangaText('Due to the fact that the key does not fit, Edda cannot open the door.'), "Because the key doesn't fit, Edda can't open the door.");
  assert.equal(conciseMangaText('There is no letter.', { dialogue: true }), 'No letter.');
  assert.equal(conciseMangaText('There is not a door.', { dialogue: true }), "There isn't a door.");
  for (const text of [
    'Tell me who you are.', 'I am what I am.', 'She can not only hear but also see.',
    'We do not just wait.', 'I cannot merely leave.',
    'The password is "we are here in order to help".',
    "The inscription reads 'do not open'.", 'The note says “I cannot leave”.',
  ]) assert.equal(conciseMangaText(text), text);
  assert.equal(conciseMangaText('I do not know, but I cannot not try.'), "I don't know, but I can't not try.");
  assert.equal(conciseMangaText('I found the key, but it does not fit.'), "I found the key, but it doesn't fit.");
});

test('equal words at different source addresses or by different speakers remain separate', () => {
  const line = { text: 'He is guilty.', speakerId: 'noel', para: 0, sentence: 0 };
  const beat = { segments: [
    { text: 'He is guilty.', paraIndex: 0, sentence: 0, dialogue: [line, { ...line }] },
    { text: 'He is guilty.', paraIndex: 1, sentence: 0, dialogue: [{ ...line, speakerId: 'edda', para: 1 }] },
  ] };
  const before = structuredClone(beat), entries = mangaLetteringEntries(beat);
  assert.equal(entries.length, 5, 'narration, intentional repeated quotations and another voice all remain');
  assert.deepEqual(beat, before);
  const duplicatedRepresentation = { text: '', dialogue: [line, line] };
  assert.equal(mangaLetteringEntries(duplicatedRepresentation).length, 1, 'only the identical source object is de-duplicated');
});

test('the rendered dialogue order stays attached to each authored segment', () => {
  const beat = { segments: [
    { text: 'Edda opens the envelope.', paraIndex: 0, dialogue: [{ speakerId: 'edda', text: 'There is no letter.', lineIndex: 1 }] },
    { text: 'Noel points to the lamp.', paraIndex: 1, dialogue: [{ speakerId: 'noel', text: 'Try the light.', lineIndex: 0 }] },
  ] };
  assert.deepEqual(mangaLetteringEntries(beat).map(entry => entry.line?.speakerId || entry.part.paraIndex), [0, 'edda', 1, 'noel']);
  assert.equal(mangaLetteringEntries(beat)[1].line.lineIndex, 1, 'click still edits the complete original line');
});

test('rounded speech tails visibly cross their actual body edge at cardinal and diagonal angles', () => {
  const block = { x: 20, y: 30, bodyW: 150, bodyH: 70, tailMargin: 8, w: 166, h: 86 };
  const body = { x0: 29, y0: 39, x1: 177, y1: 107 };
  for (const [x, y] of [[500, 73], [-500, 73], [103, -500], [103, 500], [500, 500], [-500, 500], [500, -500], [-500, -500]]) {
    const points = speechTailPoints(block, { x, y }), tip = points[1];
    assert.ok(tip[0] <= body.x0 - 3 || tip[0] >= body.x1 + 3 || tip[1] <= body.y0 - 3 || tip[1] >= body.y1 + 3, 'tail tip extends beyond the body, not beneath it');
    for (const point of points) assert.ok(point[0] >= block.x + 1 && point[0] <= block.x + block.w - 1 && point[1] >= block.y + 1 && point[1] <= block.y + block.h - 1);
  }
});

test('complete box and tail bounds follow the source reading order in both directions', () => {
  const p = fresh(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft: 'Edda opens the envelope. Edda says, “There is no letter.”\n\nNoel points toward the lamp. Noel says, “Try holding it to the light.”', dialogue: '', notes: 'Two-shot of Edda and Noel.' });
  for (const rtl of [false, true]) {
    const rendered = renderPages(p, { rtl, art: false }).join(''), panels = groups(rendered), panel = panels.flat();
    assert.equal(panel.length, 2, 'visible action is illustrated; both utterances remain in order');
    for (const panel of panels) for (let i = 1; i < panel.length; i++) {
      const a = panel[i - 1], b = panel[i];
      if (b.y0 < a.y1) assert.ok(rtl ? b.x1 <= a.x0 : b.x0 >= a.x1, 'same-row visual order matches source order');
      else assert.ok(b.y0 >= a.y1, 'next row follows the earlier row');
    }
    assert.equal(panel[0].edit['data-from'], 'speech');
    assert.equal(panel[0].edit['data-index'], '0');
    assert.equal(panel[1].edit['data-index'], '1');
  }
});

test('short generated-panel lettering avoids the expected face regions when there is space', () => {
  const p = fresh(); p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { duration: 1, draft: 'Edda waits.', dialogue: 'Noel: Hello.', notes: 'Two-shot of Edda and Noel.' });
  const [beat] = chapterBeats(p), data = 'data:image/png;base64,' + makePNG(3, 2, () => [80, 90, 100]).toString('base64');
  p.assets.test = { name: 'Saved art.png', type: 'image/png', data };
  p.scenes[0].mangaArt = { [beat.key]: 'test' };
  const svg = renderScenePanels(p, p.scenes[0].id, { rtl: false })[0].svg;
  const [, width, height] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  const faces = [.3, .72].map(x => ({ x0: width * (x - .1), x1: width * (x + .1), y0: height * .27, y1: height * .53 }));
  for (const block of groups(svg)[0]) for (const face of faces) assert.ok(block.x1 <= face.x0 || block.x0 >= face.x1 || block.y1 <= face.y0 || block.y0 >= face.y1, 'complete lettering avoids the approximate face region');
});

test('mystery lettering is shorter, with stable planning and intact source text', () => {
  const p = fresh(), before = structuredClone(p), plan = artPlan(p), beats = chapterBeats(p);
  assert.ok(beats.length >= 6);
  assert.equal(new Set(beats.map(beat => beat.sceneId + ':' + beat.key)).size, beats.length);
  const rendered = p.scenes.flatMap(scene => renderScenePanels(p, scene.id, { rtl: false, art: false }));
  const blocks = rendered.flatMap(panel => groups(panel.svg).flat());
  assert.ok(blocks.map(block => block.text).join(' ').split(/\s+/).length < 100, 'depicted action no longer repeats as narration');
  assert.ok(blocks.some(block => /addressed to her/i.test(block.text)), 'unseen addressee remains');
  assert.ok(rendered.every(panel => panel.svg.includes('scale(1)')), 'the real fixture retains normal-size text');
  assert.ok(blocks.some(block => block.text === 'NO LETTER.'));
  assert.ok(blocks.some(block => block.text.includes("CAN'T KEEP IT ALIVE ALONE.")));
  assert.deepEqual(artPlan(p), plan); assert.deepEqual(p, before);
  assert.ok(rendered.every(panel => !panel.svg.includes('data-edit="title"')));
});

test('action captions retain unseen ownership, quantities, motives, evidence and original wording', async () => {
  const { adaptMangaNarration } = await import('../src/writing/manga-lettering-display.js');
  const personas = [{ id: 'a', name: 'Aiko' }, { id: 'r', name: 'Ren' }];
  for (const text of ["Aiko gives Ren her father's key.", 'Aiko holds three keys.', 'Aiko smiles to deceive Ren.',
    'Aiko opens the envelope that proves Ren is innocent.', 'Aiko holds a forged letter.', 'Aiko arrived yesterday carrying a letter addressed to Ren.']) {
    const parts = adaptMangaNarration({ text, cast: ['a','r'] }, { personas });
    assert.equal(parts.map(part => part.text).join(' '), text);
  }
  assert.deepEqual(adaptMangaNarration({ text: 'Aiko opens the door.', cast: ['a','r'] }, { personas }), []);
  const caption = adaptMangaNarration({ text: 'Aiko arrives at the station with an empty envelope addressed to her in hand.', cast: ['a','r'] }, { personas });
  assert.equal(caption[0].text, 'An empty envelope addressed to her.');
});
