import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { artPlan } from "../src/writing/manga-render.js";
import { captureArtworkJob, prepareArtworkRequest, assertArtworkRequestReady, imageHash } from "../src/writing/art-job.js";
import { expandMangaBuildTargets } from "../src/writing/manga-build-plan.js";
import { makePNG } from "../scripts/png.mjs";

const image = n => `data:image/png;base64,${makePNG(2, 2, () => [n, 50, 90]).toString("base64")}`;
function story(text = "Pocket-sized Promptzilla pops out of Tejas’s hood to offer a summary.") {
  const p = figureOneProject(), scene = p.scenes[0];
  p.scenes = [scene]; p.assets = {};
  Object.assign(p.personas[0], { name: "Promptzilla", role: "Nonhuman speech-bubble monster", description: "A nonhuman creature made of white bubbles." });
  Object.assign(p.personas[1], { name: "Tejas", description: "Wavy dark hair, rectangular glasses, moustache and short beard." });
  Object.assign(scene, { cast: ["pa", "pb"], duration: 1, draft: text, dialogue: "", notes: "Close-up on Promptzilla.", board: { notes: [], images: [], pos: {} }, strokes: [] });
  delete scene.settingImage;
  for (const [id, n] of [["pa", 20], ["pb", 40]]) {
    p.assets[id] = { name: id + ".png", data: image(n) };
    scene.board.images.push({ id, asset: id, caption: "", x: 0, y: 0, link: { kind: "persona", id } });
  }
  return { p, scene };
}

test("a close-up of a creature in a named character's hood sends that owner's identity without widening the shot", async () => {
  const { p } = story(), before = structuredClone(p), plan = artPlan(p, { rtl: false });
  const item = plan.find(item => item.supportingCast?.includes("pb"));
  assert.ok(item);
  assert.deepEqual(item.cast, ["pa"]);
  assert.deepEqual(item.faceIds, ["pa"]);
  assert.match(item.prompt, /Close-up of Promptzilla's authored nonhuman form/);
  assert.doesNotMatch(item.prompt, /Keep the 1 visible/);
  assert.match(item.prompt, /without forcing another face into the composition/);
  assert.match(item.prompt, /Preserve the authored nonhuman body/);
  const job = captureArtworkJob(p, plan, item);
  assert.deepEqual(job.request.references.filter(r => r.role === "character").map(r => r.data), [image(20), image(40)]);
  assert.match(job.request.prompt, /Tejas: Wavy dark hair, rectangular glasses, moustache and short beard/);
  assert.match(job.request.prompt, /even partially.*specified close-up/s);
  const guide = job.request.references.find(r => r.role === "sketch").data;
  assert.doesNotMatch(guide, />Tejas</);
  const prepared = await prepareArtworkRequest(job, { rasterize: async () => image(60) });
  assert.deepEqual(prepared.body.references, [image(20), image(40), image(60)]);
  assert.deepEqual(p, before);
});

test("detached possessions and dialogue mentions do not add off-camera identities", () => {
  for (const text of ["Promptzilla hatches from Tejas’s laptop.", 'Promptzilla says, “I hid in Tejas’s hood yesterday.”']) {
    const { p } = story(text), plan = artPlan(p, { rtl: false });
    for (const item of plan.filter(item => item.kind === "close" && item.cast.length === 1)) {
      assert.equal(item.supportingCast, undefined);
      const a = captureArtworkJob(p, plan, item);
      const b = captureArtworkJob(p, plan, { ...item, supportingCast: [] });
      assert.equal(a.source, b.source, "unaffected requests retain their fingerprint");
    }
  }
});

test("supporting identity drawings obey the same reference failures and limits", () => {
  const { p, scene } = story(), plan = artPlan(p, { rtl: false }), item = plan.find(item => item.supportingCast?.length);
  delete p.assets.pb;
  assert.throws(() => assertArtworkRequestReady(captureArtworkJob(p, plan, item)), /Resolve these image references/);
  p.assets.pb = { name: "pb.png", data: image(40) };
  for (let n = 1; n <= 3; n++) {
    const id = `prop${n}`;
    p.assets[id] = { name: id + ".png", data: image(70 + n) };
    scene.board.images.push({ id, asset: id, caption: `Prop ${n}`, x: 0, y: 0 });
  }
  const over = captureArtworkJob(p, plan, item);
  assert.ok(over.request.omittedReferences.some(r => r.required));
  assert.throws(() => assertArtworkRequestReady(over), /four visual references/);
});

test("rebuilding a generated supporting identity also queues its dependent close-up", () => {
  const { p, scene } = story();
  scene.board.images = scene.board.images.filter(image => image.link.id !== "pb");
  const hood = artPlan(p, { rtl: false }).find(item => item.supportingCast?.length);
  const portrait = { ...hood, key: "earlier-portrait", cast: ["pb"], faceIds: ["pb"], main: "pb", supportingCast: [], prompt: "Tejas's portrait." };
  const plan = [portrait, hood];
  scene.mangaArt = { [portrait.key]: "portrait", [hood.key]: "hood" };
  p.assets.portrait = { data: image(80) }; p.assets.hood = { data: image(100) };
  scene.mangaArtSources = Object.fromEntries(plan.map(item => [item.key,
    captureArtworkJob(p, plan, item).source + ":" + imageHash(p, p.assets[scene.mangaArt[item.key]].data)]));
  assert.deepEqual(expandMangaBuildTargets(p, plan), []);
  delete scene.mangaArtSources[portrait.key];
  assert.deepEqual(expandMangaBuildTargets(p, plan).map(item => item.key), [portrait.key, hood.key]);
});
