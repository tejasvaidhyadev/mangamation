import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { captureArtworkJob, assertArtworkRequestReady, prepareArtworkRequest } from "../src/writing/art-job.js";
import { consolidatedCharacterReferences } from "../src/writing/manga-reference-consolidation.js";
import { makePNG } from "../scripts/png.mjs";

const png = n => `data:image/png;base64,${makePNG(2, 2, () => [n, 50, 90]).toString("base64")}`;
function fixture({ shared = true } = {}) {
  const project = figureOneProject(), scene = project.scenes[0];
  project.scenes = [scene]; project.assets = {};
  project.personas = ["Mia", "Kai", "Masson", "Promptzilla"].map((name, index) => ({ id: ["pa", "pb", "pc", "pd"][index], name }));
  Object.assign(scene, { cast: ["pa", "pb", "pc", "pd"], notes: "", strokes: [],
    board: { notes: [], images: [], pos: {} }, mangaArt: {} });
  delete scene.backgroundImage; delete scene.settingImage;
  const plan = [];
  const panel = (key, kind, cast, n, properties = {}) => {
    const item = { sceneId: scene.id, key, kind, cast, main: cast[0], prompt: "A single manga scene.", size: "1536x1024", ...properties };
    project.assets[key] = { name: `${key}.png`, data: png(n) }; scene.mangaArt[key] = key;
    plan.push(item); return item;
  };
  if (shared) panel("shared", "two", ["pa", "pc"], 50);
  panel("mia-close", "close", ["pa"], 10);
  panel("kai-close", "close", ["pb"], 20);
  panel("masson-close", "close", ["pc"], 30);
  project.assets.monster = { name: "Promptzilla.png", data: png(40) };
  scene.board.images.push({ id: "monster", asset: "monster", caption: "Promptzilla's original shape.", link: { kind: "persona", id: "pd" } });
  const item = { sceneId: scene.id, key: "target", kind: "two", cast: [...scene.cast], main: "pa", prompt: "A single manga scene.", size: "1536x1024" };
  plan.push(item);
  return { project, scene, plan, item, panel };
}

test("overflow reuses one earlier group portrait without losing identities, setting, uploaded bytes or the guide", async () => {
  const { project, scene, plan, item } = fixture();
  project.assets.place = { name: "station.png", data: png(90) }; scene.settingImage = "place";
  const before = structuredClone(project);
  const job = captureArtworkJob(project, plan, item);
  assertArtworkRequestReady(job);
  assert.equal(job.request.references.length, 5);
  assert.deepEqual(job.request.omittedReferences, []);
  assert.equal(job.request.references[1].data, png(50));
  assert.equal(job.request.references[1].label, "Design of Mia / Design of Masson");
  assert.match(job.request.prompt, /Image 2 shows the design of Mia:/);
  assert.match(job.request.prompt, /Image 2 shows the design of Masson:/);
  assert.match(job.request.prompt, /Image 4 author's description: "Promptzilla's original shape\."/);
  assert.equal(job.request.references.at(-1).role, "sketch");
  const prepared = await prepareArtworkRequest(job, { rasterize: async () => png(80) });
  assert.deepEqual(prepared.body.references, [png(90), png(50), png(20), png(40), png(80)]);
  assert.deepEqual(project, before, "reference planning does not change writing, cast, staging or saved artwork");
  assert.deepEqual(captureArtworkJob(project, plan, item), job, "selection is deterministic");
});

test("preferred independent close-ups stay unchanged when they fit", () => {
  const { project, plan, item } = fixture();
  const job = captureArtworkJob(project, plan, item);
  assertArtworkRequestReady(job);
  assert.deepEqual(job.request.references.slice(0, 4).map(reference => reference.data), [png(10), png(20), png(30), png(40)]);
  assert.equal(job.request.references.at(-1).role, "sketch");
});

test("uploaded and inherited drawings are never replaced to make room", () => {
  const { project, scene, plan, item } = fixture();
  for (const [id, value] of [["pa", 10], ["pb", 20], ["pc", 30]]) {
    project.assets[`upload-${id}`] = { name: `${id}.png`, data: png(value) };
    scene.board.images.push({ id: `drawing-${id}`, asset: `upload-${id}`, link: { kind: "persona", id } });
  }
  project.assets.place = { name: "station.png", data: png(90) }; scene.settingImage = "place";
  const job = captureArtworkJob(project, plan, item);
  assert.ok(job.request.omittedReferences.length);
  assert.throws(() => assertArtworkRequestReady(job), /four visual references/);
  assert.ok(!job.request.references.some(reference => reference.data === png(50)));
  const other = { ...structuredClone(scene), id: "other", board: { notes: [], images: [], pos: {} } };
  project.scenes.push(other);
  const later = { ...item, sceneId: other.id };
  assert.throws(() => assertArtworkRequestReady(captureArtworkJob(project, [...plan, later], later)), /four visual references/);
});

test("future, hand, back and shadow images cannot consolidate unrelated earlier face views", () => {
  for (const invalid of ["future", "hands", "back", "shadow"]) {
    const { project, plan, item, panel } = fixture({ shared: false });
    const other = panel(`invalid-${invalid}`, invalid === "hands" ? "hands" : "two", ["pa", "pc"], 70,
      { faceIds: ["pa", "pc"], ...(invalid === "back" ? { explicitBack: true } : {}), ...(invalid === "shadow" ? { shadow: true } : {}) });
    if (invalid !== "future") { plan.pop(); plan.splice(plan.indexOf(item), 0, other); }
    const designs = consolidatedCharacterReferences(project, plan, item, { limit: 3 });
    assert.deepEqual([...designs.values()], [png(10), png(20), png(30), png(40)], invalid);
    assert.equal(new Set(designs.values()).size, 4, `${invalid}: unfit portraits stay explicit rather than using a false face match`);
  }
});

test("an opening setting can share the cover budget with consolidated generated identities", () => {
  const { project, scene, plan, item } = fixture();
  project.assets.place = { name: "station.png", data: png(90) }; scene.settingImage = "place";
  const cover = { ...item, key: "cover", sceneId: null, kind: "cover", referenceSceneIds: [scene.id] };
  const job = captureArtworkJob(project, [...plan, cover], cover);
  assertArtworkRequestReady(job);
  assert.equal(job.request.references.length, 4);
  assert.equal(job.request.references.at(-1).data, png(90));
  assert.equal(job.request.references.find(reference => reference.data === png(50)).label, "Design of Mia / Design of Masson");
});
