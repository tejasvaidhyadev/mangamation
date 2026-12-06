import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { setSentence, setParagraph, setDialogueLine, setDialogueRow } from "../src/writing/writing-model.js";

test("editing a paced passage preserves its full original and later paragraphs", () => {
  const p = figureOneProject(), scene = p.scenes[0];
  const long = "word ".repeat(1100) + "ENDING.";
  scene.draft = long + "\n\nThe later paragraph stays.";
  assert.equal(setSentence(p, scene.id, 0, 0, "New " + long), true);
  assert.equal(scene.draft, "New " + long + "\n\nThe later paragraph stays.");
  assert.equal(setParagraph(p, scene.id, 0, "Other " + long), true);
  assert.equal(scene.draft, "Other " + long + "\n\nThe later paragraph stays.");
  const before = copy(scene);
  assert.equal(setSentence(p, scene.id, 0, 0, "x".repeat(20000)), false);
  assert.deepEqual(scene, before, "overflow rejects the whole edit, not its ending");
  assert.equal(setParagraph(p, scene.id, 0, "x".repeat(20000)), false);
  assert.deepEqual(scene, before);
});

test("editing long dialogue preserves its ending and every later line", () => {
  const p = figureOneProject(), scene = p.scenes[0];
  const long = "word ".repeat(1100) + "ENDING.";
  for (const edit of [setDialogueLine, setDialogueRow]) {
    scene.dialogue = `A: ${long}\nB: The answer stays.`;
    assert.equal(edit(p, scene.id, 0, { text: "New " + long, speakerId: "pa" }), true);
    assert.equal(scene.dialogue, `A: New ${long}\nB: The answer stays.`);
    const before = copy(scene);
    assert.equal(edit(p, scene.id, 0, { text: "x".repeat(20000), speakerId: "pa" }), false);
    assert.deepEqual(scene, before);
  }
});
