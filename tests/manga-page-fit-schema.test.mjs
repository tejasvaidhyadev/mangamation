import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject, MAX_MANGA_ART_PER_SCENE, MAX_MANGA_PAGE_FIT_PANELS } from "../src/model.js";
import { chapterBeats, captureMangaPageAspects } from "../src/writing/manga-render.js";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { makePNG } from "../scripts/png.mjs";

const image = (w, h) => ({ name: "Original.png", type: "image/png", data: "data:image/png;base64," + makePNG(w, h, () => [30, 80, 100]).toString("base64") });
function fixture() {
  const project = figureOneProject(), scene = project.scenes[0]; project.scenes = [scene];
  Object.assign(scene, { draft: "A waits beside the gate.", action: "A waits beside the gate.", dialogue: "", notes: "", duration: 1 });
  project.assets["asset-original"] = image(3, 2);
  for (const beat of chapterBeats(project)) (scene.mangaArt ??= {})[beat.key] = "asset-original";
  return { project, scene };
}

test("page-fit seeds round-trip without adding metadata to older projects", () => {
  const { project, scene } = fixture(), before = copy(project);
  assert.equal(validateProject(project).mangaPageFit, undefined);
  project.mangaPageFit = { version: 1, aspects: { [scene.id]: { valid: 1.5, close: 2 / 3 } }, ignored: true };
  const restored = validateProject(project);
  assert.deepEqual(restored.mangaPageFit, { version: 1, aspects: { [scene.id]: { valid: 1.5, close: 2 / 3 } } });
  delete restored.mangaPageFit;
  assert.deepEqual(restored, validateProject(before), "optional layout normalization changes no source fields");
});

test("page-fit import filters unknown scenes and malformed ratios or keys", () => {
  const { project, scene } = fixture();
  project.mangaPageFit = JSON.parse(`{"version":1,"aspects":{"${scene.id}":{"good":1.5,"minimum":0.01,"maximum":100,"zero":0,"negative":-1,"string":"1","small":0.001,"large":101,"constructor":1,"prototype":1,"__proto__":1,"bad key":1},"missing":{"good":1},"__proto__":{"polluted":1}}}`);
  project.mangaPageFit.aspects[scene.id].nan = NaN;
  project.mangaPageFit.aspects[scene.id].infinite = Infinity;
  assert.deepEqual(validateProject(project).mangaPageFit, { version: 1, aspects: { [scene.id]: { good: 1.5, minimum: .01, maximum: 100 } } });
  assert.equal({}.polluted, undefined);
  for (const invalid of [null, [], "bad", { version: 2, aspects: {} }, { version: 1 }, { version: 1, aspects: [] }]) {
    project.mangaPageFit = invalid;
    assert.equal(validateProject(project).mangaPageFit, undefined);
  }
  project.mangaPageFit = { version: 1, aspects: {} };
  assert.deepEqual(validateProject(project).mangaPageFit, project.mangaPageFit, "an explicit empty snapshot retains the chosen mode");
});

test("page-fit snapshots enforce per-scene and whole-book bounds", () => {
  const { project, scene } = fixture();
  const entries = count => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, 1]));
  project.mangaPageFit = { version: 1, aspects: { [scene.id]: entries(MAX_MANGA_ART_PER_SCENE) } };
  assert.equal(Object.keys(validateProject(project).mangaPageFit.aspects[scene.id]).length, MAX_MANGA_ART_PER_SCENE);
  project.mangaPageFit.aspects[scene.id].extra = 1;
  assert.equal(validateProject(project).mangaPageFit, undefined);
  const sceneCount = MAX_MANGA_PAGE_FIT_PANELS / MAX_MANGA_ART_PER_SCENE;
  project.scenes = Array.from({ length: sceneCount + 1 }, (_, i) => ({ ...copy(scene), id: `fit${i}` }));
  project.mangaPageFit = { version: 1, aspects: Object.fromEntries(project.scenes.slice(0, sceneCount).map(s => [s.id, entries(MAX_MANGA_ART_PER_SCENE)])) };
  assert.ok(validateProject(project).mangaPageFit);
  project.mangaPageFit.aspects[project.scenes.at(-1).id] = { extra: 1 };
  assert.equal(validateProject(project).mangaPageFit, undefined);
});

test("fitted-image provenance keeps original assets and strips malformed metadata", () => {
  const { project, scene } = fixture(), stamp = "art-v2-1234567890abcdef:1234567890abcdef";
  scene.mangaArtFits = { good: { sourceAsset: "asset-original", sourceStamp: stamp, targetAspect: 1.25, extra: true },
    legacy: { sourceAsset: "asset-original", sourceStamp: "", targetAspect: 2 / 3 },
    missing: { sourceAsset: "missing", sourceStamp: stamp, targetAspect: 1 },
    badratio: { sourceAsset: "asset-original", sourceStamp: stamp, targetAspect: 0 },
    badstamp: { sourceAsset: "asset-original", sourceStamp: "x".repeat(161), targetAspect: 1 },
    controls: { sourceAsset: "asset-original", sourceStamp: "bad\u0000", targetAspect: 1 } };
  const restored = validateProject(project);
  assert.deepEqual(restored.scenes[0].mangaArtFits, {
    good: { sourceAsset: "asset-original", sourceStamp: stamp, targetAspect: 1.25 },
    legacy: { sourceAsset: "asset-original", sourceStamp: "", targetAspect: 2 / 3 },
  });
  assert.deepEqual(restored.assets, project.assets);
  scene.mangaArtFits = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE + 1 }, (_, i) => [`k${i}`, scene.mangaArtFits.good]));
  assert.equal(validateProject(project).scenes[0].mangaArtFits, undefined);
  for (const invalid of [null, [], "bad"]) {
    scene.mangaArtFits = invalid;
    assert.equal(validateProject(project).scenes[0].mangaArtFits, undefined);
  }
});

test("first Fit snapshots original aspects; repeated fitting never learns replacement dimensions", () => {
  const { project, scene } = fixture(), expected = captureMangaPageAspects(project), before = copy(project);
  assert.ok(fitMangaPages(project));
  assert.deepEqual(project.mangaPageFit, { version: 1, aspects: expected });
  const first = copy(project.mangaPageFit);
  project.assets["asset-original"] = image(2, 3);
  assert.notDeepEqual(captureMangaPageAspects(project), expected);
  assert.equal(fitMangaPages(project), false);
  assert.deepEqual(project.mangaPageFit, first, "replacement artwork cannot feed back into packing seeds");
  project.assets["asset-original"] = before.assets["asset-original"];
  const after = copy(project); delete after.mangaPageFit;
  assert.deepEqual(after, before, "fitting did not change story, assets, or image provenance");
  project.scenes.push({ ...copy(scene), id: "newscene", mangaArt: {} });
  assert.ok(fitMangaPages(project));
  assert.deepEqual(project.mangaPageFit.aspects[scene.id], first.aspects[scene.id]);
  assert.ok(Object.keys(project.mangaPageFit.aspects.newscene).length, "new panels receive deterministic seeds even without art");
  assert.equal(fitMangaPages(project), false);
});
