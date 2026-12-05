import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { addBoardNote, addBoardImage } from "../src/writing/writing-model.js";
import { boardConnection, connectBoardMaterial } from "../src/writing/board-connections.js";
import { sceneBoardText } from "../src/writing/scene-board-context.js";

function example() {
  const project = figureOneProject(), scene = project.scenes[0];
  const note = addBoardNote(scene, { text: "Keeps a folded map.", x: 14, y: 68 });
  return { project, scene, note, key: `note:${note.id}`, personaId: scene.cast[0] };
}

test("note-to-character and character-to-note gestures produce the same stored association", () => {
  const { scene, note, key, personaId } = example();
  const expected = { key, link: { kind: "persona", id: personaId } };
  assert.deepEqual(boardConnection(scene, key, expected.link), expected);
  assert.deepEqual(boardConnection(scene, `persona:${personaId}`, { kind: "note", id: note.id }), expected);
  assert.equal(note.link, null, "target preview never changes authored data");
});

test("reconnecting preserves note text and position, round-trips, and changes the model's named context", () => {
  const { project, scene, note, key, personaId } = example();
  const before = copy(project);
  assert.equal(connectBoardMaterial(scene, key, { kind: "persona", id: personaId }), true);
  const other = scene.cast.find(id => id !== personaId);
  assert.ok(other);
  assert.equal(connectBoardMaterial(scene, `persona:${other}`, { kind: "note", id: note.id }), true);
  assert.equal(note.text, before.scenes[0].board.notes.find(item => item.id === note.id).text);
  assert.deepEqual([note.x, note.y], [14, 68]);
  assert.deepEqual(note.link, { kind: "persona", id: other });
  const restored = validateProject(copy(project));
  const name = project.personas.find(person => person.id === other).name;
  assert.ok(sceneBoardText(restored, restored.scenes[0]).includes(`Note for ${name}: Keeps a folded map.`));
  assert.equal(before.scenes[0].board.notes.find(item => item.id === note.id).link, null, "the ordinary pre-commit Undo snapshot remains unlinked");
  assert.equal(connectBoardMaterial(scene, key, { kind: "persona", id: other }), false, "an unchanged link creates no new mutation");
});

test("missing, deleted, self and out-of-cast targets cannot connect or change an existing link", () => {
  const { scene, note, key, personaId } = example();
  connectBoardMaterial(scene, key, { kind: "persona", id: personaId });
  const before = copy(scene);
  for (const [from, target] of [
    [key, null], [key, { kind: "note", id: note.id }], [key, { kind: "note", id: "deleted" }],
    [key, { kind: "persona", id: "not-on-stage" }], ["note:deleted", { kind: "persona", id: personaId }],
    [`persona:${personaId}`, { kind: "persona", id: personaId }],
    ["persona:not-on-stage", { kind: "note", id: note.id }],
  ]) assert.equal(connectBoardMaterial(scene, from, target), false);
  assert.deepEqual(scene, before);
});

test("existing card and scene pins remain supported", () => {
  const { scene, key } = example();
  const other = addBoardNote(scene, { text: "Another scene detail." });
  assert.equal(connectBoardMaterial(scene, key, { kind: "note", id: other.id }), true);
  assert.equal(connectBoardMaterial(scene, key, { kind: "card", id: "stage" }), true);
});

test("connecting from a character assigns an image through its existing role rules", () => {
  const { scene, personaId } = example();
  const image = addBoardImage(scene, "test-asset", { caption: "Character reference" });
  image.referenceOnly = true;
  scene.backgroundImage = image.id;
  assert.equal(connectBoardMaterial(scene, `persona:${personaId}`, { kind: "card", id: `img:${image.id}` }), true);
  assert.deepEqual(image.link, { kind: "persona", id: personaId });
  assert.equal(image.referenceOnly, undefined);
  assert.equal(scene.backgroundImage, undefined);
});
