import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { figureOneProject, newProject } from "../src/model.js";
import { mangaHTML } from "../src/writing/manga-export.js";
import { renderPages } from "../src/writing/manga-render.js";
import { createBrowserAI } from "../src/ai/connection.js";
import {
  ai,
  refreshAIStatus,
  useAI,
  connectKey,
  forgetKey,
} from "../src/writing/writing-ai.js";

const input = {
  personas: [{ id: "a", name: "A", role: "", description: "" }],
  net: { label: "Start", time: 0, personaIds: ["a"], relations: [] },
  passages: ["A watches the rain."],
};

test("one in-memory connection serves writing and images directly through the SDK", async () => {
  const calls = [];
  const service = createBrowserAI({
    clientFactory: (apiKey) =>
      new OpenAI({
        apiKey,
        dangerouslyAllowBrowser: true,
        maxRetries: 0,
        fetch: async (url, options) => {
          calls.push({ url: String(url), options });
          const body = String(url).endsWith("responses")
            ? {
                object: "response",
                id: "resp_test",
                status: "completed",
                output: [
                  {
                    type: "message",
                    role: "assistant",
                    content: [
                      {
                        type: "output_text",
                        text: JSON.stringify({
                          newPersonas: [],
                          relations: [],
                        }),
                        annotations: [],
                      },
                    ],
                  },
                ],
              }
            : { data: [{ b64_json: "YQ==" }] };
          return new Response(JSON.stringify(body), {
            headers: { "Content-Type": "application/json" },
          });
        },
      }),
  });
  assert.equal(service.status().configured, false);
  service.connect("test-only-key-not-real");
  assert.equal(service.status().configured, true);
  assert.doesNotMatch(JSON.stringify(service.status()), /test-only/);
  assert.deepEqual((await service.infer(input)).relations, []);
  await service.generate({ prompt: "A station" });
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      "https://api.openai.com/v1/responses",
      "https://api.openai.com/v1/images/generations",
    ],
  );
  for (const call of calls)
    assert.equal(
      call.options.headers.get("authorization"),
      "Bearer test-only-key-not-real",
    );
  assert.equal(JSON.parse(calls[0].options.body).store, false);
  service.disconnect();
  await assert.rejects(service.infer(input), /Connect an OpenAI/);
  await assert.rejects(
    service.generate({ prompt: "A station" }),
    /Connect an OpenAI/,
  );
  assert.equal(
    createBrowserAI().status().configured,
    false,
    "A fresh tab does not inherit the key",
  );
});

test("connecting, status and forgetting need no network and never persist the key", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Network must not be used");
  });
  const stored = [];
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { setItem: (...entry) => stored.push(entry) },
  });
  t.after(() => {
    delete globalThis.localStorage;
    forgetKey();
  });
  await refreshAIStatus();
  assert.equal(ai.configured, false);
  assert.equal(useAI(), false);
  connectKey("test-only-key-not-real");
  assert.equal(useAI(), true);
  assert.doesNotMatch(JSON.stringify(ai), /test-only-key/);
  assert.deepEqual(stored, [["mangamation.writing.ai", "on"]]);
  forgetKey();
  assert.equal(useAI(), false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("connection cannot change mid-request and all views receive key changes", async () => {
  let finish;
  const service = createBrowserAI({
    clientFactory: () => ({
      responses: {
        create: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      },
    }),
  });
  const states = [];
  const unsubscribe = service.subscribe((status) =>
    states.push(status.configured),
  );
  service.connect("test-only-key-not-real");
  const pending = service.infer(input);
  assert.throws(() => service.disconnect(), /Wait for the current/);
  assert.throws(
    () => service.connect("another-test-only-key"),
    /Wait for the current/,
  );
  finish({
    status: "completed",
    output: [],
    output_text: '{"newPersonas":[],"relations":[]}',
  });
  await pending;
  service.disconnect();
  assert.deepEqual(states, [true, false]);
  unsubscribe();
  service.connect("test-only-key-not-real");
  assert.deepEqual(states, [true, false]);
});

test("manga export contains the same current pages, escapes author text and needs no external assets", () => {
  const project = figureOneProject();
  project.title = '<script>alert("title")</script>';
  project.scenes[0].draft += "\n\nA remembers the promise.";
  const before = structuredClone(project);
  const html = mangaHTML(project);
  for (const page of renderPages(project, { rtl: false })) assert.ok(html.includes(page));
  assert.equal(mangaHTML(project, { rtl: true }), html, "legacy options cannot reverse the fixed left-to-right book export");
  assert.ok(
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .includes("A remembers the promise"),
    "Export includes the new unseen story fact",
  );
  assert.ok(html.includes("&lt;script&gt;"));
  assert.doesNotMatch(html, /<script|(?:src|href)="https?:/);
  assert.match(html, /window.print\(\)/);
  assert.deepEqual(project, before);
  assert.throws(() => mangaHTML(newProject()), /Add a scene/);
});

test("writing authentication failures are safe to show and do not automatically retry", async () => {
  let calls = 0;
  const service = createBrowserAI({
    clientFactory: (apiKey) =>
      new OpenAI({
        apiKey,
        dangerouslyAllowBrowser: true,
        maxRetries: 0,
        fetch: async () => {
          calls++;
          return new Response(
            JSON.stringify({
              error: {
                message: "private-key-and-story",
                type: "invalid_api_key",
              },
            }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          );
        },
      }),
  });
  service.connect("test-only-key-not-real");
  await assert.rejects(
    service.infer(input),
    (error) =>
      error.status === 401 &&
      /Reconnect OpenAI/.test(error.message) &&
      !/private-key/.test(error.message),
  );
  assert.equal(calls, 1);
  assert.equal(service.status().busy, false);
  service.disconnect();
});
