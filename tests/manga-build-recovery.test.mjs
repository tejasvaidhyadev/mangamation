import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject } from "../src/model.js";
import { artPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob, saveArtworkJob, artworkIsCurrent, artworkTarget } from "../src/writing/art-job.js";
import { previewMangaBuildRequests, preflightMangaBuild } from "../src/writing/manga-build-plan.js";
import { makePNG } from "../scripts/png.mjs";

const image = n => ({ name: `image-${n}.png`, data: "data:image/png;base64," + makePNG(2, 2, () => [n, 70, 90]).toString("base64") });
function referenceStory() {
  const p = figureOneProject(), scene = p.scenes[0];
  p.personas.push({ id: "pd", name: "D" });
  p.nets.forEach(net => net.personaIds.push("pd"));
  p.scenes = [scene]; scene.cast = ["pa", "pb", "pc", "pd"];
  scene.duration = 2; scene.draft = "A, B, C and D wait by the gate."; scene.dialogue = ""; scene.notes = "";
  p.assets = { "asset-b": image(20), "asset-c": image(40), "asset-d": image(50), "asset-place": image(60) };
  scene.settingImage = "asset-place";
  scene.board = { notes: [], pos: {}, images: ["pb", "pc", "pd"].map((id, i) => ({
    id: `portrait-${id}`, asset: ["asset-b", "asset-c", "asset-d"][i], caption: "", x: 0, y: 0, link: { kind: "persona", id },
  })) };
  const raw = artPlan(p, { rtl: false });
  // A close-up followed by a scene containing four people exercises reference
  // budgeting independently of the renderer's automatic shot selection.
  const plan = [
    { ...raw[0], key: "firstface", kind: "close", cast: ["pa"], faceIds: ["pa"], main: "pa", shadow: false, prompt: "A close-up portrait of A." },
    { ...raw[1], key: "fourfaces", kind: "two", cast: ["pa", "pb", "pc", "pd"], faceIds: ["pa", "pb", "pc", "pd"], main: "pa", shadow: false, prompt: "A, B, C and D face one another." },
  ];
  return { p, scene, plan };
}

test("preflight sees future character references and blocks the whole run before a paid request", async () => {
  const { p, plan } = referenceStory(), before = copy(p);
  assert.ok(plan.every(item => !captureArtworkJob(p, plan, item).request.omittedReferences.some(ref => ref.required)), "current requests alone falsely appear to fit");
  const projected = previewMangaBuildRequests(p, plan);
  assert.ok(projected[1].job.request.omittedReferences.some(ref => ref.required && /D/.test(ref.label)));
  let paidRequests = 0;
  const build = async () => {
    for (const target of preflightMangaBuild(p, plan)) { assert.ok(target); paidRequests++; }
  };
  await assert.rejects(build(), /four visual references.*No images were requested/);
  assert.equal(paidRequests, 0);
  assert.deepEqual(p, before, "projection does not change the story or saved artwork");
  delete p.scenes[0].settingImage;
  assert.deepEqual(preflightMangaBuild(p, plan), plan.map(artworkTarget), "correcting the budget allows an explicit retry");
});

test("preflight also detects a future identity instruction exceeding the full prompt budget", () => {
  const { p, scene, plan } = referenceStory();
  scene.board.images = []; delete scene.settingImage;
  plan[1].cast = ["pa"]; plan[1].faceIds = ["pa"];
  const currentLength = captureArtworkJob(p, plan, plan[1]).request.prompt.length;
  plan[1].prompt += "x".repeat(7990 - currentLength);
  assert.equal(captureArtworkJob(p, plan, plan[1]).request.promptOverflow, null);
  const next = previewMangaBuildRequests(p, plan)[1].job;
  assert.ok(next.request.promptOverflow.characters > 8000);
  assert.throws(() => preflightMangaBuild(p, plan), /8,000-character.*No images were requested/);
});

test("per-panel guides omit off-camera people while preserving the authored scene sketch", () => {
  const { p, scene, plan } = referenceStory();
  const one = captureArtworkJob(p, plan, plan[0]);
  const guide = one.request.references.find(ref => ref.role === "sketch").data;
  assert.match(guide, />A<\/text>/);
  assert.doesNotMatch(guide, />[BCD]<\/text>/);
  const environment = { ...plan[0], kind: "setting", main: null, cast: [], faceIds: [] };
  assert.ok(!captureArtworkJob(p, plan, environment).request.references.some(ref => ref.role === "sketch"));
  scene.strokes = [[[10, 15], [35, 40]]];
  const sketched = captureArtworkJob(p, plan, environment).request.references.find(ref => ref.role === "sketch").data;
  assert.match(sketched, /Author’s action sketch/);
  assert.match(sketched, /polyline/);
  assert.doesNotMatch(sketched, />[ABCD]<\/text>/);
  assert.deepEqual(scene.cast, ["pa", "pb", "pc", "pd"]);
});

test("saving the 401st artwork version keeps every current panel through reload and Undo", () => {
  const p = figureOneProject(), scene = p.scenes[0]; p.scenes = [scene]; scene.duration = 3;
  p.assets = { "asset-older": image(80) };
  const plan = artPlan(p, { rtl: false }), target = plan.at(-1);
  scene.mangaArt = Object.fromEntries(Array.from({ length: 398 }, (_, i) => [`old${i}`, "asset-older"]));
  for (const item of plan.slice(0, -1)) scene.mangaArt[item.key] = "asset-older";
  scene.mangaArtSources = Object.fromEntries(Object.keys(scene.mangaArt).map(key => [key, "art-v2-0123456789abcdef:0123456789abcdef"]));
  assert.equal(Object.keys(scene.mangaArt).length, 400);
  const history = [], api = { project: p, projectId: "test", commit(fn) { history.push(copy(this.project)); fn(); return true; } };
  const job = captureArtworkJob(p, plan, target), result = image(100);
  saveArtworkJob(api, "test", job, result);
  assert.equal(Object.keys(scene.mangaArt).length, 400);
  assert.equal(Object.keys(scene.mangaArtSources).length, 400);
  assert.ok(plan.every(item => scene.mangaArt[item.key]), "current keys always take priority over old versions");
  assert.equal(scene.mangaArt.old0, undefined);
  const reopened = validateProject(p);
  assert.ok(artPlan(reopened, { rtl: false }).every(item => item.hasArt));
  const reopenedTarget = artPlan(reopened, { rtl: false }).find(item => item.key === target.key);
  assert.ok(artworkIsCurrent(reopened, artPlan(reopened, { rtl: false }), reopenedTarget));
  assert.equal(history.length, 1);
  assert.equal(history[0].scenes[0].mangaArt[target.key], undefined);
  assert.equal(history[0].scenes[0].mangaArt.old0, "asset-older", "Undo retains the full original mapping");
});
