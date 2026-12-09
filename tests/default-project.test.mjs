import test from "node:test";
import assert from "node:assert/strict";
import snapshot from "../docs/default-project.mangamation.json" with { type: "json" };
import { defaultProject } from "../src/default-project.js";
import { MAX_PROJECT_ARTWORK_BYTES } from "../src/project-limits.js";
import { chapterBeats, mangaBuildPlan, mangaPageFrames } from "../src/writing/manga-render.js";
import { mangaArtworkStatus } from "../src/writing/manga-status.js";
import { captureArtworkJob, prepareArtworkRequest } from "../src/writing/art-job.js";
import { imageAspect } from "../src/writing/image-aspect.js";

// Reuse one validated book for these checks instead of cloning its embedded
// artwork in each subtest. Only the independence check needs a second instance.
test("the bundled default preserves the reviewed, independently editable Gulf manga", async (t) => {
  const project = defaultProject();

  await t.test("the five scenes retain the reviewed story, saved drawings, originals and references", () => {
    assert.equal(project.title, "Mind the Gulf (of Execution) (copy)");
    assert.deepEqual(project.personas.map(person => person.name), ["Khayri", "Tejas", "Promptzilla", "Professor Masson"]);
    assert.equal(project.scenes.length, 5);
    assert.equal(project.scenes[0].title, "The lab");
    // The reviewed export deliberately retains the two previous opening shots
    // alongside their replacements. Loading must not discard that saved work.
    assert.deepEqual(project.scenes.map(scene => Object.keys(scene.mangaArt).length), [9, 15, 6, 5, 9]);
    assert.equal(Object.keys(project.assets).length, 99);
    assert.ok(Object.values(project.assets).reduce((total, asset) => total + asset.data.length, 0) < MAX_PROJECT_ARTWORK_BYTES);
    assert.deepEqual({ ...project, assets: undefined }, { ...snapshot, assets: undefined },
      "loading preserves all exported story, graph, bubble positions and provenance fields");
    for (const [id, asset] of Object.entries(project.assets)) {
      assert.equal(asset.name, snapshot.assets[id].name);
      assert.ok(asset.data === snapshot.assets[id].data, `${id}: validation preserves its embedded pixels`);
      assert.ok(imageAspect(asset.data) > 0, `${id}: image dimensions are readable`);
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
    assert.equal(new Set(current).size, 44);
    assert.equal(new Set(originals).size, 44);
    assert.ok(project.assets[project.mangaCover]);
    assert.ok(!current.includes(project.mangaCover), "cover remains independent from story panels");
    for (const name of ["Khayri.jpeg", "Tejas_photo.jpg", "damien_masson.jpg"])
      assert.ok(Object.values(project.assets).some(asset => asset.name === name), name);
  });

  await t.test("eight full pages retain every panel and report the saved unfinished work honestly", () => {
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
    assert.equal(status.generated, 37);
    assert.equal(status.missing, 0);
    assert.equal(status.outdated, 6);
    assert.equal(status.fitting, 14);
    assert.ok(status.cover.hasArt);
    assert.ok(status.cover.outdated, "the existing cover remains visible without rewriting its provenance");
    assert.deepEqual(status.items.filter(item => item.outdated && item.sceneId).map(item => item.key),
      ["p0n4milj", "p000047p", "p1t2qx5u", "p03son1y", "p0mvp61w"]);
    assert.ok(status.items.filter(item => item.needsFit).every(item => item.sceneId === "reference-scene-2"));
    assert.deepEqual(status.items.slice(0, 2).map(item => ({ key: item.key, current: !item.outdated, fitted: !item.needsFit })),
      [{ key: "p0i7j44l", current: true, fitted: true }, { key: "p101c4oz", current: true, fitted: true }]);
  });

  await t.test("both opening panels send Khayri and Tejas's exact assigned photos before the guide", async () => {
    const plan = mangaBuildPlan(project, { rtl: false });
    const photos = [project.assets["asset-photo-mia"].data, project.assets["asset-photo-kai"].data];
    for (const item of plan.slice(0, 2)) {
      assert.deepEqual(item.cast, ["mia", "kai"]);
      const job = captureArtworkJob(project, plan, item);
      assert.deepEqual(job.request.references.map(reference => [reference.role, reference.label]),
        [["character", "Design of Khayri"], ["character", "Design of Tejas"], ["sketch", "Scene staging and sketch"]]);
      assert.deepEqual(job.request.referenceIssues, []);
      assert.deepEqual(job.request.omittedReferences, []);
      const guide = "data:image/png;base64,c3RhZ2luZy1ndWlkZQ==";
      const prepared = await prepareArtworkRequest(job, { rasterize: async () => guide });
      assert.equal(prepared.body.references.length, 3);
      for (const [index, photo] of photos.entries())
        assert.ok(prepared.body.references[index] === photo, `${item.key}: character ${index + 1} keeps its photo bytes`);
      assert.equal(prepared.body.references[2], guide, "the staging guide remains separate from identity references");
    }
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
