// Static demo of the Writing view: no server, offline rules, one project kept in
// this browser. The full app (npm start) adds the Studio, IndexedDB library and model.

import { figureOneProject, copy, validateProject } from "../model.js";
import { initializeSync } from "../sync.js";
import { mountWriting } from "./writing-view.js";

const KEY = "mangamation.demo.project.v1";
const $ = (id) => document.getElementById(id);
const load = () => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? validateProject(JSON.parse(raw), { restoreSuggestions: true }) : null;
  } catch {
    return null;
  }
};
let project = load() || figureOneProject();
initializeSync(project);
let history = [];
let future = [];
let timer = null;
function notify(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(timer);
  timer = setTimeout(() => el.classList.remove("show"), 4500);
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(project)); } catch { /* memory only */ } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function record(before) {
  initializeSync(project);
  history.push(before);
  if (history.length > 60) history.shift();
  future = [];
  save();
  render();
}
const api = {
  get project() { return project; },
  snapshot: () => copy(project),
  commit(fn, message) {
    const before = copy(project);
    try { fn(); } catch (error) { project = before; notify(error.message); render(); return false; }
    if (same(before, project)) { render(); return false; }
    record(before);
    if (message) notify(message);
    return true;
  },
  record(before) {
    if (same(before, project)) { render(); return false; }
    record(before);
    return true;
  },
  notify,
  openStudio() { notify("The Studio (scene boards, artwork, playback, PDF) is part of the full app: npm start."); },
  render: () => render(),
};
let view = null;
function render() {
  $("chapter").textContent = project.subtitle.split("·")[0].trim() || "Chapter 1";
  $("undo").disabled = !history.length;
  $("redo").disabled = !future.length;
  view?.update();
}
$("undo").addEventListener("click", () => { if (!history.length) return; future.push(copy(project)); project = history.pop(); save(); render(); });
$("redo").addEventListener("click", () => { if (!future.length) return; history.push(copy(project)); project = future.pop(); save(); render(); });
$("build").addEventListener("click", () => view?.buildManga());
$("reset").addEventListener("click", () => { api.commit(() => { project = figureOneProject(); initializeSync(project); }); notify("Back to the Figure 1 example. Undo restores your story."); });
document.addEventListener("keydown", (e) => {
  if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); $(e.shiftKey ? "redo" : "undo").click(); }
});
view = mountWriting($("writing-root"), api);
render();
