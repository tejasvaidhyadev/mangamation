import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject, MAX_MANGA_ART_PER_SCENE } from "../src/model.js";
import { chapterBeats, artPlan, layoutDisplayPages } from "../src/writing/manga-render.js";
import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
import { fitMangaPages } from "../src/writing/manga-fit.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { setMangaThoughtPosition } from "../src/writing/manga-thought-position.js";
import { captureArtworkJob, artworkIsCurrent, imageHash } from "../src/writing/art-job.js";
import { syncPending } from "../src/writing/writing-sync.js";
import { makePNG } from "../scripts/png.mjs";

const position = { x: .45, y: .45, anchor: { x: .5, y: .45 } };
function fixture() {
  const p = figureOneProject(), scene = p.scenes[0]; p.scenes = [scene];
  Object.assign(scene, { duration: 3, draft: 'The key belongs to B.\n\nA says, “Keep it safe.” B says, “I will.”\n\nB thinks, “Someone is waiting.”\n\nA thinks, “I remember the bridge.”', dialogue: "", notes: "" });
  p.assets["asset-fit-picture"] = { name: "Saved panel.png", data: "data:image/png;base64," + makePNG(3, 3, () => [40, 80, 110]).toString("base64") };
  for (const beat of chapterBeats(p)) (scene.mangaArt ??= {})[beat.key] = "asset-fit-picture";
  return { p, scene };
}
function targets(p) {
  return chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas }).flatMap((entry, index) =>
    ["dialogue", "thought"].includes(entry.kind) ? [{ scene: beat.sceneId, panel: beat.key, index,
      kind: entry.kind, key: `${entry.kind === "thought" ? "t" : "s"}${index}`,
      speaker: entry.thinkerId || entry.line?.speakerId }] : []));
}
function move(p, target, value = position) {
  return target.kind === "thought" ? setMangaThoughtPosition(p, { ...target, thoughtIndex: target.index }, value)
    : setMangaSpeechPosition(p, { ...target, speechIndex: target.index }, value);
}
const frameCoordinates = p => layoutDisplayPages(chapterBeats(p).map(beat => ({ ...beat, artwork: p.assets["asset-fit-picture"].data })),
  { rtl: false, personas: p.personas }).map(page => page.cells.map(cell => [cell.beat.key, cell.pts]));

test("Fit pages snapshots only current moved text bubbles, excluding captions, stale positions and image thoughts", () => {
  const { p, scene } = fixture(), all = targets(p);
  assert.ok(all.some(t => t.kind === "dialogue") && all.filter(t => t.kind === "thought").length >= 2);
  for (const target of all) assert.ok(move(p, target));
  const visual = all.findLast(t => t.kind === "thought");
  scene.mangaThoughtImages = { [visual.panel]: { [visual.speaker]: "asset-fit-picture" } };
  scene.mangaSpeechPositions.stale = { s0: { x: .5, y: .5 } };
  const caption = chapterBeats(p).flatMap(beat => mangaLetteringEntries(beat, { personas: p.personas })
    .flatMap((entry, i) => entry.kind === "caption" ? [{ panel: beat.key, key: `s${i}` }] : []))[0];
  assert.ok(caption);
  (scene.mangaSpeechPositions[caption.panel] ??= {})[caption.key] = { x: .5, y: .5 };
  const expected = {};
  for (const target of all.filter(t => t !== visual)) (expected[target.panel] ??= []).push(target.key);
  assert.equal(fitMangaPages(p), true);
  assert.deepEqual(scene.mangaFitOverlays, expected);
  const fitted = copy(p);
  assert.equal(fitMangaPages(p), false, "repeating an unchanged fit is a no-op");
  assert.deepEqual(p, fitted);
});

test("dragging keeps the fit snapshot fixed, while refitting replaces it and removes obsolete entries", () => {
  const { p, scene } = fixture(), all = targets(p), first = all[0], later = all[1];
  assert.ok(move(p, first)); assert.ok(fitMangaPages(p));
  const initial = copy(scene.mangaFitOverlays), frames = frameCoordinates(p);
  assert.ok(move(p, first, { x: .2, y: .3, anchor: { x: .4, y: .3 } }));
  assert.ok(move(p, later));
  assert.deepEqual(scene.mangaFitOverlays, initial);
  assert.deepEqual(frameCoordinates(p), frames, "positions alone cannot repack pages");
  assert.ok(fitMangaPages(p));
  assert.ok(scene.mangaFitOverlays[later.panel].includes(later.key));
  // Simulate old imported snapshot data; the next explicit fit discards it.
  scene.mangaFitOverlays.obsolete = ["s0"];
  assert.ok(fitMangaPages(p)); assert.equal(scene.mangaFitOverlays.obsolete, undefined);
  for (const target of [first, later]) assert.ok(move(p, target, null));
  fitMangaPages(p);
  assert.equal(scene.mangaFitOverlays, undefined);
});

test("Fit pages saves legacy anchors and layout in one undoable change while preserving story and saved-art freshness", () => {
  const { p, scene } = fixture(), target = targets(p)[0];
  assert.ok(move(p, target, { x: .45, y: .45 }));
  const plan = artPlan(p, { rtl: false });
  for (const item of plan) (scene.mangaArtSources ??= {})[item.key] =
    captureArtworkJob(p, plan, item).source + ":" + imageHash(p, p.assets[scene.mangaArt[item.key]].data);
  const before = copy(p), pending = syncPending(p);
  const history = [], api = { commit(fn) { history.push(copy(p)); return fn(); } };
  assert.equal(api.commit(() => fitMangaPages(p)), true);
  const positions = target.kind === "thought" ? scene.mangaThoughtPositions : scene.mangaSpeechPositions;
  assert.ok(Number.isFinite(positions[target.panel][target.key].anchor?.x), "legacy coordinates are anchored before page fit changes");
  const after = artPlan(p, { rtl: false });
  const authoredPlan = items => items.map(({ frame, size, ...item }) => item);
  assert.deepEqual(authoredPlan(after), authoredPlan(plan), "page geometry can change while content, identities and prompts remain intact");
  assert.ok(after.every(item => item.frame && ["1024x1024", "1536x1024", "1024x1536"].includes(item.size)),
    "the shared plan supplies bounded frame geometry and supported raster orientations");
  assert.deepEqual(scene.mangaArtSources, before.scenes[0].mangaArtSources, "Fit never rewrites saved-image provenance");
  assert.ok(after.every(item => artworkIsCurrent(p, after, item)), "orientation changes alone do not mark intact saved art outdated");
  assert.deepEqual(syncPending(p), pending);
  assert.equal(scene.draft, before.scenes[0].draft); assert.deepEqual(p.assets, before.assets);
  assert.deepEqual(validateProject(copy(p)).scenes[0].mangaFitOverlays, scene.mangaFitOverlays);
  assert.deepEqual(history, [before], "one commit includes both anchors and overlay snapshot");
});

test("refitting retains saved placements for deleted panels that may later be restored", () => {
  const { p, scene } = fixture(), all = targets(p), hidden = all[0];
  const visible = all.find(target => target.panel !== hidden.panel); assert.ok(visible);
  assert.ok(move(p, hidden)); assert.ok(fitMangaPages(p));
  const field = hidden.kind === "thought" ? "mangaThoughtPositions" : "mangaSpeechPositions";
  const saved = copy(scene[field][hidden.panel]);
  scene.deletedPanelKeys = [hidden.panel];
  assert.ok(move(p, visible)); assert.ok(fitMangaPages(p));
  assert.deepEqual(scene[field][hidden.panel], saved, "capturing visible anchors cannot erase hidden panel positions");
  assert.equal(scene.mangaFitOverlays[hidden.panel], undefined, "only current visible panels enter the new fit snapshot");
  scene.deletedPanelKeys = [];
  assert.ok(chapterBeats(p).some(beat => beat.key === hidden.panel));
  assert.deepEqual(scene[field][hidden.panel], saved);
});

test("fit snapshot import sanitizes keys and entries, deduplicates IDs and enforces bounded sizes", () => {
  const { p, scene } = fixture();
  scene.mangaFitOverlays = JSON.parse('{"valid":["s0","t1","s255","t255","s0","s01","t256",3,null,"__proto__"],"__proto__":["s0"],"constructor":["s0"],"prototype":["t0"],"bad key":["s0"],"empty":[],"broken":{},"string":"s0"}');
  let restored = validateProject(copy(p)).scenes[0];
  assert.deepEqual(restored.mangaFitOverlays, { valid: ["s0", "t1", "s255", "t255"] });
  assert.equal(Object.getPrototypeOf(restored.mangaFitOverlays), Object.prototype);
  assert.equal({}.polluted, undefined);
  scene.mangaFitOverlays = Object.fromEntries(Array.from({ length: MAX_MANGA_ART_PER_SCENE }, (_, i) => [`k${i}`, ["s0"]]));
  assert.equal(Object.keys(validateProject(copy(p)).scenes[0].mangaFitOverlays).length, MAX_MANGA_ART_PER_SCENE);
  scene.mangaFitOverlays.extra = ["s0"];
  assert.equal(validateProject(copy(p)).scenes[0].mangaFitOverlays, undefined);
  scene.mangaFitOverlays = { valid: Array.from({ length: 60 }, (_, i) => `s${i}`) };
  assert.equal(validateProject(copy(p)).scenes[0].mangaFitOverlays.valid.length, 60);
  scene.mangaFitOverlays.valid.push("t0");
  assert.equal(validateProject(copy(p)).scenes[0].mangaFitOverlays, undefined);
  for (const malformed of [null, [], "bad", 1]) {
    scene.mangaFitOverlays = malformed;
    assert.equal(validateProject(copy(p)).scenes[0].mangaFitOverlays, undefined);
  }
});
