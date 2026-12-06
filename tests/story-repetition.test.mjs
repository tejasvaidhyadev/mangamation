import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject, copy } from '../src/model.js';
import { initializeSync, refreshPanels } from '../src/sync.js';
import { writeActionIntoDraft, updateStagedScene } from '../src/writing/writing-model.js';
import { prepareSync, applySyncPlan, syncPending } from '../src/writing/writing-sync.js';
import { reviseStory } from '../src/writing/writing-revise.js';
import { checkReviseOutput, createWritingService } from '../src/ai/writing-service.js';

test('Write into draft recognizes sentences inside a paragraph and remains a no-op on repeated clicks', () => {
  const scene = { draft: 'Edda opens the envelope. Noel points toward the lamp.', action: 'Edda opens the envelope. Noel points toward the lamp.' };
  const before = copy(scene);
  for (let i = 0; i < 3; i++) assert.equal(writeActionIntoDraft(scene), 0);
  assert.deepEqual(scene, before);
  scene.action += ' The lining reveals a key.';
  assert.equal(writeActionIntoDraft(scene), 1);
  assert.equal(scene.draft, before.draft + '\n\nThe lining reveals a key.');
  assert.equal(writeActionIntoDraft(scene), 0);
});

test('copying action preserves authored repetitions, quoted attribution, negation and nonmatching paraphrases', () => {
  const repeated = 'Edda waits. Edda waits. “There is no letter,” Edda says.';
  const scene = { draft: repeated, action: 'Edda waits. “There is no letter,” Edda says.' };
  assert.equal(writeActionIntoDraft(scene), 0); assert.equal(scene.draft, repeated);
  scene.action = 'Edda does not wait. Edda remains beside the gate.';
  assert.equal(writeActionIntoDraft(scene), 2, 'a different meaning or wording is never fuzzy-deleted');
  assert.equal(scene.draft, repeated + '\n\nEdda does not wait.\n\nEdda remains beside the gate.');
  const spaced = { draft: 'Edda opens the envelope.\nNoel points toward the lamp.', action: 'Edda opens the envelope. Noel points toward the lamp.' };
  assert.equal(writeActionIntoDraft(spaced), 0); assert.ok(spaced.draft.includes('\n'), 'a no-op does not reformat original prose');
});

test('editing a staged scene shares sentence-aware merging without appending a second telling', () => {
  const p = figureOneProject(), scene = p.scenes[0];
  const source = 'A opens the envelope. B points toward the lamp.';
  scene.draft = source; scene.action = '';
  const input = { title: scene.title, cast: [...scene.cast], placements: Object.fromEntries(scene.placements.map(item => [item.id, item])), what: source, dialogue: scene.dialogue, notes: scene.notes };
  updateStagedScene(p, scene.id, input);
  assert.equal(scene.draft, source);
  updateStagedScene(p, scene.id, { ...input, what: source + ' A finds the key.' });
  assert.equal(scene.draft, source + '\n\nA finds the key.');
  updateStagedScene(p, scene.id, { ...input, what: source + ' A finds the key.' });
  assert.equal(scene.draft, source + '\n\nA finds the key.');
});

const longSentence = 'Edda holds the empty envelope beneath the station lamp while Noel watches the shadow of a small brass key inside its hidden lining.';
const requestFor = (draft, dialogue = '') => ({ targetSceneIds: ['scene'], scenes: [{ id: 'scene', draft, dialogue }] });
const outputFor = (draft, dialogue = '') => ({ scenes: [{ id: 'scene', draft, dialogue }] });

test('revision output rejects newly repeated long paragraphs and sentences without changing source', () => {
  const req = requestFor(longSentence), before = copy(req);
  for (const text of [`${longSentence}\n\n${longSentence}`, `${longSentence} ${longSentence}`, `${longSentence}\n\n${longSentence.replaceAll(' ', '  ')}`])
    assert.throws(() => checkReviseOutput(outputFor(text), req), /introduced a repeated passage.*Nothing was changed/);
  const inventedRepeat = 'Noel places the brass key into Edda’s open hand, then points to the narrow staircase that leads toward the station roof.';
  assert.throws(() => checkReviseOutput(outputFor(`${inventedRepeat}\n\n${inventedRepeat}`), req), /repeated passage/);
  assert.deepEqual(req, before);
});

test('existing intentional repetition and meaningful differences survive exact repetition checks', () => {
  const repeated = `${longSentence}\n\n${longSentence}`;
  assert.equal(checkReviseOutput(outputFor(repeated), requestFor(repeated)).scenes[0].draft, repeated);
  assert.throws(() => checkReviseOutput(outputFor(`${repeated}\n\n${longSentence}`), requestFor(repeated)), /repeated passage/);
  const different = longSentence.replace('holds the empty envelope', 'does not hold the empty envelope');
  const result = `${longSentence}\n\n${different}`;
  assert.equal(checkReviseOutput(outputFor(result), requestFor(longSentence)).scenes[0].draft, result);
  assert.equal(checkReviseOutput(outputFor('No. No. No.'), requestFor('No.')).scenes[0].draft, 'No. No. No.', 'short echoes are not guessed to be accidental');
  const dialogue = `Edda: ${longSentence}\nNoel: ${longSentence}`;
  assert.equal(checkReviseOutput(outputFor('', dialogue), requestFor('')).scenes[0].dialogue, dialogue, 'two explicit speakers can say the same words');
  assert.throws(() => checkReviseOutput(outputFor('', `${dialogue}\nEdda: ${longSentence}`), requestFor('')), /repeated passage/);
});

test('a repeated model rewrite aborts the entire Sync, and a good retry settles repeated Sync and panel refreshes', async () => {
  const p = figureOneProject(), scene = p.scenes[0];
  scene.draft = longSentence; initializeSync(p); scene.notes += ' Rain shines on the stones.';
  const original = copy(p), calls = [];
  let duplicate = true;
  const service = createWritingService({ getClient: () => ({ responses: { create: async request => {
    calls.push(request); const input = JSON.parse(request.input), id = input.targetSceneIds[0], target = input.scenes.find(item => item.id === id);
    return { status: 'completed', output: [], output_text: JSON.stringify({ scenes: [{ id, draft: duplicate ? `${target.draft}\n\n${target.draft}` : target.draft, dialogue: target.dialogue }] }) };
  } } }) });
  const revise = (project, options) => reviseStory(project, options, service.revise);
  await assert.rejects(() => prepareSync(p, { direction: 'graph', revise }), /repeated passage/);
  assert.deepEqual(p, original); assert.equal(service.status().busy, false);
  assert.match(calls[0].instructions, /Do not retain an old paragraph and append its revision or near-paraphrase/);
  duplicate = false;
  const plan = await prepareSync(p, { direction: 'graph', revise }), result = applySyncPlan(plan).project;
  assert.equal(result.scenes[0].draft, longSentence); assert.equal(syncPending(result).count, 0);
  await prepareSync(result, { direction: 'graph', revise });
  assert.equal(calls.length, 2, 'the settled second Sync starts no new model request');
  const text = result.scenes.map(item => [item.draft, item.dialogue]);
  for (let i = 0; i < 3; i++) for (const item of result.scenes) refreshPanels(result, item);
  assert.deepEqual(result.scenes.map(item => [item.draft, item.dialogue]), text, 'rebuilding the panel plan never appends narrative');
  assert.deepEqual(applySyncPlan(plan).project.scenes.map(item => [item.draft, item.dialogue]), text, 'reapplying a reviewed result replaces the same complete project');
});
