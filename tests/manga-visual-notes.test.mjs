import test from 'node:test';
import assert from 'node:assert/strict';
import { figureOneProject, copy } from '../src/model.js';
import { artPlan, mangaBuildPlan } from '../src/writing/manga-render.js';
import { aiRequestFor, serviceBody, MAX_IMAGE_PROMPT } from '../src/writing/manga-ai-plan.js';
import { captureArtworkJob, prepareArtworkRequest, artworkIsCurrent, imageHash } from '../src/writing/art-job.js';
import { preflightMangaBuild } from '../src/writing/manga-build-plan.js';
import { makePNG } from '../scripts/png.mjs';

const png = value => 'data:image/png;base64,' + makePNG(2, 2, () => [value, 60, 90]).toString('base64');
function story() {
  const project = figureOneProject(), scene = project.scenes[0];
  project.scenes = [scene];
  Object.assign(scene, { duration: 1, draft: 'A stands beside B.', dialogue: '', background: 'station', notes: '' });
  return project;
}

test('every panel sends complete visual notes and explicitly uses the authored location over an automatic guess', () => {
  const project = story(), scene = project.scenes[0];
  scene.notes = 'Exterior railway platform at dusk; cobalt enamel station clock and rain on the copper canopy.\nA closed waiting-room door is behind the bench. Then show a close-up of the brass key, with three teeth and a crescent scratch.';
  const before = copy(project), plan = artPlan(project);
  assert.ok(plan.some(item => item.prompt.includes('quiet room')), 'the existing keyword guess reproduces the incorrect interior fallback');
  for (const item of plan) {
    const request = aiRequestFor(project, plan, item);
    assert.ok(request.prompt.includes(scene.notes), 'all exact details, punctuation and line breaks survive');
    assert.match(request.prompt, /explicit location.*visual notes is authoritative over automatically inferred/);
    assert.match(request.prompt, /current Shot and Moment only/);
    assert.match(request.prompt, /do not combine the sequence into a collage, repeat the whole sequence/);
    assert.equal(serviceBody(request).prompt, request.prompt, 'inspector and provider receive the same complete prompt');
    assert.equal(request.promptOverflow, null);
  }
  assert.deepEqual(project, before);
});

test('locked and custom settings retain precedence over scene-wide visual notes', () => {
  const project = story(), scene = project.scenes[0]; scene.notes = 'A room-shaped crate stands beside the railway tracks.';
  scene.settingLocked = true;
  let plan = artPlan(project), request = aiRequestFor(project, plan, plan[0]);
  assert.match(request.prompt, /author locked this scene to station/);
  assert.doesNotMatch(request.prompt, /visual notes is authoritative over automatically inferred/);
  scene.settingDescription = 'An open mountain platform with a red signal box.';
  plan = artPlan(project); request = aiRequestFor(project, plan, plan[0]);
  assert.ok(request.prompt.includes(scene.settingDescription));
  assert.match(request.prompt, /assigned setting image and explicit setting description define this location/);
});

test('panel and cover translate photographic character references into ink while preserving exact identity bytes', () => {
  const project = story(), scene = project.scenes[0], data = png(80);
  project.assets.portrait = { name: 'Reference photograph.png', data };
  scene.board = { notes: [], pos: {}, images: [{ id: 'portrait', asset: 'portrait', caption: 'A', x: 10, y: 10, link: { kind: 'persona', id: 'pa' } }] };
  const plan = mangaBuildPlan(project);
  for (const item of [plan.find(item => item.kind !== 'cover' && item.cast.includes('pa')), plan.at(-1)]) {
    const request = aiRequestFor(project, plan, item);
    assert.ok(request.references.some(reference => reference.data === data));
    assert.match(request.prompt, /Preserve recognizable identity/);
    assert.match(request.prompt, /reinterpret the recognizable person as drawn manga/);
    assert.match(request.prompt, /Never return a grayscale photograph, photorealistic portrait/);
    assert.match(request.prompt, /clean contour lines, hatching, solid blacks and screentones/);
  }
});

test('the cover receives every scene’s full visual notes as context for one opening-setting composition', () => {
  const project = figureOneProject();
  project.scenes[0].notes = 'Exterior railway platform beneath a ribbed copper canopy. A waiting room stays closed.';
  project.scenes[1].notes = 'Then a rooftop garden: chipped terracotta pots, climbing beans and a blue watering can.';
  const plan = mangaBuildPlan(project), request = aiRequestFor(project, plan, plan.at(-1));
  for (const scene of project.scenes) assert.ok(request.prompt.includes(`${scene.title}:\n${scene.notes}`));
  assert.match(request.prompt, /opening scene's complete visual notes is authoritative/);
  assert.match(request.prompt, /one cover composition/);
  assert.match(request.prompt, /Later locations and camera\/action sequences are context/);
  assert.match(request.prompt, /Draw no text from these notes/);
});

test('a visual-detail edit changes provenance even when the old shot parser and panel key do not change', () => {
  const project = story(), scene = project.scenes[0]; scene.notes = 'A copper canopy with a chipped blue clock.';
  let plan = artPlan(project), item = plan[0], job = captureArtworkJob(project, plan, item);
  project.assets.saved = { name: 'Saved.png', data: png(100) };
  scene.mangaArt = { [item.key]: 'saved' };
  scene.mangaArtSources = { [item.key]: `${job.source}:${imageHash(project, project.assets.saved.data)}` };
  assert.equal(artworkIsCurrent(project, plan, item), true);
  scene.notes = 'A copper canopy with a chipped red clock.';
  const next = artPlan(project);
  assert.equal(next[0].key, item.key, 'detail changes retain panel identity');
  assert.notEqual(captureArtworkJob(project, next, next[0]).source, job.source);
  assert.equal(artworkIsCurrent(project, next, next[0]), false);
  assert.equal(scene.mangaArt[item.key], 'saved', 'previous artwork remains available');
});

test('oversized visual notes remain complete for inspection and block both panels and cover before any generation', async () => {
  const project = story(), scene = project.scenes[0];
  scene.notes = 'AUTHORED_START ' + 'unique detail '.repeat(650) + ' AUTHORED_END';
  const plan = mangaBuildPlan(project), before = copy(project);
  for (const item of [plan[0], plan.at(-1)]) {
    const job = captureArtworkJob(project, plan, item);
    assert.ok(job.request.prompt.includes(scene.notes));
    assert.ok(job.request.promptOverflow.characters > MAX_IMAGE_PROMPT);
    let rasterCalls = 0, providerCalls = 0;
    await assert.rejects(async () => {
      await prepareArtworkRequest(job, { rasterize: async () => { rasterCalls++; return png(20); } });
      providerCalls++;
    }, /8,000-character image prompt limit/);
    assert.equal(rasterCalls, 0); assert.equal(providerCalls, 0);
  }
  assert.throws(() => preflightMangaBuild(project, plan), /8,000-character.*No images were requested/);
  assert.deepEqual(project, before);
});
