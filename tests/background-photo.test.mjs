import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, copy, validateProject } from "../src/model.js";
import { artPlan, characterReferenceFor } from "../src/writing/manga-render.js";
import { aiRequestFor, serviceBody, backgroundPhoto, photosIn, drawSummary } from "../src/writing/manga-ai-plan.js";
import { createImageService, validateImageRequest, IMAGE_MODELS, MAX_REFERENCES } from "../src/ai/image-service.js";
import { makePNG } from "../scripts/png.mjs";

// a tiny generated PNG (8×6, two colours): the "photo"
const PHOTO_BYTES = makePNG(8, 6, (x, y) => (y < 3 ? [120, 160, 220] : [90, 80, 70]));
const PHOTO = "data:image/png;base64," + PHOTO_BYTES.toString("base64");
const DESIGN = "data:image/png;base64," + makePNG(4, 4, () => [200, 40, 40]).toString("base64");
const OPTS = { model: IMAGE_MODELS[0].id, quality: "medium" };

/** Figure 1 with the photo on the encounter scene's board; `use` chooses it as the background. */
function withPhoto({ use = true, pinToSetting = false } = {}) {
  const p = figureOneProject();
  p.assets = { "asset-photo": { name: "gate.png", data: PHOTO } };
  const s = p.scenes.find((x) => x.id === "village-encounter");
  s.board = { notes: [], images: [{ id: "img-photo", asset: "asset-photo", caption: "The real gate", x: 60, y: 80, ...(pinToSetting ? { link: { kind: "card", id: "background" } } : {}) }], pos: {} };
  if (use) s.backgroundImage = "img-photo";
  return p;
}
/** A fake OpenAI client that records the call and returns a tiny image. */
function fakeClient(calls) {
  const answer = { data: [{ b64_json: PHOTO_BYTES.toString("base64") }] };
  return { images: {
    edit: async (params) => { calls.push({ method: "edit", params }); return answer; },
    generate: async (params) => { calls.push({ method: "generate", params }); return answer; },
  } };
}
async function send(body) {
  const calls = [];
  const service = createImageService({ clientFactory: () => fakeClient(calls) });
  service.connect("sk-test-0123456789abcdef");
  await service.generate(body);
  return calls[0];
}
const bytes = async (file) => Buffer.from(await file.arrayBuffer());

test("validation: backgroundImage must name one of the scene's board images", () => {
  const ok = validateProject(withPhoto());
  assert.equal(ok.scenes.find((s) => s.id === "village-encounter").backgroundImage, "img-photo");
  const dangling = withPhoto();
  dangling.scenes[0].backgroundImage = "img-gone";
  assert.equal(validateProject(dangling).scenes[0].backgroundImage, undefined, "a missing image drops the field");
  const wrong = withPhoto();
  wrong.scenes[0].backgroundImage = 42;
  assert.equal(validateProject(wrong).scenes[0].backgroundImage, undefined);
  const noBoard = figureOneProject();
  noBoard.scenes[0].backgroundImage = "img-photo";
  assert.equal(validateProject(noBoard).scenes[0].backgroundImage, undefined);
  // old projects, without the field, come back exactly as they were
  const old = figureOneProject();
  assert.deepEqual(validateProject(copy(old)), validateProject(copy(old)));
  assert.ok(!("backgroundImage" in validateProject(copy(old)).scenes[0]));
});

test("drawing a panel of a scene with a background photo sends that photo's bytes", async () => {
  const p = withPhoto();
  const plan = artPlan(p);
  const item = plan.find((x) => x.sceneId === "village-encounter");
  const req = aiRequestFor(p, plan, item);
  assert.equal(req.references[0].role, "background");
  assert.equal(req.references[0].label, "Background photo");
  assert.equal(req.references[0].data, PHOTO);
  assert.match(req.prompt, /^Image 1 is a photo of this scene's setting\. Use it as the place/m);
  assert.match(req.prompt, /redraw it completely as black-and-white manga/);
  const call = await send(serviceBody(req, OPTS));
  assert.equal(call.method, "edit");
  const images = [].concat(call.params.image);
  assert.deepEqual(await bytes(images[0]), PHOTO_BYTES, "the first image sent is the photo, byte for byte");
  assert.equal(call.params.prompt, req.prompt);
  assert.equal(photosIn(p, plan.filter((x) => x.sceneId === "village-encounter")), 1);
  assert.equal(photosIn(p, plan.filter((x) => x.sceneId === "departure")), 0);
});

test("every panel of the scene gets the photo; close-ups and hands keep the place out of focus", () => {
  const p = withPhoto();
  const plan = artPlan(p).filter((x) => x.sceneId === "village-encounter");
  assert.ok(plan.length >= 2);
  for (const item of plan) {
    const req = aiRequestFor(p, artPlan(p), item);
    assert.equal(req.references[0]?.data, PHOTO, `${item.kind} panel sends the photo`);
    const soft = /keep the place soft and out of focus/.test(req.prompt);
    assert.equal(soft, ["close", "hands"].includes(item.kind), `${item.kind}: soft background line`);
  }
  assert.ok(plan.some((x) => x.kind === "hands"), "the scene has a hands panel to check");
});

test("board photos are scene references unless chosen as the background", async () => {
  for (const p of [withPhoto({ use: false })]) {
    const plan = artPlan(p);
    for (const item of plan) {
      const req = aiRequestFor(p, plan, item);
      assert.ok(!req.references.some((r) => r.role === "background"));
      assert.equal(req.references.some((r) => r.role === "scene" && r.data === PHOTO), item.sceneId === "village-encounter");
      assert.ok(!/Image 1 is a photo/.test(req.prompt));
    }
    const call = await send(serviceBody(aiRequestFor(p, plan, plan[0]), OPTS));
    assert.equal(call.method, "edit");
    assert.deepEqual(await bytes(call.params.image[0]), PHOTO_BYTES);
  }
  const pinned = withPhoto({ use: false, pinToSetting: true });
  assert.equal(backgroundPhoto(pinned, pinned.scenes[0]).data, PHOTO, "explicit Setting assignment is also a background");
});

test("photo and character design go together, photo first, each labelled (no one-reference rule)", async () => {
  const p = withPhoto();
  const s = p.scenes.find((x) => x.id === "village-encounter");
  p.assets["asset-design"] = { name: "a.png", data: DESIGN };
  s.board.images.push({ id: "img-design", asset: "asset-design", caption: "A", x: 30, y: 80, link: { kind: "persona", id: "pa" } });
  const plan = artPlan(p);
  const item = plan.find((x) => x.sceneId === s.id && x.main === "pa");
  const req = aiRequestFor(p, plan, item);
  assert.deepEqual(req.references.map((r) => [r.role, r.label]), [["background", "Background photo"], ["character", "Design of A"]]);
  assert.match(req.prompt, /^Image 2 shows the design of A:/m);
  assert.match(req.prompt, /reference overrides conflicting face or hair defaults/i);
  const body = serviceBody(req, OPTS);
  assert.deepEqual(body.references, [PHOTO, DESIGN]);
  assert.equal(body.reference, undefined);
  const call = await send(body);
  const images = call.params.image;
  assert.equal(images.length, 2);
  assert.deepEqual(await bytes(images[0]), PHOTO_BYTES);
  assert.deepEqual(await bytes(images[1]), Buffer.from(DESIGN.split(",")[1], "base64"));
});

test("identity requests preserve prompt-only and single-image formats and send every visible identity", async () => {
  const p = figureOneProject();
  p.assets = { "asset-design": { name: "a.png", data: DESIGN }, "asset-ai": { name: "ai.png", data: PHOTO } };
  const s = p.scenes[0];
  s.board = { notes: [], images: [{ id: "img-design", asset: "asset-design", caption: "", x: 30, y: 80, link: { kind: "persona", id: "pa" } }], pos: {} };
  const first = artPlan(p).find(item => item.faceIds.includes("pb"));
  p.scenes.find((x) => x.id === first.sceneId).mangaArt = { [first.key]: "asset-ai" };
  let single = 0, multiple = 0, without = 0;
  for (const project of [figureOneProject(), p]) {
    const plan = artPlan(project);
    for (const item of plan) {
      const refs = [...new Set(item.cast.map(id => characterReferenceFor(project, plan, item, id)).filter(Boolean))];
      const request = aiRequestFor(project, plan, item);
      assert.deepEqual(request.references.map(ref => ref.data), refs, `${item.label}: every visible person's identity is supplied`);
      const now = serviceBody(request, OPTS);
      assert.ok(now.prompt.startsWith(item.prompt), item.label);
      validateImageRequest(now);
      const call = await send(now);
      if (!refs.length) {
        without++;
        assert.equal(now.reference, undefined);
        assert.equal(now.references, undefined);
        assert.equal(call.method, "generate");
      } else {
        assert.equal(call.method, "edit");
        if (refs.length === 1) {
          single++;
          assert.equal(now.reference, refs[0], "one identity retains the single-reference API format");
          assert.equal(now.references, undefined);
        } else {
          multiple++;
          assert.deepEqual(now.references, refs);
          assert.equal(now.reference, undefined);
        }
        const images = [].concat(call.params.image);
        assert.equal(images.length, refs.length);
        for (let i = 0; i < refs.length; i++) assert.deepEqual(await bytes(images[i]), Buffer.from(refs[i].split(",")[1], "base64"), "identity bytes arrive in the declared order");
      }
    }
  }
  assert.ok(single > 0 && multiple > 0 && without > 0, "the check covered zero, one and multiple identity images");
});

test("an unpinned note, reference caption and freehand sketch guide the same scene request", () => {
  const p = withPhoto({ use: false });
  const scene = p.scenes.find((s) => s.id === "village-encounter");
  scene.board.notes.push({ kind: "note", text: "A quiet, uneasy afternoon" });
  const plan = artPlan(p);
  const item = plan.find((x) => x.sceneId === scene.id);
  const req = aiRequestFor(p, plan, item, { sketch: DESIGN });
  assert.match(req.prompt, /Note: A quiet, uneasy afternoon/);
  assert.match(req.prompt, /Image reference: The real gate/);
  assert.deepEqual(req.references.map((r) => r.role), ["sketch", "scene"]);
  assert.doesNotMatch(aiRequestFor(p, plan, plan.find((x) => x.sceneId !== scene.id)).prompt, /quiet, uneasy afternoon/);
});

test("the image service checks the list of references", () => {
  const base = { prompt: "A panel", model: OPTS.model, size: "1024x1024", quality: "medium" };
  assert.equal(validateImageRequest({ ...base, references: [PHOTO, DESIGN] }).references.length, 2);
  assert.equal(MAX_REFERENCES, 5, "four authored images and one generated staging guide fit the transport");
  assert.equal(validateImageRequest({ ...base, references: Array(5).fill(PHOTO) }).references.length, 5);
  assert.throws(() => validateImageRequest({ ...base, references: Array(6).fill(PHOTO) }), /1 to 5/);
  assert.throws(() => validateImageRequest({ ...base, references: [] }), /1 to 5/);
  assert.throws(() => validateImageRequest({ ...base, references: ["data:image/gif;base64,R0lG"] }), /1 to 5/);
  assert.throws(() => validateImageRequest({ ...base, references: [PHOTO], reference: PHOTO }), /either one reference/);
  assert.equal(validateImageRequest({ ...base, reference: PHOTO }).references, undefined, "one reference: as before");
});

test("the Draw sheet says when background photos go along", () => {
  assert.equal(drawSummary(8, "medium", 1), "Draw 8 panels · includes 1 background photo · billed to your OpenAI account · about 5 min");
  assert.equal(drawSummary(8, "medium", 2), "Draw 8 panels · includes 2 background photos · billed to your OpenAI account · about 5 min");
  assert.equal(drawSummary(8, "medium"), "Draw 8 panels · billed to your OpenAI account · about 5 min");
});
