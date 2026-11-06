import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import OpenAI from "openai";
import {
  exampleProject,
  copy,
  activeNet,
  validateProject,
  setRelation,
} from "../src/model.js";
import {
  initializeSync,
  needsSync,
  planSync,
  imagePrompt,
} from "../src/sync.js";
import { sceneStoryContext, sceneGraphEdits } from "../src/story-assistant.js";
import {
  syncIntent,
  syncBaseline,
  sceneSyncFingerprint,
  planSceneSync,
} from "../src/scene-sync.js";
import {
  validateSceneSync,
  sceneSyncOutputSchema,
  matchesSchema,
} from "../src/story-schema.js";
import { createImageService } from "../server/image-service.mjs";
import { createApp } from "../server/app.mjs";
import {
  validateStoryRequest,
  createStoryService,
} from "../server/story-service.mjs";
import { panelSVG } from "../src/art.js";
import { renderUI } from "../src/ui.js";
export function fixture() {
  const p = exampleProject();
  p.scenes[0].draft =
    "Aiko and Ren wait at the gate.\n\nAiko and Ren become allies.\n\nRen: Together, then.";
  initializeSync(p);
  return p;
}
export function proposal(draft = fixture().scenes[0].draft) {
  const paragraphs = draft.split("\n\n");
  return {
    summary: "A shared decision, shown in two moments.",
    draft,
    scope: {
      purpose: "Agree to travel together.",
      setting: "Village gate.",
      conflict: "Whether to trust the invitation.",
      beats: ["Waiting", "Agreement"],
      ending: "Ren accepts.",
      boundaries: "Leave the journey to the next scene.",
    },
    newPersonas: [],
    relationshipUpdates: [
      {
        from: "aiko",
        to: "ren",
        operation: "set",
        label: "Allies",
        evidence: "Aiko and Ren become allies.",
        reason: "An explicit agreement.",
      },
    ],
    panelPlan: [
      {
        source: paragraphs[0],
        beat: "Waiting at the gate",
        visual:
          "Wide view of the gate; Aiko and Ren stand apart, facing the road.",
        shot: "wide",
        cast: ["aiko", "ren"],
        focus: "",
        caption: "",
        dialogue: "",
      },
      {
        source: paragraphs.slice(1).join("\n\n"),
        beat: "The agreement",
        visual:
          "Close two-shot of Aiko and Ren turning toward one another; Ren relaxes and answers.",
        shot: "two-shot",
        cast: ["aiko", "ren"],
        focus: "ren",
        caption: "",
        dialogue: paragraphs.at(-1),
      },
    ],
    questions: [],
  };
}
const run = (p, r, authority = "text", direction = "") =>
  planSceneSync(
    p,
    p.scenes[0].id,
    r,
    sceneSyncFingerprint(p, p.scenes[0]),
    authority,
    direction,
  );
test("story-led sync applies evidenced edges and visual beats atomically, with earlier time intact", () => {
  const p = fixture(),
    before = copy(p),
    result = run(p, proposal()),
    s = result.project.scenes[0];
  assert.deepEqual(p, before);
  assert.equal(activeNet(result.project, 0).relations[0].label, "Strangers");
  assert.equal(activeNet(result.project, s.start).relations[0].label, "Allies");
  assert.equal(s.panels.length, 2);
  assert.equal(s.draft.split("\n\n").length, 3);
  assert.match(s.panels[1].visual, /turning/);
  assert.equal(s.panels[1].dialogue, "Ren: Together, then.");
  assert.equal(needsSync(result.project, s), false);
  assert.deepEqual(
    validateProject(copy(result.project), { restoreSuggestions: true })
      .scenes[0].panels,
    s.panels,
  );
});
test("natural story can introduce an explicitly named persona and connect it in the scene-start net", () => {
  const p = fixture(),
    s = p.scenes[0];
  s.draft = "Juni blocks Aiko at the gate. Juni is Aiko’s enemy.";
  const r = proposal();
  r.draft = s.draft;
  r.newPersonas = [
    {
      id: "new-juni",
      name: "Juni",
      role: "",
      description: "",
      evidence: s.draft,
    },
  ];
  r.relationshipUpdates = [
    {
      from: "new-juni",
      to: "aiko",
      operation: "set",
      label: "Enemies",
      evidence: "Juni is Aiko’s enemy.",
      reason: "Explicitly stated.",
    },
  ];
  r.panelPlan = [
    {
      source: s.draft,
      beat: "Juni blocks the way",
      visual:
        "Juni stands between Aiko and the gate; Aiko stops in front of Juni.",
      shot: "two-shot",
      cast: ["new-juni", "aiko"],
      focus: "aiko",
      caption: "",
      dialogue: "",
    },
  ];
  const result = run(p, r);
  assert.ok(result.project.personas.some((p) => p.name === "Juni"));
  assert.ok(result.project.scenes[0].cast.includes("new-juni"));
  assert.ok(
    activeNet(result.project, s.start).relations.some(
      (r) => r.from === "new-juni" && r.label === "Enemies",
    ),
  );
  const bad = copy(r);
  bad.newPersonas[0].name = "Someone invented";
  assert.throws(() => run(p, bad), /grounded/);
});
test("graph-led sync revises writing without overwriting the authoritative edge or restoring deletion", () => {
  const p = fixture(),
    n = p.nets[0];
  setRelation(p, n, "aiko", "ren", "Rivals");
  assert.equal(syncIntent(p, p.scenes[0]).authority, "graph");
  const r = proposal(
    "Aiko and Ren wait at the gate.\n\nAiko and Ren are rivals.\n\nRen: You will have to catch me.",
  );
  r.relationshipUpdates = [];
  const result = run(p, r, "graph");
  assert.equal(activeNet(result.project, 0.5).relations[0].label, "Rivals");
  assert.match(result.project.scenes[0].draft, /rivals/);
  assert.equal(result.project.nets.length, p.nets.length);
  assert.throws(() => run(p, proposal(), "graph"), /preserve the graph/);
  n.relations = n.relations.filter(
    (r) => !([r.from, r.to].includes("aiko") && [r.from, r.to].includes("ren")),
  );
  const deleted = run(p, r, "graph");
  assert.equal(
    activeNet(deleted.project, 0.5).relations.length,
    n.relations.length,
  );
});
test("both-edited sync protects graph changes and blocks unresolved questions or stale review", () => {
  const p = fixture();
  setRelation(p, p.nets[0], "aiko", "ren", "Rivals");
  p.scenes[0].draft += "\n\nAiko waits.";
  assert.equal(syncIntent(p, p.scenes[0]).authority, "merge");
  assert.throws(() => run(p, proposal(), "merge"), /contradicts a graph edit/);
  const r = proposal();
  r.relationshipUpdates = [];
  r.questions = ["Should Aiko and Ren remain rivals or become allies?"];
  assert.throws(() => run(p, r, "merge"), /Answer/);
  const source = sceneSyncFingerprint(p, p.scenes[0]);
  p.scenes[1].draft += " context change";
  assert.throws(
    () => planSceneSync(p, p.scenes[0].id, proposal(), source, "text"),
    /changed/,
  );
});
test("panel plans reject invented source passages, lettering, unknown cast and out-of-net graph cast", () => {
  const p = fixture(),
    s = p.scenes[0],
    c = sceneStoryContext(p, s);
  for (const change of [
    (r) => (r.panelPlan[0].source = "The castle explodes."),
    (r) => (r.panelPlan[0].dialogue = "Aiko: I have magical powers."),
    (r) => (r.panelPlan[0].cast = ["ghost"]),
  ]) {
    const r = proposal();
    change(r);
    assert.throws(() => validateSceneSync(r, c, "text", "", syncBaseline(s)));
  }
  const r = proposal();
  r.relationshipUpdates = [];
  c.net.personaIds = ["aiko"];
  assert.throws(
    () => validateSceneSync(r, c, "graph", "", syncBaseline(s)),
    /outside/,
  );
});
test("unmatched artwork remains in the library and identical planned panels retain art and timing", () => {
  const p = run(fixture(), proposal()).project,
    s = p.scenes[0];
  p.assets["asset-test"] = { name: "Kept", data: "data:image/png;base64,AAAA" };
  Object.assign(s.panels[0], {
    artwork: "asset-test",
    duration: 8,
    motion: "pan-left",
  });
  const r = proposal();
  r.relationshipUpdates = [];
  const again = run(p, r);
  assert.equal(again.project.scenes[0].panels[0].artwork, "asset-test");
  assert.equal(again.project.scenes[0].panels[0].duration, 8);
  r.panelPlan[0].caption = "Aiko and Ren wait at the gate.";
  r.panelPlan[0].visual = "Different composition.";
  const changed = run(p, r);
  assert.deepEqual(changed.project.assets, p.assets);
  assert.equal(changed.savedArtwork, 1);
});
test("basic Sync includes newly edited graph personas even when absent from the old scene cast", () => {
  const p = fixture(),
    s = p.scenes[0];
  const initial = planSync(p, s.id, { "aiko:ren": "text" });
  const synced = initial.project;
  setRelation(synced, activeNet(synced, s.start), "ren", "sora", "Enemies");
  const result = planSync(synced, s.id);
  assert.match(result.project.scenes[0].draft, /Ren.*Sora.*enemies/i);
  assert.ok(result.project.scenes[0].cast.includes("sora"));
});
test("planned moments reach image prompts and approved lettering overlays real artwork", () => {
  const p = run(fixture(), proposal()).project,
    s = p.scenes[0],
    panel = s.panels[1];
  const prompt = imagePrompt(p, s, panel);
  assert.ok(prompt.includes(panel.visual));
  assert.ok(prompt.includes(panel.beat));
  assert.match(prompt, /reference image/);
  assert.ok(prompt.length <= 8000);
  p.assets["asset-test"] = { name: "Art", data: "data:image/png;base64,AAAA" };
  panel.artwork = "asset-test";
  const svg = panelSVG(p, s, panel);
  assert.match(svg, /<image/);
  assert.match(svg, /<text[^>]*>Ren: Together, then\./);
  s.panels[0].artwork = "asset-test";
  delete panel.artwork;
  const html = renderUI(p, {
    sceneId: s.id,
    mode: "graph",
    preview: "manga",
    tool: "select",
    timeScale: 80,
    projectId: "references",
    panelId: panel.id,
  });
  assert.match(html, /Previous panel · continue the same design/);
  assert.match(html, /Manga plan/);
  assert.match(html, /Source passage/);
});
test("single Sync replaces Improve and semantic API sends the baseline through the official SDK", async () => {
  const p = fixture(),
    s = p.scenes[0],
    calls = [];
  const service = createImageService({
    apiKey: "test-only-key-not-real",
    clientFactory: (apiKey) =>
      new OpenAI({
        apiKey,
        maxRetries: 0,
        fetch: async (url, options) => {
          calls.push(JSON.parse(options.body));
          return new Response(
            JSON.stringify({
              id: "test-sync",
              object: "response",
              status: "completed",
              output: [
                {
                  id: "msg-test",
                  type: "message",
                  status: "completed",
                  role: "assistant",
                  content: [
                    {
                      type: "output_text",
                      annotations: [],
                      text: JSON.stringify({ ...proposal(), draft: "" }),
                    },
                  ],
                },
              ],
            }),
            { headers: { "Content-Type": "application/json" } },
          );
        },
      }),
  });
  const app = createApp({ service }),
    body = {
      context: sceneStoryContext(p, s),
      baseline: syncBaseline(s),
      authority: "text",
      direction: "",
    };
  const result = await request(app)
    .post("/api/story/sync")
    .set("Host", "127.0.0.1:4178")
    .set("Origin", "http://127.0.0.1:4178")
    .send(body)
    .expect(200);
  assert.equal(result.body.revision.panelPlan.length, 2);
  assert.equal(result.body.revision.draft, s.draft);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text.format.name, "scene_sync");
  assert.deepEqual(JSON.parse(calls[0].input).syncPolicy.baseline, {
    relations: body.baseline.relations,
    personaIds: body.baseline.personaIds,
    names: body.baseline.names,
  });
  const sent = JSON.parse(calls[0].input);
  assert.equal(sent.sceneContext.scene.draft, s.draft);
  assert.equal(sent.sceneContext.scene.action, "");
  assert.equal(sent.sceneContext.scene.dialogue, "");
  assert.equal(sent.sceneContext.scene.notes, "");
  assert.match(calls[0].instructions, /CURRENT graph is authoritative/);
  const html = renderUI(p, {
    sceneId: s.id,
    mode: "graph",
    preview: "text",
    tool: "select",
    timeScale: 80,
  });
  assert.equal((html.match(/data-action="sync"/g) || []).length, 1);
  assert.doesNotMatch(html, /data-action="improve-scene"/);
});

test("live-response regression: schema excludes cast as focus and locks the current story instead of old prose", () => {
  const p = fixture(),
    s = p.scenes[0],
    context = sceneStoryContext(p, s);
  const schema = sceneSyncOutputSchema(context, "text");
  assert.equal(matchesSchema({ ...proposal(), draft: "" }, schema), true);
  assert.deepEqual(schema.properties.draft.enum, [""]);
  const invalidFocus = proposal();
  invalidFocus.panelPlan[0].focus = "cast";
  invalidFocus.draft = "";
  assert.equal(matchesSchema(invalidFocus, schema), false);
  const oldDraft = proposal();
  oldDraft.draft =
    "The village gate stands half open. A traveler turns a compass over in his hands.";
  assert.equal(matchesSchema(oldDraft, schema), false);
  assert.throws(
    () => validateSceneSync(oldDraft, context, "text"),
    /authoritative draft/,
  );
  assert.equal(
    matchesSchema(
      oldDraft,
      sceneSyncOutputSchema(context, "text", "Rewrite this scene."),
    ),
    true,
  );
  const newPersona = proposal();
  newPersona.draft = "";
  newPersona.newPersonas = [
    {
      id: "new-persona-1",
      name: "Juni",
      role: "",
      description: "",
      evidence: "Juni",
    },
  ];
  newPersona.panelPlan[0].cast.push("new-persona-1");
  newPersona.panelPlan[0].focus = "new-persona-1";
  assert.equal(matchesSchema(newPersona, schema), true);
  assert.equal(
    matchesSchema(newPersona, sceneSyncOutputSchema(context, "graph")),
    false,
  );
});

test("a real validation failure explains the rejected model output without exposing provider bodies", async () => {
  const p = fixture(),
    s = p.scenes[0],
    invalid = proposal();
  invalid.panelPlan[0].focus = "cast";
  const service = createStoryService({
    getClient: () => ({
      responses: {
        create: async () => ({
          status: "completed",
          output_text: JSON.stringify(invalid),
        }),
      },
    }),
  });
  await assert.rejects(
    () =>
      service.synchronize({
        context: sceneStoryContext(p, s),
        baseline: syncBaseline(s),
        authority: "text",
        direction: "",
      }),
    (error) =>
      error.status === 502 &&
      /panel is not grounded/.test(error.message) &&
      !error.message.includes(s.draft),
  );
  assert.equal(service.status().busy, false);
});

test("verbatim evidence and panel sources may have enclosing quotes, but paraphrases remain rejected", () => {
  const p = fixture(),
    context = sceneStoryContext(p, p.scenes[0]);
  for (const [open, close] of [
    ['"', '"'],
    ["'", "'"],
    ["“", "”"],
    ["‘", "’"],
  ]) {
    const revision = proposal();
    revision.relationshipUpdates[0].evidence =
      open + revision.relationshipUpdates[0].evidence + close;
    revision.panelPlan[0].source = open + revision.panelPlan[0].source + close;
    assert.doesNotThrow(() => validateSceneSync(revision, context, "text"));
    revision.relationshipUpdates[0].evidence =
      open + "Aiko and Ren agree to be friends." + close;
    assert.throws(
      () => validateSceneSync(revision, context, "text"),
      /story evidence/,
    );
  }
});

test("an empty graph-led draft can ask a blocking question without inventing story text", () => {
  const p = fixture(),
    s = p.scenes[0];
  s.draft = "";
  const revision = proposal();
  revision.draft = "";
  revision.relationshipUpdates = [];
  revision.panelPlan = [];
  revision.questions = ["What brings Aiko and Ren to the gate?"];
  const context = sceneStoryContext(p, s);
  assert.equal(
    matchesSchema(revision, sceneSyncOutputSchema(context, "graph")),
    true,
  );
  assert.doesNotThrow(() => validateSceneSync(revision, context, "graph"));
  revision.questions = [];
  assert.throws(
    () => validateSceneSync(revision, context, "graph"),
    /empty scene draft/,
  );
});

test("graph-to-story sends explicit edits and rejects an unchanged contradictory sentence", async () => {
  let p = fixture();
  p = run(p, proposal()).project;
  const s = p.scenes[0];
  setRelation(p, activeNet(p, s.start), "aiko", "ren", "Rivals");
  const context = sceneStoryContext(p, s),
    baseline = syncBaseline(s);
  assert.deepEqual(sceneGraphEdits(context, baseline), [
    {
      from: "aiko",
      fromName: "Aiko",
      to: "ren",
      toName: "Ren",
      previous: "Allies",
      current: "Rivals",
      passagesToRevise: ["Aiko and Ren become allies."],
    },
  ]);
  const unchanged = proposal();
  unchanged.relationshipUpdates = [];
  assert.throws(
    () => run(p, unchanged, "graph"),
    /contradicts your graph edit/,
  );
  let sent;
  const service = createStoryService({
    getClient: () => ({
      responses: {
        create: async (body) => {
          sent = body;
          return {
            status: "completed",
            output_text: JSON.stringify(unchanged),
          };
        },
      },
    }),
  });
  await assert.rejects(
    () =>
      service.synchronize({
        context,
        baseline,
        authority: "graph",
        direction: "",
      }),
    /contradicts your graph edit/,
  );
  assert.equal(JSON.parse(sent.input).graphEdits[0].current, "Rivals");
  assert.match(
    sent.instructions,
    /ACTIVE MODE FOR THIS REQUEST: GRAPH TO STORY/,
  );
  assert.equal(service.status().busy, false);
});

test("an empty scene can start from its populated graph without requiring an existing draft", () => {
  const p = fixture(),
    s = p.scenes[0];
  s.draft = "";
  s.action = "";
  s.dialogue = "";
  s.sync.draft = "";
  assert.equal(syncIntent(p, s).authority, "graph");
  assert.doesNotThrow(() =>
    validateStoryRequest({
      context: sceneStoryContext(p, s),
      authority: "graph",
      direction: "",
    }),
  );
  assert.throws(
    () =>
      validateStoryRequest({
        context: sceneStoryContext(p, s),
        authority: "text",
        direction: "",
      }),
    /Write a scene/,
  );
});

test("manga prompts use the planned setting and cast, and stale scenes require Sync before generation", () => {
  const p = fixture(),
    r = proposal();
  r.scope.setting = "An airport departure lounge.";
  r.panelPlan[0].cast = [];
  r.panelPlan[0].focus = "";
  const next = run(p, r).project,
    s = next.scenes[0],
    panel = s.panels[0];
  const prompt = imagePrompt(next, s, panel);
  assert.match(prompt, /Setting: An airport departure lounge/);
  assert.match(prompt, /None. Show the setting without characters/);
  s.draft += " A new event.";
  const html = renderUI(next, {
    sceneId: s.id,
    mode: "graph",
    preview: "manga",
    tool: "select",
    timeScale: 80,
    projectId: "stale",
    panelId: panel.id,
  });
  assert.match(html, /Sync before generating/);
  assert.doesNotMatch(html, /data-action="generate-image"/);
});
