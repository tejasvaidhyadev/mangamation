import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject } from '../src/model.js';
import { splitSpeech, chapterBeats, artPlan } from '../src/writing/manga-render.js';
import { sentences, setSentence } from '../src/writing/writing-model.js';
import { mangaLetteringEntries } from '../src/writing/manga-lettering-display.js';

function story(draft, dialogue = '') {
  const project = figureOneProject(); project.scenes = [project.scenes[0]];
  Object.assign(project.scenes[0], { draft, dialogue, notes: '', duration: 1 });
  return project;
}
const parts = p => chapterBeats(p).flatMap(beat => beat.segments || [beat]);
const lines = p => parts(p).flatMap(part => part.dialogue);
const prompts = p => artPlan(p).map(item => item.prompt).join('\n');

test('explicit thoughts preserve their thinker and complete source without becoming spoken instructions', () => {
  for (const source of ['A thinks, “B is lying.”', '“B is lying,” A thinks.', 'A wonders, “Is B lying?”', '“B is lying,” A thought.']) {
    const p = story(source), before = structuredClone(p), line = lines(p)[0];
    assert.equal(line.kind, 'thought'); assert.equal(line.speakerId, 'pa');
    assert.equal(line.source, source); assert.equal(line.para, 0); assert.equal(line.sentence, 0);
    const prompt = prompts(p);
    assert.ok(prompt.includes(source));
    assert.match(prompt, /A thinks privately/); assert.doesNotMatch(prompt, /A says/);
    assert.deepEqual(p, before);
  }
});

test('private thought does not suppress an identical actual spoken line', () => {
  const p = story('A thinks, “I cannot trust B.”', 'A: I cannot trust B.');
  const all = lines(p);
  assert.equal(all.filter(line => line.kind === 'thought').length, 1);
  assert.equal(all.filter(line => line.kind !== 'thought' && line.lineIndex === 0).length, 1);
  assert.match(prompts(p), /A thinks privately/); assert.match(prompts(p), /A says/);
});

test('written clues retain literal wording and object context without inventing a speaker', () => {
  for (const source of ['The envelope reads “DO NOT OPEN”.', 'The password is “cannot leave”.', '“NEVER TRUST NOEL” is written on the wall.', 'The note says “There is no key”.']) {
    const p = story(source), line = lines(p)[0];
    assert.equal(line.kind, 'caption'); assert.equal(line.speakerId, null);
    assert.equal(line.text, source); assert.equal(line.source, source);
    assert.equal(line.para, 0); assert.equal(line.sentence, 0);
    assert.match(prompts(p), /Written clue or narration, not spoken/);
    assert.ok(prompts(p).includes(source));
    assert.doesNotMatch(prompts(p), /(?:A|B|someone) says/);
    assert.deepEqual(chapterBeats(p).flatMap(beat => beat.cast), []);
  }
});

test('actually spoken passwords remain speech, while explicitly unsaid words remain narration', () => {
  const spoken = lines(story('A says the password “green door”.'))[0];
  assert.notEqual(spoken.kind, 'caption'); assert.equal(spoken.speakerId, 'pa');
  for (const source of ['“Yes,” she did not say.', '“Yes,” A did not say.', '“Yes,” A never said.', 'A did not say “I agree”.', 'A doesn’t say “I agree”.']) {
    const p = story(source), line = lines(p)[0];
    assert.equal(line.kind, 'caption'); assert.equal(line.text, source);
    assert.doesNotMatch(prompts(p), /(?:A|B|someone) says/);
  }
});

test('a mixed written clue and utterance keep the clue in narration and only the utterance in speech', () => {
  const source = 'A reads the word “NO” and says “Leave.”';
  const p = story(source);
  assert.deepEqual(lines(p).map(line => line.text), ['Leave.']);
  assert.ok(parts(p).some(part => part.text.includes('the word “NO”')));
  assert.ok(prompts(p).includes(source));
});

test('post-quote thoughts share one editable source sentence, and hosted speech keeps its complete origin', () => {
  const source = 'A watches the door. “Do not trust B,” A thinks. B waits.';
  assert.deepEqual(sentences(source), ['A watches the door.', '“Do not trust B,” A thinks.', 'B waits.']);
  const p = story(source), thought = lines(p).find(line => line.kind === 'thought');
  assert.equal(thought.sentence, 1);
  assert.ok(prompts(p).includes('“Do not trust B,” A thinks.'));
  assert.ok(setSentence(p, p.scenes[0].id, thought.para, thought.sentence, '“I can trust B,” A thinks.'));
  assert.equal(p.scenes[0].draft, 'A watches the door. “I can trust B,” A thinks. B waits.');
  const hostedSource = 'A holds the key. “It does not fit,” A says.';
  assert.ok(prompts(story(hostedSource)).includes('“It does not fit,” A says.'));
});

test('adjacent prefix-attributed thought and speech produce each authored utterance exactly once', () => {
  const source = 'B thinks, “Keep the key.” A says, “I will stay.”';
  const p = story(source), before = structuredClone(p);
  assert.equal(splitSpeech(source).rest, '');
  const entries = chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas }));
  assert.deepEqual(entries.map(entry => [entry.kind, entry.thinkerId || entry.line?.speakerId, entry.text]),
    [['thought', 'pb', 'Keep the key.'], ['dialogue', 'pa', 'I will stay.']]);
  assert.ok(entries.every(entry => entry.line.source === source));
  assert.ok(prompts(p).includes(source), 'complete authored wording still reaches the image context');
  assert.deepEqual(p, before);
});

test('bare-tag cleanup preserves intentional repeated thoughts and meaningful narration', () => {
  const repeated = story('B thinks, “Keep the key.” B thinks, “Keep the key.”');
  const entries = chapterBeats(repeated).flatMap(beat => mangaLetteringEntries(beat, { personas: repeated.personas }));
  assert.deepEqual(entries.map(entry => [entry.kind, entry.text]), [['thought', 'Keep the key.'], ['thought', 'Keep the key.']]);
  for (const [source, fact] of [
    ['B thinks, “Keep the key.” A says, “I will stay.” A lies.', 'A lies.'],
    ['B thinks, “Keep the key.” A says quietly, “I will stay.”', 'A says quietly'],
    ['B thinks, “Keep the key.” A does not say “I will stay.”', 'A does not say'],
  ]) assert.ok((splitSpeech(source).rest || splitSpeech(source).literalCaption).includes(fact), fact);
});
