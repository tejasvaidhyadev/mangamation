import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject } from "../src/model.js";
import { addDropped } from "../src/writing/writing-model.js";
import { captureBoardImport } from "../src/writing/board-import-target.js";

function editor() {
  let project = figureOneProject(), alive = true;
  const history = [];
  const api = {
    get project() { return project; },
    commit(change) {
      const before = copy(project);
      change();
      project = validateProject(project, { restoreSuggestions: true });
      history.push(before);
      return true;
    },
  };
  return {
    api, history,
    capture: (id, spot) => captureBoardImport(api, id, spot, () => alive),
    replace: (next) => { project = next; },
    destroy: () => { alive = false; },
  };
}
const asset = { name: "reference.png", data: "data:image/png;base64,AAAA" };
const add = (scene, project, spot) => addDropped(project, scene, { assets: [asset], texts: ["A note"] }, spot);

test("delayed board imports retain their original scene and captured placement", async () => {
  const ed = editor(), first = ed.api.project.scenes[0].id, second = ed.api.project.scenes[1].id;
  const spot = { x: 14, y: 27 };
  const target = ed.capture(first, spot);
  let finish;
  const operation = new Promise((resolve) => { finish = resolve; }).then(() => target.apply(add, "Drop on board"));
  // While an image decodes, the user selects another scene and the layout moves.
  spot.x = 80;
  const currentScene = second;
  ed.api.project.scenes.find((s) => s.id === currentScene).title = "Another scene";
  finish();
  assert.equal(await operation, true);
  const a = ed.api.project.scenes.find((s) => s.id === first);
  const b = ed.api.project.scenes.find((s) => s.id === second);
  assert.equal(a.board.images.length, 1);
  assert.equal(a.board.images[0].x, 14);
  assert.equal(a.board.images[0].y, 27);
  assert.equal(a.board.notes.length, 1);
  assert.equal(b.board, undefined);
  assert.equal(ed.history.length, 1, "the import remains one undo step");
});

test("deleting the destination while reading an image leaves all other scenes untouched", () => {
  const ed = editor(), id = ed.api.project.scenes[0].id;
  const target = ed.capture(id, { x: 10, y: 20 });
  ed.api.project.scenes = ed.api.project.scenes.filter((s) => s.id !== id);
  const before = copy(ed.api.project);
  assert.equal(target.available(), false);
  assert.equal(target.apply(add), false);
  assert.deepEqual(ed.api.project, before);
  assert.equal(ed.history.length, 0);
});

test("switching projects cancels old board imports even when scene IDs are reused", () => {
  const ed = editor(), id = ed.api.project.scenes[0].id;
  const target = ed.capture(id, { x: 10, y: 20 });
  ed.destroy(); // useRecord destroys the old writing view when the library project changes.
  ed.replace(figureOneProject());
  const before = copy(ed.api.project);
  assert.equal(target.apply(add), false);
  assert.deepEqual(ed.api.project, before);
  assert.equal(ed.history.length, 0);
});

test("an import uses the latest version of its original scene after another valid edit", () => {
  const ed = editor(), id = ed.api.project.scenes[0].id;
  const target = ed.capture(id, { x: 10, y: 20 });
  const revised = copy(ed.api.project);
  revised.scenes[0].title = "Revised while loading";
  ed.replace(revised);
  assert.equal(target.apply(add), true);
  assert.equal(ed.api.project.scenes[0].title, "Revised while loading");
  assert.equal(ed.api.project.scenes[0].board.images.length, 1);
});

test("delayed imports capture the signed world position and initial reference dimensions", () => {
  const ed = editor(), id = ed.api.project.scenes[0].id;
  const spot = { x: -120, y: 180, space: { width: 900, height: 760 } };
  const target = ed.capture(id, spot);
  spot.space.width = 1400;
  assert.equal(target.apply(add), true);
  const scene = ed.api.project.scenes[0];
  assert.deepEqual(scene.board.space, { width: 900, height: 760 });
  assert.deepEqual([scene.board.images[0].x, scene.board.images[0].y], [-120, 180]);
  assert.equal(ed.history.length, 1);
  assert.equal(ed.history[0].scenes[0].board, undefined);
});

test("an import keeps its world location if another gesture establishes the scene space first", () => {
  const ed = editor(), id = ed.api.project.scenes[0].id;
  const target = ed.capture(id, { x: -50, y: 200, space: { width: 1000, height: 800 } });
  ed.api.project.scenes[0].board = { notes: [], images: [], pos: {}, space: { width: 500, height: 1000 } };
  assert.equal(target.apply(add), true);
  const item = ed.api.project.scenes[0].board.images[0];
  assert.deepEqual([item.x, item.y], [-100, 160]);
  assert.equal(item.x / 100 * 500, -500);
  assert.equal(item.y / 100 * 1000, 1600);
});
