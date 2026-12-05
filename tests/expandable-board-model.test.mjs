import test from "node:test";
import assert from "node:assert/strict";
import { copy, figureOneProject, validateProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { addArtwork, removeUnusedArtwork } from "../src/media.js";
import { addBoardNote, addBoardImage, addDropped, ensureWriting } from "../src/writing/writing-model.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { changedSyncDirection, syncEditState } from "../src/writing/sync-direction.js";
import { artPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { renderStagingGuide } from "../src/writing/scene-references.js";
import { strokeBounds, selectSketchStrokes } from "../src/writing/sketch-labels.js";

const image = (name = "reference.png", pixels = "AAAA") => ({ name, data: `data:image/png;base64,${pixels}` });
const source = "art-v2-1234567890abcdef:abcdef1234567890";
function withBoard() {
  const p = figureOneProject(), s = p.scenes[0];
  p.assets = { "asset-board": image() };
  s.board = { notes: [{ id: "note-map", text: "Carries a map.", kind: "prop", x: 12, y: 40, color: "yellow", link: { kind: "persona", id: "pa" } }],
    images: [{ id: "img-map", asset: "asset-board", caption: "Map reference", x: 24, y: 50, referenceOnly: true,
      link: { kind: "note", id: "note-map" } }], pos: { action: [30, 55] } };
  return p;
}

test("legacy board positions and sizes are not migrated or moved merely by opening a project", () => {
  const p = withBoard(), previous = copy(p.scenes[0].board);
  const reopened = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(reopened.scenes[0].board, previous);
  assert.equal(reopened.scenes[0].board.space, undefined);
  assert.equal(reopened.scenes[0].board.stage, undefined);
  assert.equal(reopened.scenes[0].board.notes[0].width, undefined);
});

test("expanded signed coordinates, resized materials and stage rectangle round-trip with pins and sketch labels intact", () => {
  const p = withBoard(), s = p.scenes[0];
  s.board.space = { width: 960, height: 760 };
  s.board.stage = { x: -1800, y: 2400, width: 1400, height: 900 };
  Object.assign(s.board.notes[0], { x: -140, y: 230, width: 440, height: 650 });
  Object.assign(s.board.images[0], { x: 360, y: -85, width: 720, height: 480 });
  s.strokes = [[[-120, 260], [-100, 285]], [[320, -80], [345, -60]]];
  s.sketchLabels = [{ id: "sketch-map", label: "Folded map", prompt: "Keep the fold visible.", strokes: [0] }];
  const reopened = validateProject(JSON.parse(JSON.stringify(p))), result = reopened.scenes[0];
  assert.deepEqual(result.board, s.board);
  assert.deepEqual(result.strokes, s.strokes);
  assert.deepEqual(result.sketchLabels, s.sketchLabels);
  assert.deepEqual(result.placements, s.placements, "the stage's internal character poses are not renormalized");
  removeUnusedArtwork(reopened);
  assert.equal(reopened.assets["asset-board"].data, p.assets["asset-board"].data);
});

test("malformed optional geometry is dropped individually without losing authored material or reference assignments", () => {
  const p = withBoard(), s = p.scenes[0];
  s.board.space = { width: 63, height: 760 };
  s.board.stage = { x: 0, y: 0, width: 199, height: 900 };
  Object.assign(s.board.notes[0], { width: 159, height: 4000 });
  Object.assign(s.board.images[0], { width: 4000, height: 139 });
  const next = validateProject(p).scenes[0];
  assert.equal(next.board.space, undefined);
  assert.equal(next.board.stage, undefined);
  assert.equal(next.board.notes[0].width, undefined);
  assert.equal(next.board.notes[0].height, 4000);
  assert.equal(next.board.images[0].width, 4000);
  assert.equal(next.board.images[0].height, undefined);
  assert.equal(next.board.notes[0].text, "Carries a map.");
  assert.deepEqual(next.board.notes[0].link, { kind: "persona", id: "pa" });
  assert.deepEqual(next.board.images[0].link, { kind: "note", id: "note-map" });
});

test("board insertion helpers preserve signed positions and retain finite coordinate bounds", () => {
  const p = withBoard(), s = p.scenes[0];
  const note = addBoardNote(s, { x: -250, y: 440, text: "Beyond the first screen." });
  const picture = addBoardImage(s, "asset-board", { x: 550, y: -140 });
  assert.deepEqual([note.x, note.y], [-250, 440]);
  assert.deepEqual([picture.x, picture.y], [550, -140]);
  const clipped = addBoardNote(s, { x: -100001, y: 100001 });
  assert.deepEqual([clipped.x, clipped.y], [-100000, 100000]);
  const result = addDropped(p, s, { texts: ["Dropped outside the original board."] }, { x: -40, y: 160 });
  assert.equal(result.added, 1);
  assert.deepEqual([s.board.notes.at(-1).x, s.board.notes.at(-1).y], [-40, 160]);
  assert.ok(validateProject(p).scenes[0].board);
});

test("material movement, resizing and stage container geometry do not change prose or paid artwork provenance", () => {
  const p = withBoard(), s = p.scenes[0];
  s.strokes = [[[12, 20], [32, 40]]];
  initializeSync(p); ensureWriting(p);
  const before = syncEditState(p), guide = renderStagingGuide(p, s);
  const items = artPlan(p), target = items.find(item => item.sceneId === s.id);
  const job = captureArtworkJob(p, items, target);
  s.board.space = { width: 960, height: 760 };
  s.board.stage = { x: -700, y: 1800, width: 1600, height: 1000 };
  Object.assign(s.board.notes[0], { x: -120, y: 200, width: 600, height: 480 });
  Object.assign(s.board.images[0], { x: 300, y: -100, width: 840, height: 620 });
  assert.equal(changedSyncDirection(before, syncEditState(p)), null);
  assert.equal(syncPending(p).count, 0);
  assert.equal(renderStagingGuide(p, s), guide);
  const afterItems = artPlan(p);
  assert.equal(captureArtworkJob(p, afterItems, afterItems.find(item => item.sceneId === s.id && item.key === target.key)).source, job.source);
});

test("signed off-origin sketches retain true bounds, selections and a complete normalized generation guide", () => {
  const p = withBoard(), s = p.scenes[0];
  s.strokes = [[[-240, -160], [-180, -110]], [[240, 180], [300, 230]]];
  assert.deepEqual(strokeBounds(s, [0]), { left: -240, top: -160, right: -180, bottom: -110 });
  assert.deepEqual(strokeBounds(s, [1]), { left: 240, top: 180, right: 300, bottom: 230 });
  assert.deepEqual(selectSketchStrokes(s, { left: -230, top: -150, right: -210, bottom: -120 }), [0]);
  s.sketchLabels = [{ id: "sketch-left", label: "Arch", strokes: [0] }, { id: "sketch-right", label: "Tree", strokes: [1] }];
  const guide = renderStagingGuide(p, s);
  assert.doesNotMatch(guide, /NaN|Infinity/);
  const lines = [...guide.matchAll(/<polyline points="([^"]+)"/g)].map(match => match[1]);
  assert.equal(lines.length, 2);
  for (const line of lines) for (const point of line.split(" ")) {
    const [x, y] = point.split(",").map(Number);
    assert.ok(x >= 558 && x <= 978 && y >= 100 && y <= 490, `${point} fits the sketch reference area`);
  }
  assert.ok(validateProject(p).scenes[0].sketchLabels.length === 2);
});

test("generated cover linkage and provenance round-trip and keep the cover asset during cleanup", () => {
  const p = withBoard();
  p.assets["asset-cover"] = image("cover.png", "AQID");
  p.assets["asset-orphan"] = image("unused.png", "BAUG");
  p.mangaCover = "asset-cover";
  p.mangaCoverSource = source;
  const reopened = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(reopened.mangaCover, "asset-cover");
  assert.equal(reopened.mangaCoverSource, source);
  removeUnusedArtwork(reopened);
  assert.deepEqual(Object.keys(reopened.assets).sort(), ["asset-board", "asset-cover"]);
  assert.equal(addArtwork(reopened, image("same-cover.png", "AQID")), "asset-cover", "deduplicating cover pixels still reuses the existing asset");
});

test("invalid optional cover metadata is dropped independently and null preserves an explicit cover choice", () => {
  const p = withBoard();
  p.assets["asset-cover"] = image("cover.png", "AQID");
  for (const version of ["art-v1", "art-v2"]) {
    const next = validateProject({ ...copy(p), mangaCover: "asset-cover", mangaCoverSource: source.replace("art-v2", version) });
    assert.equal(next.mangaCoverSource.startsWith(version), true);
  }
  const invalidSource = validateProject({ ...copy(p), mangaCover: "asset-cover", mangaCoverSource: "not-a-signature" });
  assert.equal(invalidSource.mangaCover, "asset-cover");
  assert.equal(invalidSource.mangaCoverSource, undefined);
  assert.ok(invalidSource.assets["asset-cover"]);
  for (const mangaCover of ["asset-missing", { asset: "asset-cover" }, false]) {
    const next = validateProject({ ...copy(p), mangaCover, mangaCoverSource: source });
    assert.equal(next.mangaCover, undefined);
    assert.equal(next.mangaCoverSource, undefined);
    assert.ok(next.assets["asset-cover"], "normalizing metadata does not delete saved image bytes");
    assert.deepEqual(next.scenes[0].board, p.scenes[0].board);
  }
  const noCover = validateProject({ ...copy(p), mangaCover: null, mangaCoverSource: source });
  assert.equal(noCover.mangaCover, null);
  assert.equal(noCover.mangaCoverSource, undefined);
});
