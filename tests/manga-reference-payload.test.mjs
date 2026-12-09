import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy } from "../src/model.js";
import { aiRequestFor } from "../src/writing/manga-ai-plan.js";
import { captureArtworkJob, prepareArtworkRequest } from "../src/writing/art-job.js";
import { resolveSceneReferences } from "../src/writing/scene-references.js";
import { createImageService, IMAGE_MODELS } from "../src/ai/image-service.js";
import { makePNG } from "../scripts/png.mjs";

const png = n => `data:image/png;base64,${makePNG(2, 2, () => [n, 50, 90]).toString("base64")}`;
function fixture() {
  const project = figureOneProject(), scene = project.scenes[0];
  project.scenes = [scene]; project.assets = {};
  Object.assign(project.personas[0], { name: "Anna" });
  Object.assign(project.personas[1], { name: "Ann" });
  Object.assign(project.personas[2], { name: "Sora" });
  Object.assign(scene, { cast: ["pa", "pb"], notes: "", strokes: [], board: { notes: [], images: [], pos: {} } });
  delete scene.backgroundImage; delete scene.settingImage;
  const item = { sceneId: scene.id, key: "reference-test", kind: "two", main: "pa", cast: ["pa", "pb"], prompt: "A single manga scene.", size: "1536x1024" };
  return { project, scene, item };
}
function attach(project, scene, id, n, caption = "", persona = null) {
  project.assets[id] = { name: `${id}.png`, data: png(n) };
  const card = { id, asset: id, caption, x: 0, y: 0, ...(persona ? { link: { kind: "persona", id: persona } } : {}) };
  scene.board.images.push(card); return card;
}

test("numbered descriptions, shared identities and uploaded bytes keep the exact provider order", async () => {
  const { project, scene, item } = fixture();
  attach(project, scene, "anna", 30, "Anna is the taller person on the left.", "pa");
  attach(project, scene, "ann", 30, "Ann is the shorter person on the right.", "pb");
  attach(project, scene, "clock", 60, "The cracked clock has a missing hand.");
  project.assets.place = { name: "station.png", data: png(90) }; scene.settingImage = "place";
  const job = captureArtworkJob(project, [item], item, { model: IMAGE_MODELS[0].id, quality: "medium" });
  assert.deepEqual(job.request.references.map(ref => ref.role), ["background", "character", "sketch", "scene"]);
  assert.match(job.request.references[1].label, /Design of Anna \/ Design of Ann$/);
  assert.match(job.request.prompt, /Image 2 shows the design of Anna:/);
  assert.match(job.request.prompt, /Image 2 shows the design of Ann:/);
  assert.match(job.request.prompt, /Image 2 author's description: "Anna is the taller person on the left\."/);
  assert.match(job.request.prompt, /Image 2 author's description: "Ann is the shorter person on the right\."/);
  assert.match(job.request.prompt, /Image 4 author's description: "The cracked clock has a missing hand\."/);
  assert.doesNotMatch(job.request.prompt, /\[object Object\]/);
  const prepared = await prepareArtworkRequest(job, { rasterize: async () => png(120) });
  assert.deepEqual(prepared.body.references, [png(90), png(30), png(120), png(60)]);
  let sent;
  const service = createImageService({ clientFactory: () => ({ images: { edit: async body => {
    sent = body; return { data: [{ b64_json: png(150).split(",")[1] }] };
  } } }) });
  service.connect("sk-test-reference-fixture-only");
  await service.generate(prepared.body);
  assert.equal(sent.prompt, job.request.prompt);
  assert.deepEqual(await Promise.all(sent.image.map(async file => Buffer.from(await file.arrayBuffer()).toString("base64"))),
    prepared.body.references.map(data => data.split(",")[1]));
});

test("four assigned character drawings and their automatic guide reach the provider intact", async () => {
  const { project, scene, item } = fixture();
  const names = ["khayri", "Tejas", "Professor Masson", "Promptzilla"];
  project.personas = names.map((name, i) => ({ id: `p${i}`, name,
    ...(i === 3 ? { role: "Nonhuman speech-bubble monster" } : {}) }));
  scene.cast = item.cast = project.personas.map(person => person.id);
  item.main = scene.cast[0];
  const images = names.map((name, i) => {
    attach(project, scene, `drawing${i}`, 20 + i, `${name}'s original design.`, scene.cast[i]);
    return png(20 + i);
  });
  const later = { ...copy(scene), id: "later", board: { notes: [], images: [], pos: {} } };
  project.scenes.push(later);
  const next = { ...item, sceneId: later.id };
  const before = copy(project);
  const job = captureArtworkJob(project, [item, next], next, { model: IMAGE_MODELS[0].id, quality: "medium" });
  assert.deepEqual(job.request.references.map(ref => ref.role), ["character", "character", "character", "character", "sketch"]);
  assert.deepEqual(job.request.references.slice(0, 4).map(ref => ref.data), images);
  assert.deepEqual(job.request.omittedReferences, []);
  assert.deepEqual(job.request.referenceIssues, []);
  assert.equal(job.request.promptOverflow, null);
  for (const [i, name] of names.entries()) {
    assert.ok(job.request.prompt.includes(`Image ${i + 1} shows the design of ${name}`));
    assert.ok(job.request.prompt.includes(`Image ${i + 1} author's description: "${name}'s original design."`));
    assert.ok(job.request.references[4].data.includes(`>${name}</text>`), "the guide retains each named cast marker");
  }
  const prepared = await prepareArtworkRequest(job, { rasterize: async () => png(120) });
  assert.deepEqual(prepared.body.references, [...images, png(120)]);
  let sent;
  const service = createImageService({ clientFactory: () => ({ images: { edit: async body => {
    sent = body; return { data: [{ b64_json: png(150).split(",")[1] }] };
  } } }) });
  service.connect("sk-test-four-portraits-and-guide");
  await service.generate(prepared.body);
  assert.equal(sent.prompt, job.request.prompt);
  assert.deepEqual(await Promise.all(sent.image.map(async file => Buffer.from(await file.arrayBuffer()).toString("base64"))),
    [...images, png(120)].map(data => data.split(",")[1]));
  assert.deepEqual(project, before, "building references does not change the user's edited story or drawings");
});

test("the extra guide slot cannot hide a fifth authored board reference", async () => {
  const { project, scene, item } = fixture();
  for (let i = 0; i < 4; i++) attach(project, scene, `prop${i}`, 30 + i, `Object detail ${i}.`);
  let job = captureArtworkJob(project, [item], item);
  assert.equal(job.request.references.filter(ref => ref.role !== "sketch").length, 4);
  assert.equal(job.request.references.filter(ref => ref.role === "sketch").length, 1);
  assert.deepEqual(job.request.omittedReferences, []);
  await prepareArtworkRequest(job, { rasterize: async () => png(121) });
  attach(project, scene, "extra", 80, "The fifth object.");
  job = captureArtworkJob(project, [item], item);
  assert.equal(job.request.references.length, 5);
  assert.equal(job.request.omittedReferences.length, 1);
  assert.equal(job.request.omittedReferences[0].data, png(80));
  assert.equal(job.request.omittedReferences[0].required, true);
  await assert.rejects(prepareArtworkRequest(job), /four visual references/);
});

test("identical asset aliases are not ambiguous and keep all captions while using one image slot", () => {
  const { project, scene, item } = fixture();
  attach(project, scene, "first", 30, "A patched sleeve.", "pa");
  attach(project, scene, "alias", 30, "A silver clasp.", "pa");
  const request = aiRequestFor(project, [item], item);
  assert.equal(resolveSceneReferences(project, scene).characters.length, 1);
  assert.equal(request.references.length, 1);
  assert.deepEqual(request.referenceIssues, []);
  assert.match(request.prompt, /Image 1 author's description: "A patched sleeve\."/);
  assert.match(request.prompt, /Image 1 author's description: "A silver clasp\."/);
});

test("generic authored references and an assigned cover setting cannot silently overflow", async () => {
  const { project, scene, item } = fixture();
  for (let i = 0; i < 5; i++) attach(project, scene, `prop${i}`, 20 + i, `Object detail ${i}.`);
  let request = aiRequestFor(project, [item], item);
  assert.equal(request.references.length, 4);
  assert.equal(request.omittedReferences.length, 1);
  assert.equal(request.omittedReferences[0].required, true);
  await assert.rejects(prepareArtworkRequest({ request }), /four visual references/);
  scene.board.images = [];
  item.cast = ["pa", "pb", "pc", "pd"];
  project.personas.push({ id: "pd", name: "Jun" }); scene.cast = [...item.cast];
  for (let i = 0; i < 4; i++) attach(project, scene, `portrait${i}`, 40 + i, "", item.cast[i]);
  project.assets.setting = { name: "location.png", data: png(90) }; scene.settingImage = "setting";
  const cover = { ...item, sceneId: null, key: "cover", kind: "cover", referenceSceneIds: [scene.id] };
  request = aiRequestFor(project, [cover], cover);
  assert.equal(request.omittedReferences.find(ref => ref.role === "background")?.required, true);
  await assert.rejects(prepareArtworkRequest({ key: "cover", request }), /Opening setting.*four visual references/);
});

test("missing and ambiguous authored references stop before rasterization; inspection keeps the explanation", async () => {
  for (const kind of ["missing", "ambiguous", "named", "setting"]) {
    const { project, scene, item } = fixture();
    if (kind === "setting") scene.settingImage = "missing-location";
    else {
      attach(project, scene, "first", 30, kind === "named" ? "Anna and Ann" : "", kind === "named" ? null : "pa");
      if (kind === "missing") delete project.assets.first;
      if (kind === "ambiguous") attach(project, scene, "second", 60, "", "pa");
    }
    const job = captureArtworkJob(project, [item], item);
    assert.ok(job.request.referenceIssues.length, kind);
    let rasterized = false;
    await assert.rejects(prepareArtworkRequest(job, { rasterize: async () => { rasterized = true; return png(80); } }), /image references|reference/i);
    assert.equal(rasterized, false);
    const preview = await prepareArtworkRequest(job, { preview: true, rasterize: async () => png(80) });
    assert.deepEqual(preview.sent.referenceIssues, job.request.referenceIssues);
  }
});

test("inherited drawings carry their captions and conflicting inherited identities need a local choice", async () => {
  const { project, scene, item } = fixture();
  attach(project, scene, "portrait", 30, "A star-shaped clasp.", "pa");
  const later = { ...copy(scene), id: "later", board: { notes: [], images: [], pos: {} } }; project.scenes.push(later);
  const next = { ...item, sceneId: later.id };
  let request = aiRequestFor(project, [next], next);
  assert.equal(request.references[0].data, png(30));
  assert.match(request.prompt, /Image 1 author's description: "A star-shaped clasp\."/);
  const third = { ...copy(later), id: "third" }; project.scenes.push(third);
  attach(project, third, "other", 60, "A different drawing.", "pa");
  request = aiRequestFor(project, [next], next);
  assert.match(request.referenceIssues[0].reason, /Different scenes assign different drawings/);
  await assert.rejects(prepareArtworkRequest({ request }), /Different scenes/);
  attach(project, later, "choice", 30, "", "pa");
  request = aiRequestFor(project, [next], next);
  assert.deepEqual(request.referenceIssues, []);
  assert.equal(request.references[0].data, png(30));
});

test("private cards, Board-only image links and off-camera identities never enter a panel payload or its source", () => {
  const { project, scene, item } = fixture(); item.cast = ["pa"];
  attach(project, scene, "public", 30, "The visible portrait.", "pa");
  const before = captureArtworkJob(project, [item], item);
  for (const kind of ["mood", "quote", "link", "sfx"]) scene.board.notes.push({ id: kind, kind, text: `PRIVATE_${kind}` });
  attach(project, scene, "private", 60, "PRIVATE_IMAGE").referenceOnly = true;
  attach(project, scene, "pinned-private", 90, "PRIVATE_PIN").link = { kind: "note", id: "mood" };
  attach(project, scene, "off-camera", 120, "PRIVATE_OFFCAMERA", "pb");
  scene.board.images.push({ id: "missing-off-camera", asset: "gone", caption: "PRIVATE_MISSING", link: { kind: "persona", id: "pb" } });
  const after = captureArtworkJob(project, [item], item);
  assert.deepEqual(after.request.referenceIssues, []);
  assert.equal(after.source, before.source);
  assert.doesNotMatch(after.request.prompt, /PRIVATE_/);
  assert.ok(after.request.references.every(ref => ![png(60), png(90), png(120)].includes(ref.data)));
  assert.equal(scene.board.notes[0].text, "PRIVATE_mood", "privacy does not erase source material");
});

test("an explicit setting excludes superseded setting pictures and a cover receives its relevant prop reference", () => {
  const { project, scene, item } = fixture();
  attach(project, scene, "old", 20, "Old setting background.");
  const selected = attach(project, scene, "chosen", 40, "A narrow train station."); scene.backgroundImage = selected.id;
  attach(project, scene, "key", 60, "A brass key with two notches.");
  for (const target of [item, { ...item, sceneId: null, key: "cover", kind: "cover", referenceSceneIds: [scene.id] }]) {
    const request = aiRequestFor(project, [target], target);
    assert.ok(!request.references.some(ref => ref.data === png(20)));
    assert.ok(request.references.some(ref => ref.data === png(40)));
    assert.ok(request.references.some(ref => ref.data === png(60)));
    assert.match(request.prompt, /author's description: "A brass key with two notches\."/);
    assert.doesNotMatch(request.prompt, /Old setting background|\[object Object\]/);
  }
});

test("cover validation explains global identity conflicts and catches a later scene's ambiguous character only", async () => {
  const { project, scene, item } = fixture();
  attach(project, scene, "first", 30, "", "pa");
  const later = { ...copy(scene), id: "later", board: { notes: [], images: [], pos: {} } }; project.scenes.push(later);
  attach(project, later, "second", 60, "", "pa");
  const cover = { ...item, sceneId: null, key: "cover", kind: "cover", referenceSceneIds: [scene.id, later.id] };
  let request = aiRequestFor(project, [cover], cover);
  assert.match(request.referenceIssues[0].reason, /one consistent identity drawing.*across the scenes.*cover/);
  later.board.images = [];
  attach(project, later, "uncertain", 90, "Anna and Ann");
  later.board.images.push({ id: "later-prop", asset: "absent", caption: "A later prop." });
  request = aiRequestFor(project, [cover], cover);
  assert.equal(request.referenceIssues.length, 1, "a later prop is not part of the cover's opening composition");
  assert.match(request.referenceIssues[0].reason, /Names more than one character/);
  await assert.rejects(prepareArtworkRequest({ key: "cover", request }), /Names more than one character/);
});
