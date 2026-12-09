import test from "node:test";
import assert from "node:assert/strict";
import snapshot from "../docs/default-project.mangamation.json" with { type: "json" };
import { defaultProject } from "../src/default-project.js";
import { MAX_PROJECT_ARTWORK_BYTES } from "../src/project-limits.js";
import { chapterBeats, mangaBuildPlan, mangaPageFrames } from "../src/writing/manga-render.js";
import { mangaArtworkStatus } from "../src/writing/manga-status.js";

// Reuse one validated book for these checks instead of cloning its embedded
// artwork in each subtest. Only the independence check needs a second instance.
test("the bundled default is the completed, independently editable Gulf manga", async (t) => {
  const project = defaultProject();

  await t.test("the five scenes retain all 42 drawings, originals, cover and photo references", () => {
    assert.equal(project.title, "Mind the Gulf (of Execution)");
    assert.deepEqual(project.personas.map(person => person.name), ["Khayri", "Tejas", "Promptzilla", "Professor Masson"]);
    assert.equal(project.scenes.length, 5);
    assert.equal(project.scenes[0].title, "The lab");
    assert.deepEqual(project.scenes.map(scene => Object.keys(scene.mangaArt).length), [7, 15, 6, 5, 9]);
    assert.equal(Object.keys(project.assets).length, 96);
    assert.ok(Object.values(project.assets).reduce((total, asset) => total + asset.data.length, 0) < MAX_PROJECT_ARTWORK_BYTES);
    for (const [id, asset] of Object.entries(project.assets)) {
      assert.equal(asset.name, snapshot.assets[id].name);
      assert.ok(asset.data === snapshot.assets[id].data, `${id}: validation preserves its embedded pixels`);
    }
    const current = [], originals = [];
    for (const [index, scene] of project.scenes.entries()) {
      assert.equal(scene.draft, snapshot.scenes[index].draft);
      assert.equal(scene.dialogue, snapshot.scenes[index].dialogue);
      assert.deepEqual(scene.mangaArt, snapshot.scenes[index].mangaArt);
      assert.deepEqual(scene.mangaArtFits, snapshot.scenes[index].mangaArtFits);
      for (const [key, assetId] of Object.entries(scene.mangaArt)) {
        current.push(assetId);
        const fit = scene.mangaArtFits[key];
        assert.ok(fit, `${scene.id}/${key}: fitted source is retained`);
        originals.push(fit.sourceAsset);
        assert.ok(project.assets[assetId]);
        assert.ok(project.assets[fit.sourceAsset]);
        assert.notEqual(assetId, fit.sourceAsset);
      }
      for (const image of scene.board?.images || []) assert.ok(project.assets[image.asset], `board reference ${image.id}`);
      if (scene.settingImage) assert.ok(project.assets[scene.settingImage]);
      for (const panel of scene.panels || []) if (panel.artwork) assert.ok(project.assets[panel.artwork]);
    }
    assert.equal(new Set(current).size, 42);
    assert.equal(new Set(originals).size, 42);
    assert.ok(project.assets[project.mangaCover]);
    assert.ok(!current.includes(project.mangaCover), "cover remains independent from story panels");
    for (const name of ["Khayri.jpeg", "Tejas_photo.jpg", "damien_masson.jpg"])
      assert.ok(Object.values(project.assets).some(asset => asset.name === name), name);
  });

  await t.test("eight full pages contain every panel once with no unfinished image work", () => {
    const beats = chapterBeats(project), frames = mangaPageFrames(project, { rtl: false });
    const identity = value => `${value.sceneId}:${value.key}`;
    assert.equal(beats.length, 42);
    assert.deepEqual(frames.map(identity), beats.map(identity));
    assert.equal(new Set(frames.map(identity)).size, 42);
    const pageNumbers = [...new Set(frames.map(frame => frame.page))];
    assert.equal(pageNumbers.length, 8);
    for (const page of pageNumbers) {
      const cells = frames.filter(frame => frame.page === page);
      assert.ok(Math.abs(Math.max(...cells.map(frame => frame.y + frame.h)) - 857) < .001,
        `page ${page + 1}: panels reach the bottom margin`);
    }
    const plan = mangaBuildPlan(project, { rtl: false });
    const status = mangaArtworkStatus(project, { plan });
    assert.equal(status.total, 43);
    assert.equal(status.panelCount, 42);
    assert.equal(status.generated, 43);
    assert.equal(status.missing, 0);
    assert.equal(status.outdated, 0);
    assert.equal(status.fitting, 0);
    assert.ok(status.cover.hasArt);
  });

  await t.test("editing a default copy cannot alter the bundled source or another new copy", () => {
    const assetId = project.mangaCover;
    const original = {
      title: snapshot.title,
      draft: snapshot.scenes[0].draft,
      name: snapshot.assets[assetId].name,
      data: snapshot.assets[assetId].data,
    };
    project.title = "My new story";
    project.scenes[0].draft = "A different opening.";
    project.assets[assetId].name = "My cover.webp";
    project.assets[assetId].data = "data:image/webp;base64,YQ==";
    const next = defaultProject();
    assert.notEqual(next, project);
    assert.notEqual(next.scenes[0], project.scenes[0]);
    assert.notEqual(next.assets[assetId], project.assets[assetId]);
    for (const untouched of [snapshot, next]) {
      assert.equal(untouched.title, original.title);
      assert.equal(untouched.scenes[0].draft, original.draft);
      assert.equal(untouched.assets[assetId].name, original.name);
      assert.ok(untouched.assets[assetId].data === original.data, "the original cover pixels remain unchanged");
    }
  });
});
