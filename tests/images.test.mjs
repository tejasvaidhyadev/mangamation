import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import OpenAI from "openai";
import { createApp } from "../server/app.mjs";
import {
  createImageService,
  validateImageRequest,
  IMAGE_MODELS,
} from "../server/image-service.mjs";
import { fitTransform } from "../src/canvas-geometry.js";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4XmP4DwQACfsD/YcUtbcAAAAASUVORK5CYII=";
const prompt = {
  prompt: "A rainlit train station",
  model: IMAGE_MODELS[0].id,
  size: "1536x1024",
  quality: "medium",
};
const local = (req) =>
  req.set("Host", "127.0.0.1:4178").set("Origin", "http://127.0.0.1:4178");
function fakeProvider(fetchImpl) {
  return createImageService({
    apiKey: "test-only-key-not-real",
    clientFactory: (apiKey) =>
      new OpenAI({ apiKey, maxRetries: 0, fetch: fetchImpl }),
  });
}
const response = () =>
  new Response(JSON.stringify({ created: 123, data: [{ b64_json: png }] }), {
    headers: { "Content-Type": "application/json" },
  });

test("viewport fit centers a selected panel and fits whole scene bounds", () => {
  for (const target of [
    { x: 44, y: 108, width: 288, height: 315 },
    { x: 44, y: 44, width: 912, height: 816 },
  ]) {
    const v = { width: 418, height: 645 },
      w = { width: 1000, height: 904 };
    const t = fitTransform(v, w, target, 32);
    const screenX =
      w.width / 2 + (target.x + target.width / 2 - w.width / 2 + t.x) * t.scale;
    const screenY =
      w.height / 2 +
      (target.y + target.height / 2 - w.height / 2 + t.y) * t.scale;
    assert.ok(Math.abs(screenX - v.width / 2) < 0.001);
    assert.ok(Math.abs(screenY - v.height / 2) < 0.001);
    assert.ok(target.width * t.scale <= v.width - 64 + 0.001);
    assert.ok(target.height * t.scale <= v.height - 64 + 0.001);
  }
});
test("image requests bound prompts, models, quality and reference payloads", () => {
  for (const changes of [
    { prompt: "" },
    { prompt: "x".repeat(8001) },
    { model: "unapproved" },
    { quality: "max" },
    { size: "20000x20000" },
    { reference: "https://private.example/img" },
    { reference: "data:image/svg+xml;base64,YQ==" },
  ])
    assert.throws(() => validateImageRequest({ ...prompt, ...changes }));
  assert.equal(
    validateImageRequest({
      ...prompt,
      reference: `data:image/png;base64,${png}`,
    }).reference,
    `data:image/png;base64,${png}`,
  );
});
test("official SDK generates one image and supports multipart reference editing", async () => {
  const calls = [];
  const service = fakeProvider(async (url, options) => {
    if (String(url).startsWith("data:")) return fetch(url, options);
    calls.push({ url: String(url), options });
    return response();
  });
  const app = createApp({ service });
  const generated = await local(request(app).post("/api/images/generate"))
    .send(prompt)
    .expect(200);
  assert.equal(generated.body.data, `data:image/webp;base64,${png}`);
  assert.match(calls[0].url, /\/images\/generations$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    ...prompt,
    n: 1,
    output_format: "webp",
  });
  await local(request(app).post("/api/images/generate"))
    .send({ ...prompt, reference: `data:image/png;base64,${png}` })
    .expect(200);
  assert.match(calls[1].url, /\/images\/edits$/);
  assert.ok(calls[1].options.body instanceof FormData);
  assert.equal(calls[1].options.body.get("image").type, "image/png");
  assert.equal(calls[1].options.body.get("model"), prompt.model);
});
test("API refuses foreign origins and hosts before any provider work", async () => {
  let calls = 0;
  const app = createApp({
    service: fakeProvider(async () => {
      calls++;
      return response();
    }),
  });
  await request(app)
    .post("/api/images/generate")
    .set("Host", "evil.example")
    .send(prompt)
    .expect(403);
  await request(app)
    .post("/api/images/generate")
    .set("Host", "127.0.0.1:4178")
    .set("Origin", "https://evil.example")
    .send(prompt)
    .expect(403);
  await local(request(app).post("/api/images/generate"))
    .set("Sec-Fetch-Site", "cross-site")
    .send(prompt)
    .expect(403);
  await local(request(app).post("/api/images/generate"))
    .type("form")
    .send(prompt)
    .expect(415);
  await local(request(app).post("/api/images/generate"))
    .set("Content-Type", "application/json")
    .send("{oops")
    .expect(400);
  assert.equal(calls, 0);
});
test("missing credentials are actionable and status never exposes configured keys", async () => {
  const service = createImageService({
      clientFactory: () => ({
        images: { generate: async () => ({ data: [{ b64_json: png }] }) },
      }),
    }),
    app = createApp({ service });
  await local(request(app).post("/api/images/generate"))
    .send(prompt)
    .expect(503);
  const configured = await local(request(app).post("/api/image-models/connect"))
    .send({ apiKey: "test-only-key-not-real" })
    .expect(200);
  assert.equal(configured.body.configured, true);
  assert.equal(configured.body.source, "session");
  assert.ok(!JSON.stringify(configured.body).includes("test-only-key"));
  const state = await local(
    request(app).get("/api/image-models/status"),
  ).expect(200);
  assert.ok(!JSON.stringify(state.body).includes("test-only-key"));
  await local(request(app).post("/api/image-models/disconnect"))
    .send({})
    .expect(200);
  assert.equal(service.status().configured, false);
});
test("provider errors are sanitized, do not retry paid requests, and release busy state", async () => {
  let calls = 0;
  const service = fakeProvider(async () => {
    calls++;
    return new Response(
      JSON.stringify({
        error: {
          message: "secret-key-and-private-prompt",
          type: "invalid_api_key",
        },
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  });
  const result = await local(
    request(createApp({ service })).post("/api/images/generate"),
  )
    .send(prompt)
    .expect(401);
  assert.match(result.body.error, /API key was not accepted/);
  assert.ok(!result.body.error.includes("secret-key"));
  assert.equal(calls, 1);
  assert.equal(service.status().busy, false);
});
test("concurrent requests cannot double-submit while an image is pending", async () => {
  let finish;
  const service = createImageService({
    apiKey: "test-only-key",
    clientFactory: () => ({
      images: {
        generate: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
    }),
  });
  const pending = service.generate(prompt);
  assert.equal(service.status().busy, true);
  await assert.rejects(service.generate(prompt), (e) => e.status === 409);
  assert.throws(
    () => service.connect("another-test-only-key"),
    (e) => e.status === 409,
  );
  finish({ data: [{ b64_json: png }] });
  await pending;
  assert.equal(service.status().busy, false);
});
test("aborted generation and invalid output release the service", async () => {
  const abort = new AbortController();
  const service = createImageService({
    apiKey: "test-only-key",
    clientFactory: () => ({
      images: {
        generate: async (_, { signal }) =>
          new Promise((_, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(new Error("aborted")),
              { once: true },
            ),
          ),
      },
    }),
  });
  const pending = service.generate(prompt, abort.signal);
  abort.abort();
  await assert.rejects(pending, (e) => e.status === 499);
  assert.equal(service.status().busy, false);
  const empty = fakeProvider(
    async () =>
      new Response(JSON.stringify({ data: [] }), {
        headers: { "Content-Type": "application/json" },
      }),
  );
  await assert.rejects(empty.generate(prompt), (e) => e.status === 502);
  assert.equal(empty.status().busy, false);
});
