import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import {
  createImageService,
  validateImageRequest,
  IMAGE_MODELS,
} from "../src/ai/image-service.js";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4XmP4DwQACfsD/YcUtbcAAAAASUVORK5CYII=";
const prompt = {
  prompt: "A rainlit train station",
  model: IMAGE_MODELS[0].id,
  size: "1536x1024",
  quality: "medium",
};
function fakeProvider(fetchImpl) {
  const service = createImageService({
    clientFactory: (apiKey) =>
      new OpenAI({
        apiKey,
        dangerouslyAllowBrowser: true,
        maxRetries: 0,
        fetch: fetchImpl,
      }),
  });
  service.connect("test-only-key-not-real");
  return service;
}
const response = () =>
  new Response(JSON.stringify({ created: 123, data: [{ b64_json: png }] }), {
    headers: { "Content-Type": "application/json" },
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
test("browser SDK sends images directly to OpenAI and converts references without Buffer", async () => {
  const calls = [];
  const service = fakeProvider(async (url, options) => {
    if (String(url).startsWith("data:")) return fetch(url, options);
    calls.push({ url: String(url), options });
    return response();
  });
  const generated = await service.generate(prompt);
  assert.equal(generated.data, `data:image/webp;base64,${png}`);
  assert.equal(calls[0].url, "https://api.openai.com/v1/images/generations");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    ...prompt,
    n: 1,
    output_format: "webp",
  });
  await service.generate({
    ...prompt,
    reference: `data:image/png;base64,${png}`,
  });
  assert.equal(calls[1].url, "https://api.openai.com/v1/images/edits");
  assert.ok(calls[1].options.body instanceof FormData);
  assert.equal(calls[1].options.body.get("image").type, "image/png");
  assert.equal(calls[1].options.body.get("image").size, atob(png).length);
  assert.equal(calls[1].options.body.get("model"), prompt.model);
});
test("missing credentials are actionable; status never exposes the key; disconnect forgets it", async () => {
  const service = createImageService({
    clientFactory: () => ({
      images: { generate: async () => ({ data: [{ b64_json: png }] }) },
    }),
  });
  await assert.rejects(service.generate(prompt), (e) => e.status === 503);
  for (const key of [null, "short", "abc def ghi jkl mno", "x".repeat(513)])
    assert.throws(() => service.connect(key));
  service.connect("test-only-key-not-real");
  assert.equal(service.status().configured, true);
  assert.equal(service.status().source, "tab");
  assert.doesNotMatch(JSON.stringify(service.status()), /test-only-key/);
  service.disconnect();
  assert.equal(service.status().configured, false);
  assert.equal(service.client(), null);
  await assert.rejects(service.generate(prompt), (e) => e.status === 503);
});
test("provider errors are sanitized without retrying paid requests and release busy state", async () => {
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
  await assert.rejects(
    service.generate(prompt),
    (e) =>
      e.status === 401 &&
      /API key was not accepted/.test(e.message) &&
      !e.message.includes("secret-key"),
  );
  assert.equal(calls, 1);
  assert.equal(service.status().busy, false);
});
test("concurrent requests cannot double-submit while an image is pending", async () => {
  let finish;
  const service = createImageService({
    clientFactory: () => ({
      images: {
        generate: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
    }),
  });
  service.connect("test-only-key-not-real");
  const pending = service.generate(prompt);
  assert.equal(service.status().busy, true);
  await assert.rejects(service.generate(prompt), (e) => e.status === 409);
  assert.throws(
    () => service.connect("another-test-only-key"),
    (e) => e.status === 409,
  );
  assert.throws(
    () => service.disconnect(),
    (e) => e.status === 409,
  );
  finish({ data: [{ b64_json: png }] });
  await pending;
  assert.equal(service.status().busy, false);
});
test("aborted generation and invalid output release the service", async () => {
  const abort = new AbortController();
  const service = createImageService({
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
  service.connect("test-only-key-not-real");
  const pending = service.generate(prompt, abort.signal);
  abort.abort();
  await assert.rejects(pending, (e) => e.status === 499);
  assert.equal(service.status().busy, false);
  await assert.rejects(
    service.generate(prompt, abort.signal),
    (e) => e.status === 499,
  );
  const empty = fakeProvider(
    async () =>
      new Response(JSON.stringify({ data: [] }), {
        headers: { "Content-Type": "application/json" },
      }),
  );
  await assert.rejects(empty.generate(prompt), (e) => e.status === 502);
  assert.equal(empty.status().busy, false);
});
