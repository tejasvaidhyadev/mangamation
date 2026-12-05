// The "Generate a story with AI" sheet: premise → outline (the author reviews and
// edits it) → scenes written one at a time, with Stop. Nothing is sent before
// Generate outline, and nothing is saved before Write the story (or Save as a
// new story after Stop). The open story is never changed: the result is new.
import { el, modal } from "./writing-dom.js";
import { ai, refreshAIStatus, connectKey, aiOutline, aiScene, aiContinueStory } from "./writing-ai.js";
import {
  TONES, LIMITS, KNOWN_LABELS, costLine, checkBrief, renameCharacter, removeCharacter, recheck,
  writeStory, buildStoryProject, unwrittenScenes,
} from "../ai/story-generator.js";
import { backgrounds } from "../model.js";
import { logEvent } from "./study-log.js";

const PRESETS = backgrounds.filter((b) => b !== "blank");
const field = (label, control, hint) => el("label", { class: "w-field" }, el("span", {}, label), control, hint ? el("small", { class: "w-hint" }, hint) : null);
const errorText = (e) => (e?.status === 499 ? "Stopped." : e?.message || "Something went wrong.");

/** The key field, shown only when no key is connected; connect() uses what was typed. */
function keyField() {
  if (ai.configured) return { el: null, connect() {} };
  const input = el("input", { type: "password", placeholder: "sk-…", autocomplete: "off", spellcheck: "false", "aria-label": "OpenAI API key", minlength: 16, maxlength: 512 });
  return {
    el: el("label", { class: "w-art-key" }, el("span", {}, "Your OpenAI key (kept in this tab’s memory only, never in projects)"), input),
    connect() {
      if (ai.configured) return;
      if (!input.value.trim()) { input.focus(); throw new Error("Add your OpenAI key first."); }
      connectKey(input.value);
      input.value = "";
    },
  };
}

/**
 * Open the sheet. `onCreate(project)` receives the new project (it opens it as a
 * new story); `log(type, detail)` writes the study log.
 */
export function openStoryGenerator({ onCreate, log = logEvent } = {}) {
  let busy = null; // AbortController of the running request
  const box = el("div", { class: "w-art w-gen" });
  const dlg = modal(box, { label: "Generate a story with AI", className: "w-gen-modal", canClose: () => !busy, onClose: () => busy?.abort() });
  refreshAIStatus().catch(() => {});
  const show = (...kids) => { box.replaceChildren(...kids.filter(Boolean)); box.querySelector("textarea, input:not([type=hidden]), button.w-primary")?.focus(); };

  // ------------------------------------------------------------ 1. premise
  let brief = { premise: "", characters: 4, scenes: 6, tone: "adventure", constraints: "" };
  function premise(message = "") {
    const text = el("textarea", { rows: 4, maxlength: 2000, placeholder: "A few sentences: who, where, what goes wrong…" });
    text.value = brief.premise;
    const chars = el("input", { type: "number", min: LIMITS.characters[0], max: LIMITS.characters[1], value: brief.characters });
    const scenes = el("input", { type: "number", min: LIMITS.scenes[0], max: LIMITS.scenes[1], value: brief.scenes });
    const tone = el("select", {}, ...TONES.map((t) => el("option", { value: t, selected: t === brief.tone }, t[0].toUpperCase() + t.slice(1))));
    const extra = el("textarea", { rows: 2, maxlength: 1000, placeholder: "Optional: “set in a mountain village”, “include a betrayal”" });
    extra.value = brief.constraints;
    const cost = el("p", { class: "w-gen-cost", "aria-live": "polite" }, costLine(brief.scenes));
    scenes.addEventListener("input", () => { cost.textContent = costLine(scenes.value); });
    const key = keyField();
    const err = el("p", { class: "w-error", role: "alert", hidden: !message }, message);
    const go = el("button", { type: "button", class: "w-btn w-primary", onclick: () => {
      try {
        brief = checkBrief({ premise: text.value, characters: chars.value, scenes: scenes.value, tone: tone.value, constraints: extra.value });
        key.connect();
      } catch (e) { err.hidden = false; err.textContent = e.message; return; }
      log("story_generate_started", { characters: brief.characters, scenes: brief.scenes, tone: brief.tone });
      requestOutlineNow();
    } }, "Generate outline");
    show(
      el("h2", {}, "Generate a story with AI"),
      el("p", { class: "w-hint" }, "First an outline for you to check and edit, then the scenes, one at a time. The result opens as a new story; this one is not changed."),
      field("Premise", text),
      el("div", { class: "w-row" }, field("Characters", chars), field("Scenes", scenes), field("Tone", tone)),
      field("Constraints", extra),
      cost, key.el, err,
      el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Cancel"), go));
  }

  // ------------------------------------------------------------ waiting for a request
  function waiting(text) {
    show(el("h2", {}, "Generate a story with AI"),
      el("p", { class: "w-gen-status", role: "status", "aria-live": "polite" }, text),
      el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => busy?.abort() }, "Stop")));
  }
  async function requestOutlineNow(previous = null, change = "") {
    busy = new AbortController();
    waiting(previous ? "Rewriting the outline…" : "Writing the outline… (1 request)");
    try {
      const out = await aiOutline({ ...brief, ...(previous ? { previous, change } : {}) }, busy.signal);
      busy = null;
      outlineView(out);
    } catch (e) {
      busy = null;
      if (e?.status !== 499) log("story_generate_failed", { stage: "outline", status: e?.status || 0 });
      if (previous) outlineView(previous, errorText(e));
      else premise(errorText(e));
    }
  }

  // ------------------------------------------------------------ 2. outline
  // one outline_edited per kind of edit and pause (typing a name is one edit, not one per key)
  const editTimers = new Map();
  const edited = (what) => { clearTimeout(editTimers.get(what)); editTimers.set(what, setTimeout(() => { editTimers.delete(what); log("outline_edited", { what }); }, 800)); };
  function outlineView(o, message = "") {
    let outline = o;
    const err = el("p", { class: "w-error", role: "alert", hidden: !message }, message);
    const apply = (fn, what, focusSel) => {
      try { outline = fn(outline); edited(what); render(focusSel); }
      catch (e) { err.hidden = false; err.textContent = e.message; }
    };
    const body = el("div", { class: "w-gen-outline" });
    function render(focusSel) {
      err.hidden = !err.textContent;
      const title = el("input", { value: outline.title, maxlength: 200, "aria-label": "Story title", onchange: (e) => apply((x) => ({ ...x, title: e.target.value.trim() || x.title }), "title") });
      const people = outline.characters.map((c, i) => el("fieldset", { class: "w-gen-card" },
        el("legend", {}, c.rival ? "Rival" : `Character ${i + 1}`),
        el("div", { class: "w-row" },
          field("Name", el("input", { value: c.name, maxlength: 40, "data-gen": `name-${i}`, onchange: (e) => apply((x) => renameCharacter(x, c.name, e.target.value), "character", `[data-gen="name-${i}"]`) })),
          field("Role", el("input", { value: c.role, maxlength: 120, onchange: (e) => apply((x) => recheck({ ...x, characters: x.characters.map((y, k) => (k === i ? { ...y, role: e.target.value } : y)) }), "character") })),
          el("button", { type: "button", class: "w-icon-btn w-gen-x", "aria-label": `Remove ${c.name}`, title: `Remove ${c.name}`, onclick: () => apply((x) => removeCharacter(x, c.name), "character") }, "×")),
        field("Description", el("textarea", { rows: 2, maxlength: 600, onchange: (e) => apply((x) => recheck({ ...x, characters: x.characters.map((y, k) => (k === i ? { ...y, description: e.target.value } : y)) }), "character") }, c.description))));
      const addPerson = outline.characters.length < LIMITS.characters[1]
        ? el("button", { type: "button", class: "w-btn w-small", onclick: () => apply((x) => {
          let n = x.characters.length + 1; while (x.characters.some((c) => c.name === `Newcomer ${n}`)) n++;
          return recheck({ ...x, characters: [...x.characters, { name: `Newcomer ${n}`, role: "Companion", description: "", hair: "short", color: "blue", rival: false }] });
        }, "character", `[data-gen="name-${outline.characters.length}"]`) }, "+ Character") : null;
      const nets = outline.nets.map((n, k) => el("fieldset", { class: "w-gen-card" },
        el("legend", {}, `G${k + 1} · from t ${n.time}`),
        field("What changes", el("input", { value: n.label, maxlength: 120, onchange: (e) => apply((x) => recheck({ ...x, nets: x.nets.map((m, j) => (j === k ? { ...m, label: e.target.value } : m)) }), "net") })),
        n.relations.length ? el("ul", { class: "w-gen-rels" }, ...n.relations.map((r, j) => el("li", {},
          el("span", {}, `${r.from} → ${r.to}`),
          el("select", { "aria-label": `Relation from ${r.from} to ${r.to} in G${k + 1}`, onchange: (e) => apply((x) => recheck({ ...x, nets: x.nets.map((m, a) => (a === k ? { ...m, relations: m.relations.map((q, b) => (b === j ? { ...q, label: e.target.value } : q)) } : m)) }), "relation") },
            ...KNOWN_LABELS.map((l) => el("option", { value: l, selected: l === r.label }, l))),
          el("button", { type: "button", class: "w-icon-btn", "aria-label": `Remove the relation ${r.from} → ${r.to}`, onclick: () => apply((x) => recheck({ ...x, nets: x.nets.map((m, a) => (a === k ? { ...m, relations: m.relations.filter((_, b) => b !== j) } : m)) }), "relation") }, "×"))))
          : el("p", { class: "w-hint" }, "No relationships yet.")));
      const moveScene = (i, d) => apply((x) => { const s = [...x.scenes]; [s[i], s[i + d]] = [s[i + d], s[i]]; return recheck({ ...x, scenes: s }); }, "scene order", `[data-gen="up-${i + d}"]`);
      const setScene = (i, patch, what = "scene") => apply((x) => recheck({ ...x, scenes: x.scenes.map((s, k) => (k === i ? { ...s, ...patch(s) } : s)) }), what);
      const scenes = outline.scenes.map((s, i) => el("fieldset", { class: "w-gen-card w-gen-scene" },
        el("legend", {}, `Scene ${i + 1} · ${s.cast.join(", ")}`),
        el("div", { class: "w-row" },
          field("Title", el("input", { value: s.title, maxlength: 120, onchange: (e) => setScene(i, () => ({ title: e.target.value })) })),
          el("span", { class: "w-gen-moves" },
            el("button", { type: "button", class: "w-icon-btn", "data-gen": `up-${i}`, "aria-label": `Move scene ${i + 1} earlier`, disabled: i === 0, onclick: () => moveScene(i, -1) }, "↑"),
            el("button", { type: "button", class: "w-icon-btn", "aria-label": `Move scene ${i + 1} later`, disabled: i === outline.scenes.length - 1, onclick: () => moveScene(i, 1) }, "↓"),
            el("button", { type: "button", class: "w-icon-btn w-gen-x", "aria-label": `Remove scene ${i + 1}`, disabled: outline.scenes.length <= LIMITS.scenes[0], onclick: () => apply((x) => recheck({ ...x, scenes: x.scenes.filter((_, k) => k !== i) }), "scene") }, "×"))),
        field("What happens", el("textarea", { rows: 2, maxlength: 600, onchange: (e) => setScene(i, () => ({ summary: e.target.value })) }, s.summary)),
        el("div", { class: "w-row" },
          field("Setting", el("select", { onchange: (e) => setScene(i, (x) => ({ setting: { ...x.setting, preset: e.target.value } })) }, ...PRESETS.map((b) => el("option", { value: b, selected: b === s.setting.preset }, b)))),
          field("Place", el("input", { value: s.setting.description, maxlength: 300, placeholder: "e.g. an old lighthouse on a cliff", onchange: (e) => setScene(i, (x) => ({ setting: { ...x.setting, description: e.target.value } })) })))));
      const addScene = outline.scenes.length < LIMITS.scenes[1]
        ? el("button", { type: "button", class: "w-btn w-small", onclick: () => apply((x) => recheck({ ...x, scenes: [...x.scenes, { title: `Scene ${x.scenes.length + 1}`, duration: 2, cast: x.characters.slice(0, 2).map((c) => c.name), setting: { preset: "village", description: "" }, summary: "" }] }), "scene") }, "+ Scene") : null;
      body.replaceChildren(
        field("Title", title),
        el("h3", {}, "Characters"), ...people, addPerson,
        el("h3", {}, "Relationships over story time"), ...nets,
        el("h3", {}, "Scenes"), ...scenes, addScene);
      write.textContent = `Write the story (${outline.scenes.length} scenes)`;
      writeCost.textContent = `About ${outline.scenes.length} more text requests, one per scene · no images.`;
      if (focusSel) box.querySelector(focusSel)?.focus();
    }
    const change = el("textarea", { rows: 2, maxlength: 1000, placeholder: "Optional: what to change (“make the rival older”, “end at the harbour”)" });
    const regen = el("button", { type: "button", class: "w-btn", onclick: () => { log("outline_regenerated", { change: !!change.value.trim() }); requestOutlineNow(outline, change.value); } }, "Regenerate outline");
    const write = el("button", { type: "button", class: "w-btn w-primary", onclick: () => writing(outline) });
    const writeCost = el("p", { class: "w-gen-cost", "aria-live": "polite" });
    show(el("h2", {}, "Check the outline"),
      el("p", { class: "w-hint" }, "Rename, rewrite, reorder or remove anything. Nothing is saved until you write the story."),
      err, body,
      el("div", { class: "w-gen-regen" }, field("Regenerate", change), regen),
      writeCost,
      el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Cancel"), write));
    render();
    box.querySelector("h2")?.setAttribute("tabindex", "-1");
    box.querySelector("h2")?.focus();
  }

  // ------------------------------------------------------------ 3. writing
  function writing(outline, written = []) {
    busy = new AbortController();
    const status = el("p", { class: "w-gen-status", role: "status", "aria-live": "polite" }, "Starting…");
    const marks = outline.scenes.map((s, i) => el("li", { class: written[i] ? "done" : "" }, `${written[i] ? "✓" : "·"} ${s.title}`));
    const failure = el("div", { class: "w-gen-failure", hidden: true });
    const stop = el("button", { type: "button", class: "w-btn", onclick: () => { busy?.abort(); stop.disabled = true; status.textContent = "Stopping after this request…"; } }, "Stop");
    show(el("h2", {}, "Writing the story"), status, el("ol", { class: "w-gen-marks" }, ...marks), failure, el("div", { class: "w-row w-end" }, stop));
    stop.focus();
    const onFailure = ({ index, error }) => new Promise((resolve) => {
      log("story_generate_failed", { stage: "scene", scene: index + 1, status: error?.status || 0 });
      const pick = (choice) => () => { failure.hidden = true; failure.replaceChildren(); resolve(choice); };
      failure.hidden = false;
      failure.replaceChildren(
        el("p", { class: "w-error", role: "alert" }, `Scene ${index + 1} could not be written: ${errorText(error)}`),
        el("div", { class: "w-row" },
          el("button", { type: "button", class: "w-btn w-primary", onclick: pick("retry") }, "Retry scene"),
          el("button", { type: "button", class: "w-btn", onclick: pick("skip") }, "Skip it"),
          el("button", { type: "button", class: "w-btn", onclick: pick("stop") }, "Stop")));
      failure.querySelector("button")?.focus();
    });
    writeStory({
      outline, written, signal: busy.signal, onFailure,
      write: (o, i, done, signal) => aiScene(o, i, done, signal).then((x) => { marks[i].className = "done"; marks[i].textContent = `✓ ${o.scenes[i].title}`; return x; }),
      onProgress: ({ index, n, total }) => { status.textContent = `Writing scene ${index + 1} of ${outline.scenes.length}…${total < outline.scenes.length ? ` (${n} of ${total} left to write)` : ""}`; marks[index].textContent = `… ${outline.scenes[index].title}`; },
    }).then((result) => {
      busy = null;
      log("story_written", { completed: result.completed, total: result.total, stopped: result.stopped });
      if (!result.stopped) return finish(buildStoryProject(outline, result.written));
      stopped(outline, result);
    }).catch((e) => { busy = null; log("story_generate_failed", { stage: "scene", status: e?.status || 0 }); outlineView(outline, errorText(e)); });
  }
  function stopped(outline, result) {
    show(el("h2", {}, "Stopped"),
      el("p", { role: "status" }, `${result.completed} of ${result.total} scenes are written. Saving keeps all ${result.total} scenes: the others keep their title and What happens, with an empty draft to write yourself or with Continue generating.`),
      el("div", { class: "w-row w-end" },
        el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Discard"),
        el("button", { type: "button", class: "w-btn", onclick: () => writing(outline, result.written) }, "Continue"),
        el("button", { type: "button", class: "w-btn w-primary", onclick: () => finish(buildStoryProject(outline, result.written)) }, "Save as a new story")));
  }
  async function finish(project) {
    dlg.close();
    await onCreate?.(project);
  }

  premise();
  return dlg;
}

/**
 * Continue generating: write only the empty scenes of `project` (a copy is
 * changed, never the original). `onDone(next, result)` applies the new version.
 */
export function openContinueStory({ project, onDone, log = logEvent } = {}) {
  let busy = null;
  const todo = unwrittenScenes(project);
  const box = el("div", { class: "w-art w-gen" });
  const dlg = modal(box, { label: "Continue generating", className: "w-gen-modal", canClose: () => !busy, onClose: () => busy?.abort() });
  refreshAIStatus().catch(() => {});
  const key = keyField();
  const err = el("p", { class: "w-error", role: "alert", hidden: true });
  const status = el("p", { class: "w-gen-status", role: "status", "aria-live": "polite" });
  const failure = el("div", { class: "w-gen-failure", hidden: true });
  const go = el("button", { type: "button", class: "w-btn w-primary", onclick: run }, `Write ${todo.length} scene${todo.length === 1 ? "" : "s"}`);
  const stop = el("button", { type: "button", class: "w-btn", hidden: true, onclick: () => { busy?.abort(); stop.disabled = true; status.textContent = "Stopping after this request…"; } }, "Stop");
  box.replaceChildren(...[
    el("h2", {}, "Continue generating"),
    el("p", {}, `${todo.length} scene${todo.length === 1 ? " has" : "s have"} no draft yet: ${todo.map((s) => s.title).join(", ")}. Only these are written; the rest of your story is kept as it is.`),
    el("p", { class: "w-gen-cost" }, `About ${todo.length} text request${todo.length === 1 ? "" : "s"} to OpenAI with your key · no images. Retrying a scene adds one.`),
    key.el, status, failure, err,
    el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Cancel"), stop, go),
  ].filter(Boolean));
  go.focus();
  async function run() {
    try { key.connect(); } catch (e) { err.hidden = false; err.textContent = e.message; return; }
    err.hidden = true;
    busy = new AbortController();
    go.hidden = true; stop.hidden = false; stop.focus();
    log("story_generate_started", { characters: project.personas.length, scenes: todo.length, tone: "", continued: true });
    try {
      const result = await aiContinueStory(project, {
        signal: busy.signal,
        onProgress: ({ n, total, title }) => { status.textContent = `Writing scene ${n} of ${total}… (${title})`; },
        onFailure: ({ index, error }) => new Promise((resolve) => {
          log("story_generate_failed", { stage: "scene", scene: index + 1, status: error?.status || 0 });
          const pick = (c) => () => { failure.hidden = true; resolve(c); };
          failure.hidden = false;
          failure.replaceChildren(el("p", { class: "w-error", role: "alert" }, `Scene ${index + 1} could not be written: ${errorText(error)}`),
            el("div", { class: "w-row" }, el("button", { type: "button", class: "w-btn w-primary", onclick: pick("retry") }, "Retry scene"),
              el("button", { type: "button", class: "w-btn", onclick: pick("skip") }, "Skip it"), el("button", { type: "button", class: "w-btn", onclick: pick("stop") }, "Stop")));
          failure.querySelector("button")?.focus();
        }),
      });
      busy = null;
      log("story_written", { completed: result.completed, total: result.total, stopped: result.stopped, continued: true });
      dlg.close();
      if (result.completed) onDone?.(result.project, result);
    } catch (e) {
      busy = null;
      log("story_generate_failed", { stage: "scene", status: e?.status || 0 });
      go.hidden = false; stop.hidden = true; stop.disabled = false;
      err.hidden = false; err.textContent = errorText(e);
    }
  }
  return dlg;
}
