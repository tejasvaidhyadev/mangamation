// Interaction log for the planned study (proposal §4), restored from 6.6 with the
// same storage key and format: drafting time, accept/reject decisions, graph and
// text edits, and (6.8) Sync previews, divergence badges and Sync reviews. Stored
// in this browser only, never in projects; exported as JSON from the Help menu.

const KEY = "mangamation.study.log.v1";
const fresh = (participant = "", condition = "mangamation") => ({ session: "s-" + Date.now().toString(36), participant, condition, started: Date.now(), events: [] });
let log = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { return fresh(); } })();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(log)); } catch { /* in-memory only */ } };

export function logEvent(type, detail = {}) {
  log.events.push({ t: Date.now(), type, ...detail });
  if (log.events.length > 20000) log.events.splice(0, log.events.length - 20000);
  save();
}
export const studyLog = () => log;
export function startSession(participant, condition) { log = fresh(participant, condition); save(); }

export function summary(l = log) {
  const ev = l.events;
  const count = (...types) => ev.filter((e) => types.includes(e.type)).length;
  const edits = ev.filter((e) => ["text_edit", "graph_edit", "scene_added", "scene_edited", "suggestion_accepted", "proposal_confirmed", "chat_insert", "sync_applied", "sync_one_way"].includes(e.type));
  return {
    participant: l.participant || "—",
    condition: l.condition,
    drafting_minutes: edits.length ? +((edits.at(-1).t - edits[0].t) / 60000).toFixed(1) : 0,
    writing_suggestions_requested: count("suggest_requested"),
    graph_updates_requested: count("graph_update_requested"),
    regenerations: count("suggestion_regenerated", "chat_regenerate"),
    suggestions_accepted: count("suggestion_accepted"),
    suggestions_rejected: count("suggestion_rejected"),
    proposals_confirmed: count("proposal_confirmed"),
    proposals_discarded: count("proposal_discarded"),
    proposal_items_accepted: count("proposal_item_accepted"),
    proposal_items_rejected: count("proposal_item_rejected"),
    graph_edits: count("graph_edit"),
    text_edits: count("text_edit"),
    scenes_added: count("scene_added"),
    chat_prompts: count("chat_prompt"),
    manga_builds: count("manga_built"),
    previews_shown: count("preview_shown"),
    badge_clicks: count("badge_clicked"),
    syncs_opened: count("sync_opened"),
    syncs_applied: count("sync_applied"),
    arrows_applied: count("sync_one_way"),
    manga_tabs_opened: count("manga_tab_opened"),
    ai_draws_started: count("ai_draw_started"),
    stories_generate_started: count("story_generate_started"),
    outlines_regenerated: count("outline_regenerated"),
    outline_edits: count("outline_edited"),
    stories_written: count("story_written"),
    story_scenes_written: ev.filter((e) => e.type === "story_written").reduce((n, e) => n + (e.completed || 0), 0),
    story_runs_stopped: ev.filter((e) => e.type === "story_written" && e.stopped).length,
    story_generate_failures: count("story_generate_failed"),
  };
}
export function exportLog() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...log, summary: summary() }, null, 2)], { type: "application/json" }));
  a.download = `mangamation-study-${log.participant || "anon"}-${log.condition}-${log.session}.json`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
