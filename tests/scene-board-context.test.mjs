import test from "node:test";
import assert from "node:assert/strict";
import { sceneBoardText, sceneSettingText } from "../src/writing/scene-board-context.js";

function story() {
  return { project: { personas: [{ id: "mira", name: "Mira" }, { id: "theo", name: "Theo" }, { id: "sora", name: "Sora" }],
    assets: {
      portrait: { name: "Mira.png", data: "data:image/png;base64,AAAA" },
      setting: { name: "forest.png", data: "data:image/png;base64,BBBB" },
      absent: { name: "Sora.png", data: "data:image/png;base64,CCCC" },
    } }, scene: { cast: ["mira", "theo"], background: "village", board: { notes: [], images: [] } } };
}

test("the resolved custom setting caption overrides an old preset; authored description comes first", () => {
  const { project, scene } = story();
  scene.board.images.push({ id: "forest-card", asset: "setting", caption: "  A pine forest after rain.  " });
  scene.backgroundImage = "forest-card";
  assert.equal(sceneSettingText(project, scene), "A pine forest after rain.");
  scene.settingDescription = "  A clearing beside a stream.  ";
  assert.equal(sceneSettingText(project, scene), "A clearing beside a stream.");
  assert.equal(scene.background, "village", "reading current context does not alter stored presets");
});

test("an unnamed custom setting stays neutral instead of falling back to a village", () => {
  const { project, scene } = story();
  scene.board.images.push({ id: "forest-card", asset: "setting", caption: "  " });
  scene.backgroundImage = "forest-card";
  assert.equal(sceneSettingText(project, scene), "Custom setting reference (location not described)");
  delete scene.backgroundImage;
  scene.board.images = [];
  assert.equal(sceneSettingText(project, scene), "village");
});

test("legacy asset-ID settings use their available caption without using Board-only captions", () => {
  const { project, scene } = story();
  scene.settingImage = "setting";
  scene.board.images.push({ id: "legacy-card", asset: "setting", caption: "A shaded courtyard." });
  assert.equal(sceneSettingText(project, scene), "A shaded courtyard.");
  scene.board.images[0].referenceOnly = true;
  assert.equal(sceneSettingText(project, scene), "Custom setting reference (location not described)");
});

test("auto-assigned image captions carry the resolved character's exact name", () => {
  const { project, scene } = story();
  scene.board.images.push({ id: "portrait-card", asset: "portrait", caption: "Carries a folded map." });
  scene.board.notes.push({ kind: "outfit", text: "A patched blue coat.", link: { kind: "persona", id: "theo" } });
  assert.equal(sceneBoardText(project, scene), "Outfit for Theo: A patched blue coat.\nImage reference for Mira: Carries a folded map.");
  scene.board.images[0].link = { kind: "persona", id: "theo" };
  assert.equal(sceneBoardText(project, scene), "Outfit for Theo: A patched blue coat.\nImage reference for Theo: Carries a folded map.");
  delete project.assets.portrait;
  assert.equal(sceneBoardText(project, scene), "Outfit for Theo: A patched blue coat.\nImage reference for Theo: Carries a folded map.", "an explicit text association survives a missing image");
});

test("a selected setting never acquires a character name from its filename or stale pin", () => {
  const { project, scene } = story();
  scene.board.images.push({ id: "setting-card", asset: "portrait", caption: "A woodland path.", link: { kind: "persona", id: "mira" } });
  scene.backgroundImage = "setting-card";
  assert.equal(sceneSettingText(project, scene), "A woodland path.");
  assert.equal(sceneBoardText(project, scene), "Image reference: A woodland path.");
});

test("Board-only, ambiguous and out-of-cast captions remain excluded from story context", () => {
  const { project, scene } = story();
  scene.board.images = [
    { id: "private", asset: "setting", caption: "Private location.", referenceOnly: true },
    { id: "ambiguous", asset: "setting", caption: "Mira and Theo both carry this." },
    { id: "absent", asset: "absent", caption: "Carries a cane." },
  ];
  assert.equal(sceneBoardText(project, scene), "");
});
