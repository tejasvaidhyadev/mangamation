import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject, activeNet } from "../src/model.js";
import { addBoardImage, addToCast } from "../src/writing/writing-model.js";
import { assignImageUse, imageUseValue } from "../src/writing/board-image-roles.js";
import { resolveSceneReferences } from "../src/writing/scene-references.js";

function example() {
  const p = figureOneProject(), s = p.scenes[0];
  const personaId = s.cast[0], name = p.personas.find(person => person.id === personaId).name;
  p.assets = { "asset-one": { name: `${name}.png`, data: "data:image/png;base64,AAAA" },
    "asset-two": { name: "second.png", data: "data:image/png;base64,BBBB" } };
  const first = addBoardImage(s, "asset-one", { caption: name });
  const second = addBoardImage(s, "asset-two", { caption: "Another drawing" });
  return { p, s, personaId, first, second };
}

test("explicit drawing selection replaces the previous choice and survives export/import", () => {
  const { p, s, personaId, first, second } = example();
  assert.equal(resolveSceneReferences(p, s).characters.find(ref => ref.personaId === personaId).imageId, first.id);
  assignImageUse(s, first, `persona:${personaId}`);
  assignImageUse(s, second, `persona:${personaId}`);
  assert.equal(first.referenceOnly, true);
  assert.equal(first.link, null);
  assert.deepEqual(second.link, { kind: "persona", id: personaId });
  const restored = validateProject(copy(p));
  const refs = resolveSceneReferences(restored, restored.scenes[0]);
  assert.equal(refs.characters.find(ref => ref.personaId === personaId).imageId, second.id);
  assert.equal(restored.scenes[0].board.images.find(image => image.id === first.id).referenceOnly, true);
});

test("setting selection uses a board image ID and overrides a character-like filename", () => {
  const { p, s, first, second } = example();
  s.settingImage = "asset-two";
  assignImageUse(s, first, "setting");
  assert.equal(s.backgroundImage, first.id);
  assert.equal(s.settingImage, undefined);
  assert.equal(imageUseValue(s, first), "setting");
  let refs = resolveSceneReferences(p, s);
  assert.equal(refs.setting.imageId, first.id);
  assert.equal(refs.characters.length, 0);
  assignImageUse(s, second, "setting");
  assert.equal(first.referenceOnly, true);
  refs = resolveSceneReferences(p, s);
  assert.equal(refs.setting.imageId, second.id);
  const restored = validateProject(copy(p));
  assert.equal(restored.scenes[0].backgroundImage, second.id);
});

test("Board only excludes the reference; Auto restores name matching without deleting the card", () => {
  const { p, s, personaId, first } = example();
  const before = s.board.images.length;
  assignImageUse(s, first, "reference");
  assert.equal(imageUseValue(s, first), "reference");
  assert.equal(resolveSceneReferences(p, s).characters.length, 0);
  assignImageUse(s, first, "auto");
  assert.equal(first.referenceOnly, undefined);
  assert.equal(resolveSceneReferences(p, s).characters.find(ref => ref.personaId === personaId).imageId, first.id);
  assert.equal(s.board.images.length, before);
});

test("an image cannot be assigned to a character outside the scene cast", () => {
  const { s, first } = example();
  const before = copy(s);
  assert.equal(assignImageUse(s, first, "persona:missing"), false);
  assert.deepEqual(s, before);
});

test("any existing active-graph character can join the scene and receive an image", () => {
  const { p, s, first } = example();
  const net = activeNet(p, s.start);
  const available = net.personaIds.find(id => !s.cast.includes(id));
  assert.ok(available, "fixture has another graph character beyond its staged cast");
  assert.equal(addToCast(p, s, { id: available }), true);
  assert.equal(assignImageUse(s, first, `persona:${available}`), true);
  assert.equal(resolveSceneReferences(p, s).characters.find(ref => ref.personaId === available).imageId, first.id);
});
