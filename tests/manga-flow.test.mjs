import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject, setRelation, copy } from "../src/model.js";
import { initializeSync, refreshChangedPanels, refreshPanels, mangaSource } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { mangaStatus, syncPending } from "../src/writing/writing-sync.js";
import { planWritingUpdate, planGraphUpdate, divergence } from "../src/writing/writing-plan.js";
import { renderPages } from "../src/writing/manga-render.js";

function fresh() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  for (const s of p.scenes) refreshPanels(p, s);
  return p;
}
const first = (p) => p.scenes.find((s) => s.draft.trim());
// what api.commit does around an edit: snapshot, change, then record(before)
function commit(p, fn) {
  const before = copy(p);
  fn(p);
  initializeSync(p);
  refreshChangedPanels(before, p);
  return before;
}

test("the manga follows a draft edit with no build step", () => {
  const p = fresh();
  const s = first(p);
  const word = "Quillfeather";
  assert.ok(!renderPages(p).join("").includes(word));
  commit(p, () => { s.draft += `\n\n${word} waits by the gate.`; });
  assert.ok(renderPages(p).join("").includes(word), "the new sentence is lettered without pressing anything");
});

test("scene.panels stay current inside the edit, and only for the scene it changed", () => {
  const p = fresh();
  const [a, b] = p.scenes.filter((s) => s.draft.trim());
  const untouched = copy(b.panels);
  const before = commit(p, () => { a.draft += "\n\nA lantern swings in the wind."; });
  assert.ok(a.panels.some((x) => x.caption.includes("lantern")), "the edited scene's panels include the new sentence");
  assert.equal(a.mangaSource, mangaSource(p, a));
  assert.deepEqual(b.panels, untouched, "other scenes keep their panels");
  // the snapshot the undo history keeps still has the old panels: undo restores them
  assert.ok(!before.scenes.find((s) => s.id === a.id).panels.some((x) => x.caption.includes("lantern")));
  // nothing more to do on a second pass: no second change, so no second undo step
  const again = copy(p);
  refreshChangedPanels(again, p);
  assert.deepEqual(p, again);
});

test("an old project that is only opened keeps its stored panels; an edit refreshes them", () => {
  const p = fresh();
  const s = first(p);
  s.panels[0].caption = "A caption saved by an older version";
  s.mangaSource = "older";
  const opened = copy(p);
  refreshChangedPanels(copy(p), p); // a commit that changed nothing about this scene
  assert.deepEqual(p.scenes, opened.scenes);
  commit(p, () => { s.notes = "Low angle."; });
  assert.notEqual(s.panels[0].caption, "A caption saved by an older version");
});

test("new scenes get panels in the edit that creates them", () => {
  const p = fresh();
  commit(p, () => { p.scenes.push({ ...copy(first(p)), id: "scene-new", panels: [], mangaSource: "" }); });
  const s = p.scenes.find((x) => x.id === "scene-new");
  assert.ok(s.panels.length > 0);
  assert.equal(s.mangaSource, mangaSource(p, s));
});

test("the status line counts what Sync has not reconciled, without changing the project", () => {
  const p = fresh();
  assert.deepEqual(mangaStatus(p), { pending: false, parts: [], text: "Up to date with your draft" });
  const s = first(p);
  s.draft += "\n\nMika laughs.\n\nThe bus is late.";
  const net = p.nets.find((n) => n.relations.length);
  const r = net.relations[0];
  setRelation(p, net, r.from, r.to, r.label === "Rivals" ? "Allies" : "Rivals");
  const before = JSON.stringify(p);
  const status = mangaStatus(p);
  assert.equal(JSON.stringify(p), before, "computing the counts changes nothing");
  assert.equal(status.pending, true);
  assert.equal(status.parts[0], "2 paragraphs aren’t in the graph yet");
  assert.match(status.parts[1], /^\d+ graph changes? (isn’t|aren’t) in the draft$/);
  assert.equal(status.text, status.parts.join(" · "));
  assert.equal(syncPending(p).paragraphs, 2);
});

// the badges, Sync (n) and the status line come from the same dry runs (writing-plan.js)
function everyCount(p) {
  const writing = planWritingUpdate(p), graph = planGraphUpdate(p);
  const plans = { writing, graph };
  const badges = [...divergence(p, plans).values()].reduce((n, d) => n + d.unsynced + d.pending, 0);
  return { badges, count: syncPending(p, plans).count, status: mangaStatus(p, plans).text, plans };
}

test("a comma edit and a deleted sentence leave the badges, Sync (n) and the status line at Up to date", () => {
  const p = fresh();
  assert.deepEqual((({ plans, ...x }) => x)(everyCount(p)), { badges: 0, count: 0, status: "Up to date with your draft" });
  // a comma (punctuation only)
  const s = p.scenes.find((x) => x.draft.split(/\n\s*\n/).length > 1);
  s.draft = s.draft.replace(".", ",");
  assert.notEqual(s.draft, s.sync.draft);
  assert.deepEqual((({ plans, ...x }) => x)(everyCount(p)), { badges: 0, count: 0, status: "Up to date with your draft" });
  // and a deleted sentence (paragraph)
  s.draft = s.draft.split(/\n\s*\n/).slice(1).join("\n\n");
  assert.deepEqual((({ plans, ...x }) => x)(everyCount(p)), { badges: 0, count: 0, status: "Up to date with your draft" });
  assert.equal(syncPending(p).writing, 1, "Sync would still record the edit as its new baseline");
  // a new sentence moves all three together
  s.draft += "\n\nA lantern swings over the gate.";
  const after = everyCount(p);
  assert.equal(after.badges, 1);
  assert.equal(after.count, 1);
  assert.equal(after.status, "1 paragraph isn’t in the graph yet");
});

test("working out the plans, badges, count and status line never changes the project", () => {
  const p = fresh();
  first(p).draft += "\n\nMika laughs.";
  const net = p.nets.find((n) => n.relations.length);
  const r = net.relations[0];
  setRelation(p, net, r.from, r.to, r.label === "Rivals" ? "Allies" : "Rivals");
  delete p.scenes[1].sync; // a scene never synced: the planners fill its baseline on a copy
  const before = JSON.stringify(p);
  const all = everyCount(p);
  syncPending(p);
  mangaStatus(p);
  assert.equal(JSON.stringify(p), before);
  assert.ok(all.count >= 2 && all.badges >= 2);
});

test("old-project artwork stays on its own wording, not on the sentence that replaced it", () => {
  const p = fresh();
  const s = first(p);
  const data = "data:image/png;base64,T0xEQVJU";
  p.assets = { ...(p.assets || {}), "asset-old": { name: "old.png", type: "image/png", data } };
  const sentence = s.panels[0].caption;
  s.panels[0].artwork = "asset-old";
  assert.ok(renderPages(p).join("").includes(data), "unchanged: the old art is shown");
  commit(p, () => { s.draft = s.draft.replace(sentence.trim(), "Somebody else entirely walks in."); });
  assert.ok(s.panels.some((x) => x.artwork === "asset-old"), "the art is kept in the project");
  assert.ok(!renderPages(p).join("").includes(data), "but not drawn on text it was not made for");
});

// ---------------------------------------------------------------- ✦ Draw with AI
import { artPlan } from "../src/writing/manga-render.js";
import { drawButton, drawQueue, drawEstimate, drawSummary } from "../src/writing/manga-ai-plan.js";
import { removeUnusedArtwork } from "../src/media.js";

const PNG = "data:image/png;base64,QUlBUlQ=";
/** Give these plan items AI art, as a finished drawing run would. */
function drawn(p, items) {
  p.assets ??= {};
  for (const x of items) {
    const id = "asset-ai-" + x.key;
    p.assets[id] = { name: "ai.png", type: "image/png", data: PNG };
    const s = p.scenes.find((q) => q.id === x.sceneId);
    s.mangaArt ??= {};
    s.mangaArt[x.key] = id;
  }
}

test("the button counts panels without AI art, and says when there are none", () => {
  const p = fresh();
  const plan = artPlan(p);
  assert.ok(plan.length > 3);
  assert.deepEqual(drawButton(plan), { ...drawButton(plan), label: `✦ Draw with AI (${plan.length})`, missing: plan.length, disabled: false });
  drawn(p, plan.slice(0, 2));
  const b = drawButton(artPlan(p));
  assert.equal(b.missing, plan.length - 2);
  assert.equal(b.label, `✦ Draw with AI (${plan.length - 2})`);
  drawn(p, plan);
  const done = drawButton(artPlan(p));
  assert.equal(done.label, "✦ Drawn with AI");
  assert.equal(done.disabled, true);
  assert.match(done.title, /Tap a panel to redraw it/);
  assert.equal(drawButton([]).disabled, true);
});

test("editing the text of a panel with AI art counts it again, and keeps its old picture", () => {
  const p = fresh();
  drawn(p, artPlan(p));
  assert.equal(drawButton(artPlan(p)).missing, 0);
  const target = artPlan(p).find((x) => p.scenes.find((s) => s.id === x.sceneId).draft.includes("."));
  const s = p.scenes.find((q) => q.id === target.sceneId);
  const kept = { ...s.mangaArt };
  // change one sentence of that scene
  const sentence = s.draft.split(/(?<=[.!?])\s+/)[0];
  commit(p, () => { s.draft = s.draft.replace(sentence, "A completely different sentence happens here."); });
  const after = artPlan(p);
  const missing = drawQueue(after);
  assert.ok(missing.length >= 1, "the edited panel needs drawing again");
  assert.ok(missing.every((x) => x.sceneId === s.id), "only panels of the edited scene");
  assert.equal(drawButton(after).label, `✦ Draw with AI (${missing.length})`);
  assert.deepEqual(s.mangaArt, kept, "the drawings stay in the project");
  removeUnusedArtwork(p);
  for (const id of Object.values(kept)) assert.ok(p.assets[id], "and survive the clean-up");
});

test("the default scope draws missing panels only; the options draw one scene or everything", () => {
  const p = fresh();
  const plan0 = artPlan(p);
  drawn(p, plan0.filter((_, i) => i % 2 === 0));
  const plan = artPlan(p);
  const queue = drawQueue(plan);
  assert.deepEqual(queue.map((x) => x.key), plan.filter((x) => !x.hasArt).map((x) => x.key));
  assert.equal(queue.length, plan0.filter((_, i) => i % 2 === 1).length);
  const sceneId = plan[0].sceneId;
  assert.ok(drawQueue(plan, "scene", sceneId).every((x) => x.sceneId === sceneId));
  assert.equal(drawQueue(plan, "all").length, plan.length);
});

test("the sheet says how many, who pays and roughly how long", () => {
  assert.equal(drawEstimate(1), "under a minute");
  assert.equal(drawEstimate(12), "about 8 min");
  assert.equal(drawEstimate(12, "low"), "about 4 min");
  assert.equal(drawEstimate(12, "high"), "about 15 min");
  assert.equal(drawSummary(12, "medium"), "Draw 12 panels · billed to your OpenAI account · about 8 min");
  assert.equal(drawSummary(1), "Draw 1 panel · billed to your OpenAI account · under a minute");
});

test("an old project's AI art is still shown after opening, and after an unrelated edit", () => {
  const p = fresh();
  const plan = artPlan(p);
  drawn(p, plan);
  const saved = copy(p);
  assert.equal(artPlan(saved).filter((x) => x.hasArt).length, plan.length);
  const other = saved.scenes.find((s) => s.id !== plan[0].sceneId) || saved.scenes[0];
  commit(saved, () => { other.title += " (renamed)"; });
  assert.equal(artPlan(saved).filter((x) => x.hasArt).length, plan.length);
  assert.ok(renderPages(saved).join("").includes(PNG));
});

// ---------------------------------------------------------------- the toolbar
test("the Drawings | AI art switch appears once a panel has AI art, and picks what is drawn", () => {
  const p = fresh();
  assert.equal(artPlan(p).some((x) => x.hasArt), false, "no AI art yet: no switch");
  drawn(p, artPlan(p).slice(0, 1));
  assert.equal(artPlan(p).some((x) => x.hasArt), true, "one drawing: the switch shows");
  assert.ok(renderPages(p, { art: true }).join("").includes(PNG), "AI art");
  assert.ok(!renderPages(p, { art: false }).join("").includes(PNG), "Drawings");
  // the switch is view state: the count on the button does not depend on it
  assert.equal(drawButton(artPlan(p)).missing, artPlan(p).length - 1);
});

test("deleting one sentence from a longer paragraph is silent too; changing one is not", () => {
  const p = fresh();
  const s = first(p);
  s.draft = "Rain falls on the gate. A arrives in the village and meets B at the well. The lanterns are lit.";
  s.sync.draft = s.draft;
  s.draft = "Rain falls on the gate. The lanterns are lit.";
  assert.deepEqual((({ plans, ...x }) => x)(everyCount(p)), { badges: 0, count: 0, status: "Up to date with your draft" });
  s.draft = "Rain falls on the gate. The lanterns are dark.";
  assert.equal(everyCount(p).status, "1 paragraph isn’t in the graph yet");
  s.draft = "The lanterns are lit. Rain falls on the gate.";
  assert.equal(everyCount(p).count, 1, "reordered sentences are read again");
});
