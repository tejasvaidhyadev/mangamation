import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, exampleProject, newProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { graphChanges, addSuggestions, acceptSuggestion, unsyncedParagraphs, inferWithRules, buildProposal, ensureWriting, confirmProposal } from "../src/writing/writing-model.js";
import { scenePanelCount } from "../src/writing/panel-count.js";
import { chapterBeats, scenePacingSummary, renderPages, layoutPages, renderCover } from "../src/writing/manga-render.js";

import { mangaLetteringEntries } from "../src/writing/manga-lettering-display.js";
const authored = beats => [...new Set(beats.flatMap(beat => beat.segments || [beat]))].filter(beat => !beat.visualOnly);

function figureOneAfterFlow() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  setRelation(p, p.nets[1], "pa", "pb", "Allies");
  acceptSuggestion(p, addSuggestions(p, graphChanges(p))[0].id);
  const dep = p.scenes.find((s) => s.id === "departure");
  dep.draft += "\n\nOn the road, B is ambushed by D, a rival who has been following them since the village.";
  dep.notes += " D in shadow.";
  const paras = unsyncedParagraphs(p);
  p.writing.proposal = buildProposal(p, { paras, time: paras[0].time, inferred: inferWithRules(p, paras) });
  confirmProposal(p);
  return p;
}

test("beats follow the text, the visual note and the dialogue", () => {
  const p = figureOneAfterFlow();
  const beats = authored(chapterBeats(p));
  const d = p.personas.find((x) => x.name === "D").id;
  assert.deepEqual(beats.map((b) => b.kind), ["hands", "two", "establish", "establish", "reveal"], "explicit hands/two-shot and wide notes take priority over inferred framing");
  const talk = beats.find(beat => beat.dialogue.length);
  assert.deepEqual(talk.dialogue, [{ speakerId: "pb", text: "Thank you. Let’s go together.", lineIndex: 0 }]);
  assert.equal(beats[1].paraIndex, 1, "a paragraph beat knows which paragraph it shows");
  assert.equal(talk.emotions.pb, "smile");
  const reveal = beats.at(-1);
  assert.equal(reveal.newcomer, d);
  assert.equal(reveal.emotions[d], "menace");
  assert.equal(reveal.emotions.pb, "shock");
  assert.equal(reveal.shadow, true, "the visual note asks for D in shadow");
  assert.equal(beats[0].sceneTitle, "Village encounter");
});

test("pages read right to left by default, and the strip is one panel per row", () => {
  const p = figureOneProject();
  p.scenes.forEach(scene => { scene.duration = 3; });
  const layouts = layoutPages(chapterBeats(p), { rtl: true, personas: p.personas }), page = layouts[0];
  const cx = (c) => c.pts.reduce((s, q) => s + q[0], 0) / 4;
  const cy = (c) => c.pts.reduce((s, q) => s + q[1], 0) / 4;
  const [splash, first] = page.cells;
  assert.ok(splash.beat.kind === "hands", "the chapter splash respects the first authored shot");
  assert.equal(first.beat.kind, "two");
  const tierPage = layouts.findIndex(pg => pg.cells.some((cell, i) => i > 0 && Math.abs(cy(cell) - cy(pg.cells[i - 1])) < 10 && Math.abs(cx(cell) - cx(pg.cells[i - 1])) > 50));
  assert.ok(tierPage >= 0, "the fixture includes a shared tier after the splash");
  const tier = layouts[tierPage].cells, secondIndex = tier.findIndex((cell, i) => i > 0 && Math.abs(cy(cell) - cy(tier[i - 1])) < 10 && Math.abs(cx(cell) - cx(tier[i - 1])) > 50);
  assert.ok(cx(tier[secondIndex - 1]) > cx(tier[secondIndex]), "the first panel of a tier is on the right");
  const ltr = layoutPages(chapterBeats(p), { rtl: false, personas: p.personas })[tierPage].cells;
  assert.ok(cx(ltr[secondIndex - 1]) < cx(ltr[secondIndex]));
  const pages = renderPages(p);
  assert.ok(pages.length >= 1 && pages.every((s) => s.startsWith("<svg")));
  assert.match(pages.join(""), /THANK YOU/);
  const strip = renderPages(p, { layout: "strip" });
  assert.equal(strip.length, 2, "one strip per scene");
});

test("renders without errors for an older saved-project example, an empty story and odd input", () => {
  const ex = exampleProject();
  initializeSync(ex);
  assert.ok(renderPages(ex).length >= 1);
  assert.deepEqual(renderPages(newProject()), []);
  const p = figureOneProject();
  p.scenes[0].dialogue = "Nobody: <script>alert(1)</script>\nJust a line without a speaker";
  p.scenes[0].notes = "then , ; close-up of the moon";
  const svg = renderPages(p).join("");
  assert.ok(!svg.includes("<script>"), "text is escaped");
});

test("lettering is tagged for in-place editing, and the book has a cover", () => {
  const p = figureOneAfterFlow();
  const svg = renderPages(p).join("");
  assert.match(svg, /class="m-edit" data-edit="para" data-scene="departure"/, "unseen story facts remain editable; depicted actions do not need captions");
  assert.match(svg, /class="m-edit" data-edit="line" data-scene="village-encounter" data-index="0" data-speaker="pb"/);
  assert.doesNotMatch(svg, /class="m-edit" data-edit="title"/, "authoring scene names no longer clutter or spoil manga panels");
  assert.equal(p.scenes.find(scene => scene.id === "departure").title, "Departure", "scene metadata is retained for Stager editing");
  const cover = renderCover(p);
  assert.ok(cover.startsWith("<svg"));
  assert.match(cover, /FIGURE 1/);
  assert.match(cover, /data-edit="booktitle"/);
});

test("manga pages: quoted speech becomes balloons, pages use varied panels and stay on the page", async () => {
  const { splitSpeech, paginate, PAGE } = await import("../src/writing/manga-render.js");
  assert.deepEqual(splitSpeech("Ren takes her hand and rises slowly. “Thank you,” he says. For a moment, neither of them moves."), {
    quotes: ["Thank you."], rest: "Ren takes her hand and rises slowly. For a moment, neither of them moves.", who: "he",
  });
  assert.equal(splitSpeech("“So, the story begins again,” she says to the empty room.").rest, "", "the speech tag is not narration");
  assert.equal(splitSpeech("No one speaks."), null);
  const ex = exampleProject();
  initializeSync(ex);
  const beats = chapterBeats(ex);
  const said = beats.flatMap(b => mangaLetteringEntries(b)).filter(e => e.kind === "dialogue").map(e => [e.line.speakerId, e.text]);
  assert.deepEqual(said.slice(0, 3), [["aiko", "Are you waiting for someone?"], ["ren", "I thought I was."], ["ren", "Perhaps I was wrong."]], "speakers come from the dialogue lines and he/she");
  assert.equal(said.filter(([, t]) => t === "Are you waiting for someone?").length, 1, "a line in both the draft and the dialogue appears once");
  assert.ok(!beats.some((b) => /“|”/.test(b.text)), "no quoted speech is left in narration boxes");
  const pages = layoutPages(beats);
  assert.equal(pages.flatMap(page => page.cells).length, beats.length);
  assert.equal(paginate(beats).flatMap((x) => x.beats).length, beats.length, "every beat is on a page");
  const B = PAGE.bleed;
  for (const pg of pages) for (const c of pg.cells) for (const [x, y] of c.pts) assert.ok(x >= -B - 0.01 && x <= PAGE.w + B + 0.01 && y >= -B - 0.01 && y <= PAGE.h + B + 0.01);
  const counts = pages.map((pg) => pg.cells.length);
  assert.ok(pages.every(pg => pg.cells.every(c => Math.max(...c.pts.map(q => q[0])) > Math.min(...c.pts.map(q => q[0])))), "reflowed panels retain positive width");
  assert.ok(counts.every((n) => n >= 1 && n <= 7));
  const svg = renderPages(ex);
  assert.deepEqual(svg.scenes[0], ["gate"]);
  assert.match(svg.join(""), /data-edit="para" data-from="speech" data-scene="gate" data-index="2"/, "a balloon from the draft edits its paragraph");
});

test("duration groups sentences into panels; each caption still edits its own sentence", async () => {
  const { sentences, setSentence } = await import("../src/writing/writing-model.js");
  assert.deepEqual(sentences("“I thought I was.” He looks up. “Perhaps I was wrong.”"), ["“I thought I was.”", "He looks up.", "“Perhaps I was wrong.”"]);
  assert.deepEqual(sentences("Ren takes her hand. “Thank you,” he says."), ["Ren takes her hand.", "“Thank you,” he says."], "a speech tag stays with its quote");
  assert.deepEqual(sentences("He met J. R. Smith. Then he left!"), ["He met J. R. Smith.", "Then he left!"]);
  const ex = exampleProject();
  initializeSync(ex);
  const beats = chapterBeats(ex);
  assert.equal(beats.length, scenePacingSummary(ex).panels);
  const originalBeats = authored(beats);
  assert.ok(originalBeats.some((b) => b.kind === "ots" || (b.kind === "two" && b.variant === 2)), "some exchanges are drawn over the shoulder");
  assert.ok(new Set(originalBeats.filter((b) => b.kind === "two").map((b) => b.variant)).size > 1, "two-shots change composition");
  const gate = ex.scenes.find((s) => s.id === "gate");
  assert.ok(setSentence(ex, "gate", 0, 1, "Past it, the road winds away."));
  assert.equal(gate.draft.split("\n\n")[0], "The village gate stands half open. Past it, the road winds away.");
  assert.ok(setSentence(ex, "gate", 0, 1, ""));
  assert.equal(gate.draft.split("\n\n")[0], "The village gate stands half open.");
  assert.match(renderPages(ex).join(""), /data-edit="para" data-scene="gate" data-index="0" data-sentence="0"/);
});

test("AI artwork: panel keys, prompts that keep designs, art stored per scene and validated", async () => {
  const { beatKey, artPlan } = await import("../src/writing/manga-render.js");
  const { validateProject } = await import("../src/model.js");
  const { removeUnusedArtwork } = await import("../src/media.js");
  const ex = exampleProject();
  initializeSync(ex);
  const beats = chapterBeats(ex);
  assert.equal(beatKey(beats[0]), beatKey(chapterBeats(ex)[0]), "keys are stable");
  assert.notEqual(beatKey(beats[0]), beatKey({ ...beats[0], source: beats[0].source + " Changed." }), "changing the words changes the key");
  const plan = artPlan(ex);
  assert.equal(plan.length, beats.length, "one image per panel");
  assert.ok(plan.every((x) => /no speech balloons/.test(x.prompt) && /^(1536x1024|1024x1024|1024x1536)$/.test(x.size)));
  const withAiko = plan.find((x) => x.cast.includes("aiko"));
  assert.match(withAiko.prompt, /Aiko \(The restless explorer\): Short dark hair, a red scarf/, "each character's definition goes along");
  assert.ok(plan.every(x => ["1024x1536", "1536x1024", "1024x1024"].includes(x.size)), "image sizes support the reflowed panel geometry");
  // store art for the first panel
  ex.assets ??= {};
  ex.assets["asset-ai1"] = { name: "AI panel.webp", data: "data:image/webp;base64,AAAA" };
  const gate = ex.scenes.find((s) => s.id === plan[0].sceneId);
  gate.mangaArt = { [plan[0].key]: "asset-ai1", bogus: "asset-missing" };
  assert.match(renderPages(ex).join(""), /<image[^>]* href="data:image\/webp;base64,AAAA"/);
  assert.ok(!renderPages(ex, { art: false }).join("").includes("base64,AAAA"), "the built-in drawings can be shown instead");
  assert.equal(artPlan(ex)[0].hasArt, true);
  const v = validateProject(ex, { restoreSuggestions: true });
  assert.deepEqual(Object.keys(v.scenes.find((s) => s.id === gate.id).mangaArt), [plan[0].key], "art pointing at a missing image is dropped");
  removeUnusedArtwork(ex);
  assert.ok(ex.assets["asset-ai1"], "AI art is not removed as unused");
});

// ------------------------------------------------------------------ stager (feature/stager)
import { readFileSync } from "node:fs";
import { OLD_PROJECTS, renderDigest } from "./render-fixtures.mjs";
import { explainShots, parseShots, settingFor, settingReason } from "../src/writing/manga-render.js";

test("older projects adopt duration counts deterministically without changing their source writing", () => {
  for (const make of Object.values(OLD_PROJECTS)) {
    const p = make(), before = structuredClone(p);
    const beats = chapterBeats(p);
    for (const scene of p.scenes) assert.equal(beats.filter(beat => beat.sceneId === scene.id).length, scenePacingSummary(p, scene.id).panels);
    assert.deepEqual(renderDigest(p), renderDigest(p));
    assert.deepEqual(p, before, "planning and rendering never edit saved writing");
  }
});

test("the Visual note reads over-the-shoulder in all its spellings", () => {
  for (const t of ["over the shoulder", "Over-the-shoulder of B", "OTS on A"]) assert.equal(parseShots(t)[0].kind, "ots", t);
  // a piece read before keeps its meaning
  assert.equal(parseShots("over the shoulder close-up")[0].kind, "close");
});

test("explainShots marks what the panels ignore, and names the people in a shot", () => {
  const p = figureOneProject();
  const parts = explainShots("Low angle, close-up of B, then a two-shot in shadow; D in shadow", p);
  assert.deepEqual(parts.map((x) => [x.text, x.kind, x.shadow, x.understood]), [
    ["Low angle", null, false, false],
    ["close-up of B", "close", false, true],
    ["a two-shot in shadow", "two", true, true],
    ["D in shadow", null, true, true],
  ]);
  assert.deepEqual(parts[1].who, ["pb"]);
  // parseShots is explainShots without what was not understood
  assert.deepEqual(parseShots("Low angle, close-up of B").map((x) => x.kind), ["close"]);
});

test("an over-the-shoulder shot in the note becomes an over-the-shoulder panel, else a two-shot", () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  s.notes = "Over the shoulder of A";
  s.dialogue = "B: Where to?";
  const ots = chapterBeats(p).filter((b) => b.sceneId === "departure" && b.kind === "ots");
  assert.equal(ots.length, 1);
  assert.deepEqual(ots[0].cast, ["pb", "pa"], "the speaker faces the camera, A's shoulder in front");
  assert.equal(ots[0].dialogue[0].text, "Where to?");
  s.cast = ["pa"]; s.placements = [{ id: "pa", x: 50, y: 45, scale: 1 }]; s.dialogue = "";
  const alone = chapterBeats(p).filter((b) => b.sceneId === "departure");
  assert.ok(!alone.some((b) => b.kind === "ots"), "one person cannot be shot over a shoulder");
});

test("words pick the setting unless the scene locks it, and the reason is reported", () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure"); // forest; its note says "road … village"
  assert.equal(settingFor(s, ""), "road");
  assert.deepEqual(settingReason(s, ""), { setting: "road", word: "road", context: "road", from: "Visual note" });
  assert.equal(settingReason(s, "They cross the trees.").from, "Visual note", "the road pattern is checked first");
  assert.equal(settingReason({ ...s, notes: "" }, "A feels sympathy.").context, "sympathy", "a quirk of the old pattern is shown, not hidden");
  s.settingLocked = true;
  assert.equal(settingFor(s, "on the road"), "forest");
  assert.ok(chapterBeats(p).filter((b) => b.sceneId === "departure").every((b) => b.setting === "forest"));
});

test("a face chosen on the stage overrides the one read from the words, in panels and AI prompts", async () => {
  const { artPlan } = await import("../src/writing/manga-render.js");
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  s.dialogue = "B: Fine, thanks!";
  const before = chapterBeats(p).filter((b) => b.sceneId === "departure" && b.cast.includes("pb"));
  assert.ok(before.some((b) => b.emotions.pb !== "sad"), "the words alone don't make B sad");
  s.expressions = { pb: "sad" };
  const after = chapterBeats(p).filter((b) => b.sceneId === "departure" && b.cast.includes("pb"));
  assert.ok(after.length && after.every((b) => b.emotions.pb === "sad"));
  assert.deepEqual(after.map(b => [b.key, b.source, b.cast]), before.map(b => [b.key, b.source, b.cast]), "changing expression preserves panel identity, cast and source");
  const others = chapterBeats(p).filter((b) => b.sceneId !== "departure" && b.cast.includes("pb"));
  assert.ok(others.every((b) => b.emotions.pb !== "sad" || /sad|cry|tears/i.test(b.text)), "other scenes keep their own faces");
  const faces = /a calm expression|a gentle smile|a wide grin|an angry glare|a shocked face|a determined look|a cold, menacing smirk|a sad expression/;
  const prompts = artPlan(p).filter((x) => x.sceneId === "departure" && x.cast.includes("pb") && faces.test(x.prompt));
  assert.ok(prompts.length && prompts.every((x) => new RegExp(`B[^.]*a sad expression`).test(x.prompt)), "an AI prompt that describes faces asks for the chosen one");
  delete s.expressions;
  assert.deepEqual(renderDigest(p), renderDigest(figureOneProjectWithLine()), "Auto (no choice) renders as before");
  function figureOneProjectWithLine() { const q = figureOneProject(); q.scenes.find((x) => x.id === "departure").dialogue = "B: Fine, thanks!"; return q; }
});

test("lower on the stage is nearer the camera: it picks who is in front and whose shoulder we look over", async () => {
  const { artPlan, nearer, DEPTH_STEP } = await import("../src/writing/manga-render.js");
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  const place = (ya, yb) => { s.placements = [{ id: "pa", x: 60, y: ya, scale: 1 }, { id: "pb", x: 30, y: yb, scale: 1 }]; };
  place(50, 50 + DEPTH_STEP);
  assert.equal(nearer(s, "pa", "pb"), null, "a small difference doesn't count");
  assert.ok(chapterBeats(p).every((b) => !("front" in b)));
  place(30, 75);
  assert.equal(nearer(s, "pa", "pb"), "pb");
  const two = chapterBeats(p).filter((b) => b.sceneId === "departure" && b.cast.length === 2);
  assert.ok(two.length && two.every((b) => b.front === "pb"));
  assert.deepEqual(two[0].cast.slice().sort(), ["pa", "pb"], "left and right order is unchanged by depth");
  // over the shoulder: the nearer person's shoulder, whoever speaks
  s.notes = "Over the shoulder";
  s.dialogue = "A: Where to?";
  const ots = chapterBeats(p).find((b) => b.sceneId === "departure" && b.kind === "ots");
  assert.equal(ots.front, "pb");
  const prompt = artPlan(p).find((x) => x.key === ots.key || (x.sceneId === "departure" && /Over-the-shoulder/.test(x.prompt))).prompt;
  assert.match(prompt, /from behind B, looking at A/);
  place(75, 30);
  const flipped = artPlan(p).find((x) => x.sceneId === "departure" && /Over-the-shoulder/.test(x.prompt)).prompt;
  assert.match(flipped, /from behind A, looking at B/);
  // and the drawing changes with it
  place(30, 75); const near = renderPages(p, { art: false }).join("");
  place(75, 30); assert.notEqual(renderPages(p, { art: false }).join(""), near);
});

test("the stager's panel strip draws just this scene's panels, as the manga does, and changes with the scene", async () => {
  const { renderScenePanels } = await import("../src/writing/manga-render.js");
  const p = exampleProject();
  initializeSync(p);
  const before = JSON.stringify(p);
  for (const s of p.scenes) {
    const panels = renderScenePanels(p, s.id);
    const beats = chapterBeats(p).filter((b) => b.sceneId === s.id);
    assert.equal(panels.length, beats.length, `${s.id}: one thumbnail per panel`);
    assert.ok(panels.every((x, i) => x.label.startsWith(`Panel ${i + 1}: `) && x.svg.startsWith("<svg") && x.svg.includes(`aria-label="${x.label}"`)));
  }
  assert.equal(JSON.stringify(p), before, "drawing never changes the project");
  const gate = p.scenes[0];
  const n = renderScenePanels(p, gate.id).length;
  gate.dialogue += "\nRen: One more line!";
  assert.ok(renderScenePanels(p, gate.id).some((x) => x.svg.includes("ONE MORE") || x.svg.includes("One more")), "a new line shows up in the strip");
  assert.ok(renderScenePanels(p, gate.id).length >= n);
  assert.deepEqual(renderScenePanels(p, "no-such-scene"), []);
});

test("board images and notes pinned to a persona reach that persona's AI panels in the scene; unpinned ones don't", async () => {
  const { artPlan, referenceFor, pinnedTo } = await import("../src/writing/manga-render.js");
  const p = exampleProject();
  initializeSync(p);
  const plan0 = artPlan(p);
  // a panel whose main character was already in an earlier panel
  const item = plan0.find((x, i) => x.main && plan0.slice(0, i).some((y) => y.cast.includes(x.main)));
  const gate = p.scenes.find((s) => s.id === item.sceneId);
  const main = item.main, name = p.personas.find((x) => x.id === main).name;
  p.assets ??= {};
  p.assets["asset-earlier"] = { name: "AI.webp", data: "data:image/webp;base64,EARLIER" };
  p.assets["asset-pinned"] = { name: "ref.png", data: "data:image/png;base64,PINNED" };
  // an earlier AI panel of the same person is the reference …
  const earlier = plan0.find((x) => x.key !== item.key && x.cast.includes(main) && plan0.indexOf(x) < plan0.indexOf(item));
  p.scenes.find((s) => s.id === earlier.sceneId).mangaArt = { [earlier.key]: "asset-earlier" };
  assert.equal(referenceFor(p, artPlan(p), item), "data:image/webp;base64,EARLIER");
  // … unless an image is pinned to them on this scene's board
  gate.board = { pos: {}, notes: [], images: [{ id: "i1", asset: "asset-pinned", caption: "", x: 10, y: 10, link: { kind: "persona", id: main } }] };
  assert.equal(referenceFor(p, artPlan(p), item), "data:image/png;base64,PINNED");
  gate.board.images[0].link = { kind: "card", id: "action" };
  assert.equal(referenceFor(p, artPlan(p), item), "data:image/webp;base64,EARLIER", "pinned to a card: not used");
  // notes: a pinned note joins the persona's description in this scene's prompts only
  gate.board.notes = [
    { id: "n1", text: "Wears a torn sleeve after the fall.", x: 5, y: 5, color: "yellow", link: { kind: "persona", id: main } },
    { id: "n2", text: "SECRET private idea", x: 5, y: 5, color: "pink", link: null },
  ];
  const plan = artPlan(p);
  const here = plan.filter((x) => x.sceneId === gate.id && x.cast.includes(main));
  assert.ok(here.length && here.every((x) => x.prompt.includes(`- ${name}`) && x.prompt.includes("In this scene: Wears a torn sleeve after the fall.")));
  assert.ok(plan.filter((x) => x.sceneId !== gate.id).every((x) => !x.prompt.includes("torn sleeve")), "other scenes don't get it");
  assert.ok(plan.every((x) => !x.prompt.includes("SECRET")), "an unpinned note stays private");
  assert.deepEqual(pinnedTo(gate, main).notes, ["Wears a torn sleeve after the fall."]);
  assert.deepEqual(pinnedTo(undefined, main), { notes: [], images: [] });
});

// ---------------------------------------------------------------- typed board cards (stager space 2)
const fightProject = () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  s.draft = "A and B clash on the road.\n\nThey stop.\n\nA lunges at B.";
  return p;
};
const cardOn = (s, fields) => { s.board ??= { pos: {}, notes: [], images: [] }; s.board.notes ??= []; s.board.notes.push({ id: "n" + s.board.notes.length, text: "", x: 10, y: 10, color: "yellow", link: null, ...fields }); };

test("a Sound effect card letters the scene's action panels instead of the guess; without one nothing changes", () => {
  const p = fightProject();
  const s = p.scenes.find((x) => x.id === "departure");
  s.notes = ""; // This test exercises inferred action shots, without a competing camera note.
  const action = () => authored(chapterBeats(p)).filter((b) => b.sceneId === "departure" && b.kind === "action");
  const guessed = action().map((b) => b.sfx);
  assert.ok(guessed.length >= 2 && guessed.includes("SHHK!"), "the words give an action panel a guessed sound");
  const before = renderDigest(p);
  cardOn(s, { kind: "mood", text: "tense" });
  assert.deepEqual(renderDigest(p), before, "other cards change nothing");
  cardOn(s, { kind: "sfx", text: "KRAK!" });
  assert.deepEqual(action().map((b) => b.sfx), guessed.map(() => "KRAK!"));
  assert.ok(chapterBeats(p).filter((b) => b.kind !== "action" || b.sceneId !== "departure").every((b) => b.sfx !== "KRAK!"), "only this scene's action panels");
  cardOn(s, { kind: "sfx", text: "  BAM  " });
  assert.deepEqual(action().map((b) => b.sfx).slice(0, 2), ["KRAK!", "BAM"], "several sound cards take turns");
  assert.match(renderPages(p, { art: false }).join(""), /KRAK!/);
});

test("Prop and Outfit pinned to a persona and Place details reach the AI prompts; private kinds never do", async () => {
  const { artPlan, pinnedTo, placeDetails } = await import("../src/writing/manga-render.js");
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  cardOn(s, { kind: "prop", text: "a red umbrella", link: { kind: "persona", id: "pb" } });
  cardOn(s, { kind: "outfit", text: "a torn blazer", link: { kind: "persona", id: "pa" } });
  cardOn(s, { kind: "prop", text: "UNPINNED-PROP" });
  cardOn(s, { kind: "place", text: "paper lanterns over the road" });
  cardOn(s, { kind: "place", text: "lit windows", link: { kind: "card", id: "background" } });
  cardOn(s, { kind: "place", text: "PLACE-ON-A-PERSON", link: { kind: "persona", id: "pa" } });
  for (const k of ["mood", "quote", "link"]) cardOn(s, { kind: k, text: `SECRET-${k}`, link: { kind: "persona", id: "pb" } });
  cardOn(s, { kind: "sfx", text: "SFX-NOT-A-PROMPT" });
  assert.deepEqual(pinnedTo(s, "pb").notes, ["Prop: a red umbrella"]);
  assert.deepEqual(placeDetails(s), ["paper lanterns over the road", "lit windows"]);
  const plan = artPlan(p);
  const here = plan.filter((x) => x.sceneId === "departure");
  assert.ok(here.length);
  assert.ok(here.filter((x) => x.cast.includes("pb")).every((x) => /- B[^\n]*In this scene: Prop: a red umbrella/.test(x.prompt)));
  assert.ok(here.filter((x) => x.cast.includes("pa")).every((x) => /- A[^\n]*In this scene: Outfit: a torn blazer/.test(x.prompt)));
  assert.ok(here.every((x) => /Setting: [^\n]*Details: paper lanterns over the road lit windows/.test(x.prompt)));
  const all = plan.map((x) => x.prompt).join("\n");
  for (const secret of ["SECRET-mood", "SECRET-quote", "SECRET-link", "UNPINNED-PROP", "PLACE-ON-A-PERSON", "SFX-NOT-A-PROMPT"]) assert.ok(!all.includes(secret), `${secret} stays out of the prompts`);
  assert.ok(plan.filter((x) => x.sceneId !== "departure").every((x) => !/lanterns|umbrella|blazer/.test(x.prompt)), "other scenes are untouched");
});
