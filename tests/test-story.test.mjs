import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateProject, activeNet } from "../src/model.js";
import { chapterBeats, scenePacingSummary, renderPages, renderCover, artPlan, settingFor } from "../src/writing/manga-render.js";
import { mangaStatus } from "../src/writing/writing-sync.js";
import { aiRequestFor, backgroundPhoto } from "../src/writing/manga-ai-plan.js";
import { buildTestStory, STORY_FILE } from "../scripts/make-test-story.mjs";

// as Projects → Import project reads it
const load = () => validateProject(JSON.parse(readFileSync(STORY_FILE, "utf8")));

test("the test story file is what the script builds", () => {
  // (line endings may be CRLF in a Windows checkout)
  assert.equal(readFileSync(STORY_FILE, "utf8").replace(/\r\n/g, "\n"), JSON.stringify(buildTestStory(), null, 2) + "\n",
    "run node scripts/make-test-story.mjs after changing the story");
});

test("the test story validates, renders every page and is in sync", () => {
  const p = load();
  assert.equal(p.scenes.length, 6);
  assert.equal(p.personas.length, 4);
  assert.ok(p.personas.some((x) => /rival/i.test(x.role)), "one of them is a rival");
  const pages = renderPages(p);
  assert.ok(pages.length > 0, "the timeline creates manga pages");
  const beats = chapterBeats(p);
  for (const scene of p.scenes) {
    const summary = scenePacingSummary(p, scene.id);
    assert.equal(summary.baseline, Math.ceil(scene.duration));
    assert.equal(beats.filter(beat => beat.sceneId === scene.id).length, summary.baseline + summary.extra);
    assert.equal(summary.deleted, 0);
  }
  assert.equal((pages.join("").match(/data-beat="/g) || []).length, beats.length, "every timeline panel appears once in the book");
  assert.ok(pages.every((svg) => svg.startsWith("<svg") && !/NaN|undefined/.test(svg)));
  assert.ok(renderPages(p, { layout: "strip" }).length > 0);
  assert.ok(renderCover(p).startsWith("<svg"));
  assert.equal(mangaStatus(p).text, "Up to date with your draft");
});

test("the test story retains every authored shot, sound effect and feeling when passages share a panel", () => {
  const p = load();
  const beats = chapterBeats(p).flatMap(beat => beat.segments || [beat]).filter(beat => !beat.visualOnly);
  const kinds = new Set(beats.map((b) => b.kind));
  for (const k of ["establish", "two", "ots", "close", "hands", "action", "reveal", "away", "setting"])
    assert.ok(kinds.has(k), `a ${k} panel`);
  assert.ok(beats.some((b) => b.shadow), "a panel in shadow");
  assert.ok(beats.some((b) => b.kind === "reveal" && b.shadow && b.newcomer), "a newcomer in silhouette");
  const sfx = new Set(beats.map((b) => b.sfx).filter(Boolean));
  assert.ok(sfx.size >= 3, `sound effects: ${[...sfx]}`);
  assert.ok(beats.some((b) => b.dialogue.length), "speech balloons");
  const feelings = new Set(beats.flatMap((b) => Object.values(b.emotions)));
  for (const f of ["sad", "shock"]) assert.ok(feelings.has(f), `a ${f} face`);
  assert.ok(p.scenes.some((s) => s.expressions && Object.keys(s.expressions).length), "an expression override");
  // settings: village, forest, station, rooftop, city, and indoors
  const places = new Set(beats.map((b) => b.setting));
  for (const s of ["gate", "forest", "scenery:station", "scenery:rooftop", "scenery:city", "interior"]) assert.ok(places.has(s), s);
  assert.ok(p.scenes.every((s) => s.cast.length && s.placements.length === s.cast.length && s.dialogue.includes(":") && s.notes));
  assert.equal(settingFor(p.scenes[4], "Inside the teahouse room"), "interior");
});

test("the test story's nets go strangers → allies → betrayal → reconciliation", () => {
  const p = load();
  assert.ok(p.nets.length >= 3);
  const label = (t, a, b) => activeNet(p, t).relations.find((r) => [r.from, r.to].includes(a) && [r.from, r.to].includes(b))?.label;
  assert.equal(label(0, "hina", "toma"), "Strangers");
  assert.equal(label(4, "hina", "toma"), "Allies");
  assert.equal(label(8, "mei", "hina"), "Betrays");
  assert.equal(label(10, "hina", "mei"), "Friends");
});

test("the station's background photo slot is sent with the station's panels", () => {
  const p = load();
  const station = p.scenes.find((s) => s.id === "mountain-station");
  const photo = backgroundPhoto(p, station);
  assert.match(photo.data, /^data:image\/png;base64,/);
  const plan = artPlan(p);
  const mine = plan.filter((x) => x.sceneId === station.id);
  assert.equal(mine.length, chapterBeats(p).filter(beat => beat.sceneId === station.id).length, 'every actual continuation gets its setting reference');
  for (const item of mine) assert.equal(aiRequestFor(p, plan, item).references[0]?.data, photo.data);
  for (const item of plan.filter((x) => x.sceneId !== station.id))
    assert.ok(!aiRequestFor(p, plan, item).references.some((r) => r.role === "background"));
});
