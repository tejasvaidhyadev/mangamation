// Interaction log for the planned study (proposal §4): drafting time, how often
// authors regenerate, accept/reject decisions, graph and text edits. Stored in
// this browser only; exported as JSON from the Writing view's menu.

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
  const edits = ev.filter((e) => ["text_edit", "graph_edit", "scene_added", "scene_edited", "suggestion_accepted", "proposal_confirmed", "chat_insert"].includes(e.type));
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
