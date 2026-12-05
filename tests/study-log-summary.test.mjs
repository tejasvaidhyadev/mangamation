import test from "node:test";
import assert from "node:assert/strict";
import { summary } from "../src/writing/study-log.js";

test("the study log summary counts the story generator events", () => {
  const ev = (type, extra = {}) => ({ t: 1, type, ...extra });
  const s = summary({ session: "s", condition: "mangamation", events: [
    ev("story_generate_started", { characters: 4, scenes: 6, tone: "mystery" }),
    ev("outline_edited", { what: "character" }), ev("outline_edited", { what: "scene order" }),
    ev("outline_regenerated", { change: true }),
    ev("story_generate_failed", { stage: "scene", scene: 2, status: 502 }),
    ev("story_written", { completed: 3, total: 6, stopped: true }),
    ev("story_written", { completed: 3, total: 3, stopped: false, continued: true }),
    ev("manga_tab_opened", { status: "Up to date with your draft", scenes: 6 }),
    ev("ai_draw_started", { count: 1, scope: "panel" }),
  ] });
  assert.equal(s.stories_generate_started, 1);
  assert.equal(s.outline_edits, 2);
  assert.equal(s.outlines_regenerated, 1);
  assert.equal(s.story_generate_failures, 1);
  assert.equal(s.stories_written, 2);
  assert.equal(s.story_scenes_written, 6);
  assert.equal(s.story_runs_stopped, 1);
  assert.equal(s.manga_tabs_opened, 1);
  assert.equal(s.ai_draws_started, 1);
});
