import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { visualIntent } from "../src/writing/manga-intent.js";
import { artPlan, chapterBeats, layoutPages, renderPages, mangaLetteringLanes, PAGE } from "../src/writing/manga-render.js";

test("clear visual direction is recognized without treating story details, negation or mixed moods as a style", () => {
  for (const [text, id] of [["Mood: quiet.", "quiet"], ["Keep the atmosphere suspenseful", "tense"], ["Romantic tone", "gentle"], ["dynamic", "energetic"], ["Keep the scene quiet", "quiet"], ["Style: dreamlike", "dreamlike"]])
    assert.equal(visualIntent(text)?.id, id);
  for (const text of ["A wears a warm coat in a quiet room", "Don't use a tense mood", "Avoid a romantic style", "Mood: tense and romantic", "Mood: quiet; Tone: urgent", "", 'Watercolor ink with blue accents', 'Keep Aiko still while the camera moves.', 'Use a warm coat for Aiko.', 'Aiko says "Keep the atmosphere quiet".', 'Mood: tense. Do not use a tense mood.', 'Aiko says "Wait. Mood: tense."', 'Make the panel show a warm coat.', 'Style Aiko in a warm coat.'])
    assert.equal(visualIntent(text), null, text);
});

function story() {
  const p = figureOneProject();
  p.scenes = [p.scenes[0]];
  Object.assign(p.scenes[0], { draft: 'A notices B. "You came," A says. "Of course," B replies.', duration: 3, dialogue: "", notes: "" });
  return p;
}

test("styling preserves exact panel identities, words, order, and source project", () => {
  const project = story(), baseline = chapterBeats(project), neutral = artPlan(project);
  assert.ok(neutral.every(item => !item.prompt.includes("Author's visual intent")), "undirected scenes retain their existing image prompts");
  project.scenes[0].notes = "Mood: quiet.";
  const original = structuredClone(project), styled = chapterBeats(project);
  assert.deepEqual(styled.map(({ intent, ...beat }) => beat), baseline);
  assert.ok(styled.every(beat => beat.intent === "quiet"));
  assert.ok(artPlan(project).every(item => item.prompt.includes("Author's visual intent: Quiet.")));
  const svg = renderPages(project, { rtl: false, art: false }).join("");
  assert.match(svg, /data-intent="quiet"/);
  assert.match(svg, /stroke-width="1.8"/);
  assert.deepEqual(project, original);
});

test("every intent retains safe lettering and panels exactly once", () => {
  for (const mood of ["quiet", "romantic", "tense", "dynamic", "dreamlike"]) {
    const p = story(); p.scenes[0].notes = `Mood: ${mood}.`;
    const beats = chapterBeats(p), pages = layoutPages(beats, { rtl: false, personas: p.personas });
    assert.deepEqual(pages.flatMap(page => page.cells.map(cell => cell.beat.key)), beats.map(beat => beat.key));
    for (const page of pages) for (const cell of page.cells) {
      const x0 = Math.max(cell.pts[0][0], cell.pts[3][0], PAGE.side), x1 = Math.min(cell.pts[1][0], cell.pts[2][0], PAGE.w - PAGE.side);
      const y0 = Math.max(cell.pts[0][1], cell.pts[1][1], PAGE.top), y1 = Math.min(cell.pts[2][1], cell.pts[3][1], PAGE.h - PAGE.bottom);
      const lanes = mangaLetteringLanes(cell.beat, x1 - x0, { height: y1 - y0, rtl: false, personas: p.personas });
      assert.ok(lanes.height <= .3 * (y1 - y0) + .01, `${mood} reserves art space`);
    }
  }
});
