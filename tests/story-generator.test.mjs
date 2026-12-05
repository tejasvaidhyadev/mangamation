import test from "node:test";
import assert from "node:assert/strict";
import { createWritingService, WritingError } from "../src/ai/writing-service.js";
import {
  checkOutline, checkScene, checkBrief, costLine, requestOutline, requestScene, writeStory, sceneRequest,
  buildStoryProject, unwrittenScenes, continueStory, outlineSchema, sceneSchema, closestPreset,
  renameCharacter, removeCharacter, recheck,
} from "../src/ai/story-generator.js";
import { validateProject, copy } from "../src/model.js";
import { chapterBeats, renderPages, explainShots } from "../src/writing/manga-render.js";
import { mangaStatus } from "../src/writing/writing-sync.js";

// ------------------------------------------------------------ a mocked OpenAI
// responses.create returns the next canned answer (a value is JSON-encoded, a
// string is sent as-is) and records every request. Nothing leaves the machine.
function mockAI(answers) {
  const calls = [];
  const queue = [...answers];
  const client = { responses: { create: async (body) => {
    calls.push(body);
    const next = typeof queue[0] === "function" ? queue[0](body) : queue.shift();
    return { status: "completed", output: [], output_text: typeof next === "string" ? next : JSON.stringify(next) };
  } } };
  const service = createWritingService({ getClient: () => client });
  return { ai: { structured: service.structured }, calls, queue };
}
const brief = { premise: "A young lighthouse keeper finds a message in a bottle that warns of a storm.", characters: 4, scenes: 6, tone: "mystery", constraints: "include a betrayal" };
const goodOutline = () => ({
  title: "The Lamp at Gull Point",
  characters: [
    { name: "Aya", description: "A lighthouse keeper with a short bob and an oilskin coat.", role: "Keeper", hair: "bob", color: "amber", rival: false },
    { name: "Ren", description: "A fisherman with short hair and a red scarf.", role: "Fisherman", hair: "short", color: "red", rival: false },
    { name: "Kiri", description: "A harbour clerk with long hair and round glasses.", role: "Harbour clerk", hair: "long", color: "teal", rival: false },
    { name: "Juro", description: "A smuggler in a grey coat with long silver hair.", role: "Rival smuggler", hair: "long", color: "purple", rival: true },
  ],
  nets: [
    { label: "Strangers at the harbour", time: 0, present: ["Aya", "Ren", "Kiri", "Juro"], relations: [{ from: "Aya", to: "Ren", label: "Strangers", direction: "mutual" }, { from: "Aya", to: "Kiri", label: "Friends", direction: "mutual" }] },
    { label: "Allies against the storm", time: 4, present: ["Aya", "Ren", "Kiri", "Juro"], relations: [{ from: "Aya", to: "Ren", label: "Allies", direction: "mutual" }, { from: "Kiri", to: "Aya", label: "Betrays", direction: "from_to" }, { from: "Ren", to: "Juro", label: "Rivals", direction: "mutual" }] },
    { label: "The lamp relit", time: 10, present: ["Aya", "Ren", "Kiri", "Juro"], relations: [{ from: "Aya", to: "Ren", label: "Allies", direction: "mutual" }, { from: "Aya", to: "Kiri", label: "Friends", direction: "mutual" }] },
  ],
  scenes: [
    { title: "The bottle", start: 0, duration: 2, cast: ["Aya", "Kiri"], setting: { preset: "village", description: "a fishing village under grey clouds" }, summary: "Aya finds a bottle on the beach and shows Kiri." },
    { title: "The fisherman", start: 2, duration: 2, cast: ["Aya", "Ren"], setting: { preset: "city", description: "a busy fish market at dawn" }, summary: "Aya asks Ren to sail her to the reef." },
    { title: "Night crossing", start: 4, duration: 2, cast: ["Aya", "Ren", "Juro"], setting: { preset: "forest", description: "a pine path along the cliffs" }, summary: "Juro ambushes them on the cliff path." },
    { title: "The clerk's letter", start: 6, duration: 2, cast: ["Kiri", "Juro"], setting: { preset: "station", description: "the harbour office by the rail pier" }, summary: "Kiri sells the warning to Juro." },
    { title: "The storm", start: 8, duration: 2, cast: ["Aya", "Ren"], setting: { preset: "rooftop", description: "an old lighthouse on a cliff, stormy sea" }, summary: "Aya and Ren climb the lighthouse as the storm hits." },
    { title: "The lamp", start: 10, duration: 2, cast: ["Aya", "Kiri", "Ren"], setting: { preset: "rooftop", description: "the lamp room at the top of the lighthouse" }, summary: "Kiri returns with oil and the lamp is lit." },
  ],
});
const sceneAnswer = (body) => {
  const req = JSON.parse(body.input);
  const [a, b] = req.scene.cast;
  return {
    draft: [
      `${a} walks into ${req.scene.title.toLowerCase()} as the wind rises.`,
      b ? `${b} turns to ${a}. “We should hurry.”` : `${a} looks at the sea. “We should hurry.”`,
      `${a} nods and grips the lamp.`,
    ],
    dialogue: [{ speaker: b || a, line: "We should hurry." }],
    visualNote: [{ shot: "establishing", who: "" }, { shot: "close-up", who: a }],
    shadow: false,
    positions: req.scene.cast.map((name, i) => ({ name, x: 25 + i * 30, y: 48 })),
    expressions: req.scene.number === 4 ? [{ name: a, face: "sad" }] : [],
  };
};
const outlineOf = () => { const o = checkOutline(goodOutline(), brief); o.brief = checkBrief(brief); return o; };

// ------------------------------------------------------------ premise
test("the premise sheet shows the cost before anything runs", () => {
  assert.equal(costLine(6), "About 1 + 6 = 7 text requests to OpenAI with your key · no images. Regenerating the outline or retrying a scene adds one each.");
  assert.match(costLine(3), /1 \+ 3 = 4/);
  assert.match(costLine(99), /1 \+ 10 = 11/);
  assert.throws(() => checkBrief({ premise: "short" }), /premise/);
  assert.deepEqual(checkBrief({ premise: "A long enough premise here.", characters: 9, scenes: 1, tone: "horror" }), { premise: "A long enough premise here.", characters: 6, scenes: 3, tone: "adventure", constraints: "" });
});

test("no request is made before Generate, and none without a key", async () => {
  const { calls } = mockAI([goodOutline()]);
  assert.equal(calls.length, 0, "building the mock sends nothing");
  const offline = createWritingService({ getClient: () => null });
  await assert.rejects(requestOutline({ structured: offline.structured }, brief), (e) => e instanceof WritingError && e.status === 503);
  const bad = mockAI([goodOutline()]);
  await assert.rejects(requestOutline(bad.ai, { premise: "" }), /premise/);
  assert.equal(bad.calls.length, 0, "an invalid premise is refused before any request");
});

// ------------------------------------------------------------ outline
test("the outline request uses a strict schema and returns a checked outline", async () => {
  const { ai, calls } = mockAI([goodOutline()]);
  const o = await requestOutline(ai, brief);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text.format.strict, true);
  assert.equal(calls[0].text.format.type, "json_schema");
  assert.equal(calls[0].store, false);
  assert.deepEqual(calls[0].text.format.schema, outlineSchema);
  assert.match(calls[0].input, /lighthouse keeper/);
  assert.equal(o.characters.length, 4);
  assert.equal(o.nets.length, 3);
  assert.equal(o.scenes.length, 6);
  assert.equal(o.characters.filter((c) => c.rival).length, 1);
  assert.equal(o.characters[0].color, "#e0a030");
  assert.equal(o.brief.tone, "mystery");
});

test("the outline checker corrects or drops bad output, and rejects what cannot be used", () => {
  const raw = goodOutline();
  raw.characters.push({ name: "aya", description: "dup", role: "x", hair: "bob", color: "red", rival: false }); // duplicate name
  raw.characters[1].rival = true; // a second rival
  raw.characters[1].role = "Rival fisherman";
  raw.nets[0].relations.push({ from: "Aya", to: "Nobody", label: "Friends", direction: "mutual" }); // unknown person
  raw.nets[0].relations.push({ from: "Ren", to: "Kiri", label: "Frenemies", direction: "mutual" }); // unknown label
  raw.nets[0].relations.push({ from: "Kiri", to: "Juro", label: "partners", direction: "mutual" }); // a synonym
  raw.nets[0].present = ["Aya", "Ren", "Kiri"]; // Juro arrives later
  raw.nets[1].time = 0.5;
  raw.scenes[0].cast = ["Aya", "Juro", "Ghost"]; // Juro is not in the net in force, Ghost does not exist
  raw.scenes[1].setting = { preset: "moon", description: "a lighthouse on a cliff" }; // unknown preset
  const o = checkOutline(raw, { characters: 6, scenes: 10 });
  assert.deepEqual(o.characters.map((c) => c.name), ["Aya", "Ren", "Kiri", "Juro"]);
  assert.deepEqual(o.characters.filter((c) => c.rival).map((c) => c.name), ["Ren"], "the first rival is kept");
  assert.doesNotMatch(o.characters[3].role, /rival/i);
  const g1 = o.nets[0];
  assert.ok(!g1.relations.some((r) => r.label === "Frenemies" || r.to === "Nobody"));
  assert.ok(g1.relations.some((r) => r.label === "Allies" && [r.from, r.to].includes("Juro")), "a synonym becomes a known label, and its people are present");
  assert.deepEqual(o.scenes[0].cast.sort(), ["Aya"].concat(g1.present.includes("Juro") ? ["Juro"] : []).sort());
  assert.equal(o.scenes[1].setting.preset, "rooftop");
  assert.equal(o.scenes[1].setting.description, "a lighthouse on a cliff");
  assert.deepEqual(o.scenes.map((s) => s.start), [0, 2, 4, 6, 8, 10]);
  // unusable
  assert.throws(() => checkOutline({ ...goodOutline(), characters: [goodOutline().characters[0]] }), (e) => e.status === 502);
  assert.throws(() => checkOutline({ ...goodOutline(), scenes: goodOutline().scenes.slice(0, 2) }), (e) => e.status === 502);
  assert.throws(() => checkOutline("nope"), (e) => e.status === 502);
  // a cast member outside the net in force is dropped, never kept
  const r2 = goodOutline();
  r2.nets[0].present = ["Aya", "Kiri"];
  r2.nets[0].relations = [{ from: "Aya", to: "Kiri", label: "Friends", direction: "mutual" }];
  r2.scenes[1].cast = ["Aya", "Ren"];
  assert.deepEqual(checkOutline(r2).scenes[1].cast, ["Aya"]);
  assert.equal(closestPreset("an old lighthouse on a cliff, stormy sea"), "rooftop");
});

test("a malformed outline is retried once, then reported", async () => {
  const ok = mockAI(["{not json", goodOutline()]);
  assert.equal((await requestOutline(ok.ai, brief)).scenes.length, 6);
  assert.equal(ok.calls.length, 2);
  const fail = mockAI(["{not json", { title: "x", characters: [], nets: [], scenes: [] }]);
  await assert.rejects(requestOutline(fail.ai, brief), (e) => e.status === 502);
  assert.equal(fail.calls.length, 2, "exactly one retry");
});

test("regenerating sends the previous outline and the change note", async () => {
  const { ai, calls } = mockAI([goodOutline()]);
  await requestOutline(ai, { ...brief, previous: goodOutline(), change: "make Ren older" });
  const sent = JSON.parse(calls[0].input);
  assert.equal(sent.change, "make Ren older");
  assert.equal(sent.previousOutline.scenes.length, 6);
});

// ------------------------------------------------------------ scenes
test("edits to the outline are what the scene requests receive", async () => {
  // the author renames Ren, rewrites a summary, deletes a scene and changes a label
  const o = renameCharacter(outlineOf(), "Ren", "Taro");
  assert.throws(() => renameCharacter(o, "Aya", "taro"), /already/);
  o.scenes[1].summary = "Aya bargains with Taro for a boat.";
  o.scenes.splice(3, 1);
  o.nets[0].relations[0].label = "Rivals";
  const edited = recheck(o);
  assert.equal(edited.brief.tone, "mystery");
  assert.deepEqual(removeCharacter(edited, "Juro").characters.map((c) => c.name), ["Aya", "Taro", "Kiri"]);
  assert.equal(edited.characters.length, 4, "an edit returns a new outline");
  const { ai, calls } = mockAI([sceneAnswer, sceneAnswer, sceneAnswer, sceneAnswer, sceneAnswer]);
  const result = await writeStory({ outline: edited, write: (x, i, done, sig) => requestScene(ai, x, i, done, sig) });
  assert.equal(result.completed, 5);
  assert.equal(calls.length, 5);
  const reqs = calls.map((c) => JSON.parse(c.input));
  assert.equal(reqs[1].scene.summary, "Aya bargains with Taro for a boat.");
  assert.deepEqual(reqs[1].scene.cast, ["Aya", "Taro"]);
  assert.ok(!calls.some((c) => /\bRen\b/.test(c.input)), "the old name is gone everywhere");
  assert.equal(reqs[0].netInForce.relationships[0].label, "Rivals");
  assert.equal(reqs[3].scene.title, "The storm", "the deleted scene is skipped");
  assert.equal(reqs[2].previousScenes.length, 2);
  assert.match(reqs[2].previousScenes[1].endedWith, /grips the lamp/);
  assert.equal(reqs[0].story.constraints, "include a betrayal");
  // the scene schema only allows this scene's cast as speakers
  assert.deepEqual(calls[1].text.format.schema.properties.dialogue.items.properties.speaker.enum, ["Aya", "Taro"]);
});

test("the scene checker fixes names, keeps only known shots and clamps positions", () => {
  const o = outlineOf();
  const s = checkScene({
    draft: ["Aya runs.", "", "Kiri gasps. “Wait!”"],
    dialogue: [{ speaker: "aya", line: "“Go!”" }, { speaker: "Stranger", line: "hello" }, { speaker: "Kiri", line: "Wait!" }],
    visualNote: [{ shot: "close-up", who: "kiri" }, { shot: "dutch angle", who: "" }, { shot: "two-shot", who: "" }],
    shadow: true,
    positions: [{ name: "Aya", x: 400, y: -3 }],
    expressions: [{ name: "Kiri", face: "shock" }, { name: "Aya", face: "neutral" }, { name: "Juro", face: "angry" }, { name: "Aya", face: "happy" }],
  }, o, 0);
  assert.equal(s.draft, "Aya runs.\n\nKiri gasps. “Wait!”");
  assert.equal(s.dialogue, "Aya: Go!\nKiri: Wait!");
  assert.ok(explainShots(s.notes).every((x) => x.understood), s.notes);
  assert.match(s.notes, /Close-up of Kiri/);
  assert.match(s.notes, /Two-shot of Aya and Kiri/);
  assert.match(s.notes, /Silhouette/);
  assert.deepEqual(s.placements.find((p) => p.name === "Aya"), { name: "Aya", x: 95, y: 5 });
  assert.equal(s.placements.length, 2, "every cast member gets a place");
  assert.deepEqual(s.expressions, { Kiri: "shock" });
  assert.throws(() => checkScene({ draft: ["", "  "] }, o, 0), (e) => e.status === 502);
  assert.throws(() => checkScene(null, o, 0), (e) => e.status === 502);
  assert.deepEqual(sceneSchema(o, 0).properties.expressions.items.properties.face.enum.length, 8);
});

test("a malformed scene is retried once, then reported; the author can retry, skip or stop", async () => {
  const o = outlineOf();
  // scene 2 fails twice; the author chooses Skip; the rest is written
  let n = 0;
  const answers = (body) => { n++; return n === 2 || n === 3 ? "{broken" : sceneAnswer(body); };
  const { ai, calls } = mockAI([answers]);
  const failures = [];
  const result = await writeStory({ outline: o, write: (x, i, d, s) => requestScene(ai, x, i, d, s), onFailure: async (f) => { failures.push(f); return "skip"; } });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].index, 1);
  assert.equal(failures[0].error.status, 502);
  assert.equal(calls.length, 7, "6 scenes + 1 retry");
  assert.equal(result.completed, 5);
  assert.equal(result.written[1], null);
  // Retry after the report
  n = 0;
  const again = mockAI([(body) => { n++; return n <= 2 ? "{broken" : sceneAnswer(body); }]);
  let asked = 0;
  const r2 = await writeStory({ outline: o, write: (x, i, d, s) => requestScene(again.ai, x, i, d, s), onFailure: async () => (asked++ ? "stop" : "retry") });
  assert.equal(asked, 1);
  assert.equal(r2.completed, 6);
  // Stop after the report
  const stop = mockAI(["{broken", "{broken"]);
  const r3 = await writeStory({ outline: o, write: (x, i, d, s) => requestScene(stop.ai, x, i, d, s), onFailure: async () => "stop" });
  assert.equal(r3.completed, 0);
  assert.equal(r3.stopped, true);
  assert.equal(stop.calls.length, 2);
});

// ------------------------------------------------------------ the project
test("a full mocked run makes a valid new project that is Up to date and draws every scene", async () => {
  const { ai, calls } = mockAI([goodOutline(), sceneAnswer]);
  const outline = await requestOutline(ai, brief);
  const progress = [];
  const result = await writeStory({ outline, write: (x, i, d, s) => requestScene(ai, x, i, d, s), onProgress: (p) => progress.push(`${p.n}/${p.total}`) });
  assert.equal(calls.length, 7, "1 + 6 requests, as the cost line says");
  assert.deepEqual(progress, ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"]);
  const p = buildStoryProject(outline, result.written);
  assert.deepEqual(validateProject(p, { restoreSuggestions: true }), p);
  assert.equal(p.title, "The Lamp at Gull Point");
  assert.equal(p.scenes.length, 6);
  assert.equal(p.personas.length, 4);
  assert.equal(p.nets.length, 3);
  assert.equal(mangaStatus(p).text, "Up to date with your draft");
  const beats = chapterBeats(p);
  for (const s of p.scenes) assert.ok(beats.some((b) => b.sceneId === s.id), `${s.title} has panels`);
  assert.ok(renderPages(p).length >= 1);
  assert.ok(renderPages(p).every((svg) => !/NaN|undefined/.test(svg)));
  // the setting description is on a Place card pinned to Setting
  const storm = p.scenes.find((s) => s.title === "The storm");
  assert.equal(storm.background, "rooftop");
  assert.deepEqual(storm.board.notes.map((n) => [n.kind, n.text, n.link.id]), [["place", "an old lighthouse on a cliff, stormy sea", "background"]]);
  assert.equal(p.scenes[3].expressions && Object.values(p.scenes[3].expressions)[0], "sad");
  assert.ok(p.scenes.every((s) => s.placements.length === s.cast.length));
});

test("stopping after 3 of 6 scenes keeps all 6: 3 written, 3 to write with their summaries", async () => {
  const { ai } = mockAI([sceneAnswer]);
  const outline = outlineOf();
  const stop = new AbortController();
  const result = await writeStory({ outline, signal: stop.signal, write: async (x, i, d, s) => { const out = await requestScene(ai, x, i, d, s); if (i === 2) stop.abort(); return out; } });
  assert.equal(result.completed, 3);
  assert.equal(result.stopped, true);
  const p = buildStoryProject(outline, result.written);
  assert.equal(p.scenes.length, 6);
  const [written, empty] = [p.scenes.slice(0, 3), p.scenes.slice(3)];
  assert.ok(written.every((s) => s.draft.trim()));
  assert.ok(empty.every((s) => !s.draft && !s.dialogue && !s.notes));
  assert.deepEqual(empty.map((s) => s.action), outline.scenes.slice(3).map((s) => s.summary));
  const beats = chapterBeats(p);
  for (const s of empty) {
    const placeholders = beats.filter((b) => b.sceneId === s.id);
    assert.equal(placeholders.length, Math.ceil(s.duration), `${s.title}: timeline-sized visual placeholders`);
    assert.ok(placeholders.every(beat => beat.visualOnly && !beat.text && !beat.dialogue.length));
    assert.equal(s.panels.length, Math.ceil(s.duration));
    assert.ok(s.panels.every(panel => !panel.caption && !panel.dialogue));
  }
  assert.equal(mangaStatus(p).text, "Up to date with your draft", "unwritten scenes are not out of sync");
  assert.deepEqual(unwrittenScenes(p).map((s) => s.title), outline.scenes.slice(3).map((s) => s.title));
});

test("Continue generating writes only the empty scenes, into a copy", async () => {
  const first = mockAI([sceneAnswer]);
  const outline = outlineOf();
  const stop = new AbortController();
  const partial = await writeStory({ outline, signal: stop.signal, write: async (x, i, d, s) => { const out = await requestScene(first.ai, x, i, d, s); if (i === 2) stop.abort(); return out; } });
  const saved = buildStoryProject(outline, partial.written);
  const before = copy(saved);
  const { ai, calls } = mockAI([sceneAnswer]);
  const next = await continueStory(ai, saved);
  assert.deepEqual(saved, before, "the saved project itself is not changed");
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map((c) => JSON.parse(c.input).scene.number), [4, 5, 6]);
  assert.match(JSON.parse(calls[0].input).previousScenes[2].endedWith, /grips the lamp/);
  assert.equal(next.completed, 3);
  for (let i = 0; i < 3; i++) assert.equal(next.project.scenes[i].draft, saved.scenes[i].draft, "written scenes are kept as they are");
  assert.ok(next.project.scenes.every((s) => s.draft.trim()));
  assert.equal(unwrittenScenes(next.project).length, 0);
  assert.equal(mangaStatus(next.project).text, "Up to date with your draft");
  for (const s of next.project.scenes) assert.ok(chapterBeats(next.project).some((b) => b.sceneId === s.id));
});

test("generating never modifies the open project", async () => {
  const open = buildStoryProject(outlineOf(), []);
  const before = copy(open);
  const { ai } = mockAI([goodOutline(), sceneAnswer]);
  const o = await requestOutline(ai, brief);
  const r = await writeStory({ outline: o, write: (x, i, d, s) => requestScene(ai, x, i, d, s) });
  const made = buildStoryProject(o, r.written);
  assert.notEqual(made, open);
  assert.deepEqual(open, before);
});

test("sceneRequest carries the outline, the net in force and the earlier scenes", () => {
  const o = outlineOf();
  const r = sceneRequest(o, 2, [{ draft: "A. B." }, { draft: "One. Two." }]);
  assert.equal(r.scene.number, 3);
  assert.equal(r.netInForce.label, "Allies against the storm");
  assert.deepEqual(r.previousScenes.map((x) => x.endedWith), ["B.", "Two."]);
  assert.equal(r.nextScene, o.scenes[3].summary);
  assert.equal(r.story.characters.length, 4);
});
