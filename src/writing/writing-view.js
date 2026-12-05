// The Writing view (proposal Figure 1): relation net and story timeline on the
// left, the chapter draft and notes on the right. One Sync action reviews both
// directions together; legacy inline suggestions/proposals remain readable.
// The app supplies its project, undo history and browser storage through `api`.

import { el, icon, ICONS, popover, closePopover, modal } from "./writing-dom.js";
import { activeNet, netAt, setRelation, reconcileScenes } from "../model.js";
import {
  ensureWriting, acceptSuggestion, rejectSuggestion, regenerateText,
  paragraphs, isMutual, proposalSummary, confirmProposal, discardProposal,
  setItemStatus, newPersona, netName, netsByTime, sceneAt, scenesByTime, round1,
  contextFor, pruneWriting, sceneEnd, setParagraph, setSentence, setDialogueLine, setSceneTitle, newSceneAt, renamePersona,
} from "./writing-model.js";
import { escapeRe } from "./writing-rules.js";
import { createNetView } from "./writing-net.js";
import { createTimeline } from "./writing-timeline.js";
import { createDraft } from "./writing-draft.js";
import { createBoard } from "./writing-board.js";
import { loadLayout, saveLayout, makeSplitter } from "./writing-split.js";
import { createArtTools } from "./manga-ai-art.js";
import { ai, refreshAIStatus, useAI, setAIEnabled, connectKey, forgetKey, onAIChange, aiSuggest, aiInfer } from "./writing-ai.js";
import { prepareSync, applySyncPlan, syncPending, syncFingerprint, mangaStatus } from "./writing-sync.js";
import { planWritingUpdate, planGraphUpdate, divergence, previewSummary } from "./writing-plan.js";
import { logEvent, exportLog } from "./study-log.js";

export function mountWriting(root, api) {
  const st = { playhead: 0, tab: "writing", tool: "select", selection: null, connectFrom: null, pan: {}, sceneId: null, busy: {}, focusKey: null, leftMode: "net", sketching: false, linkFrom: null, rightSceneId: null };
  const w = { api, st, act: {} };
  const act = w.act;
  let destroyed = false;
  let syncDialog = null;
  const p0 = api.project;
  st.sceneId = scenesByTime(p0)[0]?.id || null;
  st.playhead = scenesByTime(p0)[0]?.start ?? 0;
  st.rightSceneId = st.sceneId; // each pane keeps its own selected scene

  // ---------------------------------------------------------------- helpers for components
  w.viewedNet = () => activeNet(api.project, st.playhead);
  w.currentScene = () => api.project.scenes.find((s) => s.id === st.sceneId) || sceneAt(api.project, st.playhead) || scenesByTime(api.project)[0] || null;
  /** The scene selected on the right (draft paragraph, scene heading or manga page). */
  w.rightScene = () => api.project.scenes.find((s) => s.id === st.rightSceneId) || w.currentScene();
  w.setRightScene = (id) => {
    if (!id || st.rightSceneId === id) return;
    st.rightSceneId = id;
    draft.render();
  };
  w.log = (type, detail) => logEvent(type, detail);
  // Dry runs of Sync (writing-plan.js) for the preview, badges and button count.
  // Recomputed on every refresh, and 300 ms after typing stops.
  let planTimer = null;
  function recomputePlans() {
    clearTimeout(planTimer);
    planTimer = null;
    const p = api.project;
    const writing = planWritingUpdate(p), graph = planGraphUpdate(p);
    w.plans = { writing, graph, div: divergence(p, { writing, graph }), pending: syncPending(p, { writing, graph }) };
  }
  recomputePlans();

  w.selectScene = (id, { keepPlayhead = false } = {}) => {
    const s = api.project.scenes.find((x) => x.id === id);
    if (!s) return;
    st.sceneId = id;
    if (!keepPlayhead) st.playhead = s.start;
    refresh();
  };

  // ---------------------------------------------------------------- layout
  const art = createArtTools(w);
  w.artButton = art.button;
  w.artHasAny = art.hasAny;
  w.panelMenu = art.panelMenu;
  const netView = createNetView(w);
  const board = createBoard(w);
  const timeline = createTimeline(w);
  const draft = createDraft(w);
  const anchored = (event, open) => {
    const r = event.currentTarget.getBoundingClientRect();
    open(r.left + r.width / 2, r.bottom);
  };
  const aiChip = el("button", { type: "button", class: "w-ai-chip", title: "OpenAI settings · without a key, Sync uses offline rules", onclick: (e) => anchored(e, aiMenu) });
  const menuBtn = el("button", { type: "button", class: "w-help-btn", onclick: (e) => anchored(e, helpMenu) }, "Help");
  const syncTip = el("div", { class: "w-sync-tip", id: `w-sync-tip-${Math.random().toString(36).slice(2, 8)}`, role: "tooltip", hidden: true });
  const syncBtn = el("button", { type: "button", class: "w-btn w-sync-btn", "aria-describedby": syncTip.id, onclick: () => previewClick() });
  const syncStatus = el("span", { class: "w-sync-status", role: "status", "aria-live": "polite" });
  const syncBar = el("div", { class: "w-workspace-bar" },
    el("div", { class: "w-sync-group", role: "group", "aria-label": "Sync graph and writing" },
      syncBtn, syncStatus, syncTip),
    el("div", { class: "w-workspace-options", role: "group", "aria-label": "Writing assistance" }, aiChip, menuBtn));
  // The arrows between the panes carry the selected scene across (as in 6.6):
  // → shows the left scene in the draft or manga, ← shows the right scene on the stager.
  const gutter = el("div", { class: "w-gutter" },
    el("button", { type: "button", class: "w-gutter-btn", title: "Show the scene selected on the left in the draft or manga", "aria-label": "Show the left scene on the right", onclick: () => act.showRight() }, icon(ICONS.right, 16)),
    el("button", { type: "button", class: "w-gutter-btn", title: "Show the scene selected on the right on the stager", "aria-label": "Show the right scene on the left", onclick: () => act.showLeft() }, icon(ICONS.left, 16)));
  const hsplit = el("div", { class: "w-hsplit" }, el("span", { class: "w-grip" }));
  // focus mode: a slim row of scene buttons stands in for the timeline
  const sceneStrip = el("nav", { class: "w-focus-scenes", "aria-label": "Scenes" });
  const leftCol = el("div", { class: "w-left" }, netView.el, board.el, hsplit, timeline.el, sceneStrip);
  const main = el("div", { class: "w-main" }, leftCol, gutter, el("div", { class: "w-right" }, draft.el));
  st.pane = "graph";
  const paneNav = el("nav", { class: "w-pane-nav", "aria-label": "Workspace panes" });
  const showPane = (pane) => {
    st.pane = pane;
    root.dataset.pane = pane;
    for (const button of paneNav.children) button.setAttribute("aria-pressed", String(button.dataset.pane === pane));
  };
  for (const [pane, label] of [["graph", "Graph & scenes"], ["writing", "Writing & manga"]]) {
    paneNav.append(el("button", { type: "button", "data-pane": pane, onclick: () => showPane(pane) }, label));
  }
  root.replaceChildren(syncBar, paneNav, main, netView.datalist);
  showPane("graph");

  // ---------------------------------------------------------------- resizable panes
  const lay = loadLayout();
  const narrow = window.matchMedia("(max-width: 700px)");
  const stacked = () => narrow.matches;
  act.focusDocument = (on) => {
    st.documentFocus = !!on;
    main.classList.toggle("w-document-focus", st.documentFocus);
    draft.focusButton.textContent = on ? "Split view" : "Focus";
    draft.focusButton.title = on ? "Show the graph and timeline (Esc)" : "Hide the graph and timeline";
  };
  const onNarrow = () => {
    if (stacked() && st.documentFocus) {
      showPane("writing");
      act.focusDocument(false);
    }
  };
  narrow.addEventListener("change", onNarrow);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function applyLayout() {
    main.classList.toggle("sized", !!lay.split);
    if (lay.split) { main.style.setProperty("--w-l", `${lay.split}fr`); main.style.setProperty("--w-r", `${1 - lay.split}fr`); }
    leftCol.classList.toggle("sized", !!lay.top);
    if (lay.top) leftCol.style.setProperty("--w-top", `${lay.top}px`);
    draft.foot.classList.toggle("sized", !!lay.notes);
    if (lay.notes) draft.foot.style.setProperty("--w-notes", `${lay.notes}px`);
  }
  const topPane = () => (st.leftMode === "stager" ? board.el : netView.el);
  makeSplitter(gutter, {
    axis: "x", label: "Resize the left and right panes",
    get: () => leftCol.getBoundingClientRect().width,
    set: (px) => {
      if (stacked()) return;
      const total = main.clientWidth - 20 - gutter.offsetWidth;
      lay.split = Math.round((clamp(px, 300, total - 300) / total) * 1000) / 1000;
      applyLayout();
    },
    reset: () => { delete lay.split; applyLayout(); },
    done: () => { saveLayout(lay); },
  });
  makeSplitter(hsplit, {
    axis: "y", label: "Resize the relation net or stager and the timeline",
    get: () => topPane().getBoundingClientRect().height,
    set: (px) => {
      const max = leftCol.clientHeight - hsplit.offsetHeight - 120;
      lay.top = Math.round(clamp(px, 200, max));
      applyLayout();
    },
    reset: () => { delete lay.top; applyLayout(); },
    done: () => { saveLayout(lay); },
  });
  makeSplitter(draft.notesSplit, {
    axis: "y", sign: -1, label: "Resize the draft and its notes",
    get: () => draft.foot.getBoundingClientRect().height,
    set: (px) => {
      const pane = draft.foot.parentElement.clientHeight;
      lay.notes = Math.round(clamp(px, 64, Math.max(80, pane - 140)));
      applyLayout();
    },
    reset: () => { delete lay.notes; applyLayout(); },
    done: () => { saveLayout(lay); },
  });
  applyLayout();

  function refreshSync() {
    const { pending, writing, graph } = w.plans;
    const busy = !!st.busy.sync;
    // Total = graph changes to write + paragraphs to read (the badges' units).
    const total = writing.length + graph.passages.length;
    syncBtn.replaceChildren(icon(ICONS.regen, 16), busy ? "Syncing…" : total ? `Sync (${total})` : "Sync");
    syncBtn.classList.toggle("w-ready", !!pending.count);
    syncBtn.disabled = busy;
    syncBtn.setAttribute("aria-busy", String(busy));
    // Stays focusable when there is nothing to do; act.sync then says so.
    syncBtn.setAttribute("aria-disabled", String(!pending.count && !busy));
    syncStatus.textContent = busy ? "Checking writing and graph…" :
      pending.graph && pending.paragraphs ? "Writing and graph changed" :
      pending.graph ? "Graph changed" : pending.paragraphs ? "Writing changed" : "Up to date";
    renderTip();
  }

  // ---------------------------------------------------------------- Sync preview (feedforward)
  // Hover, keyboard focus or a long press on Sync shows what it will do: where
  // graph changes will be written (↻ rewrite / + insert) and which yellow
  // paragraphs it will read, on the timeline and in the draft, plus a summary.
  function buildPreview(trigger) {
    const { writing, graph } = w.plans;
    const key = (sceneId, index) => `${sceneId}:${index}`;
    const pv = { trigger, marks: new Map(), rewrites: new Map(), reads: new Set(), readScenes: new Set(), writeScenes: new Set(), nets: new Set() };
    for (const item of writing) {
      pv.nets.add(item.netId);
      for (const t of item.targets) {
        if (t.kind === "keep") continue;
        pv.writeScenes.add(t.sceneId);
        if (t.kind === "insert") {
          const list = pv.marks.get(t.sceneId) || [];
          list.push({ before: t.before, label: item.label });
          pv.marks.set(t.sceneId, list);
        } else {
          const k = key(t.sceneId, t.index);
          pv.rewrites.set(k, [...(pv.rewrites.get(k) || []), { sentence: t.sentence, label: item.label, kind: t.kind }]);
        }
      }
    }
    for (const s of graph.scenes) {
      pv.readScenes.add(s.sceneId);
      for (const x of s.paragraphs) pv.reads.add(key(s.sceneId, x.index));
    }
    return pv;
  }
  function renderTip() {
    syncTip.hidden = !st.preview;
    const summary = previewSummary(api.project, w.plans, { ai: useAI() });
    syncTip.replaceChildren(...(summary.inSync
      ? [el("div", {}, w.plans.pending.count ? "Nothing new to write or read" : "Graph and text are in sync")]
      : [...summary.lines.map((t) => el("div", {}, t)), ...summary.extra.map((t) => el("div", { class: "w-sync-tip-note" }, t))]));
  }
  let pressTimer = null, pressed = false, touching = false;
  function showPreview(trigger) {
    if (st.busy.sync || destroyed || syncDialog) return;
    if (st.preview?.trigger === trigger) return;
    const first = !st.preview;
    recomputePlans();
    st.preview = buildPreview(trigger);
    timeline.render();
    draft.render();
    refreshSync();
    if (first) {
      const { writing, graph } = w.plans;
      const n = (k) => writing.filter((x) => x.kind === k).length;
      w.log("preview_shown", { action: "sync", trigger, rewrites: n("rewrite"), inserts: n("insert"), removals: n("remove"),
        graphChanges: writing.length, paragraphs: graph.passages.length, scenes: graph.scenes.length, inSync: !w.plans.pending.count, ai: useAI() });
    }
  }
  function hidePreview() {
    clearTimeout(pressTimer);
    if (!st.preview) return;
    st.preview = null;
    syncTip.hidden = true;
    timeline.render();
    draft.render();
  }
  function previewClick() {
    if (pressed) { pressed = false; return; } // the release that ends a long press only shows the preview
    hidePreview();
    act.sync();
  }
  syncBtn.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") showPreview("hover"); });
  syncBtn.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hidePreview(); clearTimeout(pressTimer); });
  syncBtn.addEventListener("focus", () => { if (syncBtn.matches(":focus-visible")) showPreview("focus"); });
  syncBtn.addEventListener("blur", hidePreview);
  syncBtn.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.preview) { e.stopPropagation(); hidePreview(); } });
  syncBtn.addEventListener("pointerdown", (e) => {
    touching = e.pointerType !== "mouse";
    if (!touching) return;
    pressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => { pressed = true; showPreview("long-press"); }, 450);
  });
  for (const type of ["pointerup", "pointercancel"]) syncBtn.addEventListener(type, () => clearTimeout(pressTimer));
  syncBtn.addEventListener("contextmenu", (e) => { if (touching) e.preventDefault(); }); // a long press is the preview
  // After a long press the preview stays until the next tap elsewhere.
  const onOutside = (e) => { if (st.preview?.trigger === "long-press" && !syncBtn.contains(e.target)) { pressed = false; hidePreview(); } };
  document.addEventListener("pointerdown", onOutside, true);

  // ---------------------------------------------------------------- divergence badges
  // ✎ n on a scene bar: paragraphs not yet in the graph; ◆ n: graph changes not yet
  // written into the scene. Each tap shows the next one in the draft.
  act.badge = (sceneId, type) => {
    const d = w.plans.div.get(sceneId);
    const items = (type === "text" ? d?.unsyncedItems : d?.pendingItems) || [];
    if (!items.length) return;
    const same = st.badgeCycle?.sceneId === sceneId && st.badgeCycle.type === type;
    const i = same ? (st.badgeCycle.i + 1) % items.length : 0;
    st.badgeCycle = { sceneId, type, i };
    w.log("badge_clicked", { scene: sceneId, badge: type === "text" ? "unsynced" : "pending", item: i, of: items.length });
    const s = api.project.scenes.find((x) => x.id === sceneId);
    st.sceneId = sceneId;
    st.rightSceneId = sceneId;
    st.playhead = s.start;
    st.tab = "writing";
    refresh();
    if (stacked()) showPane("writing");
    draft.showParagraph(sceneId, items[i].index);
    const of = items.length > 1 ? ` (${i + 1} of ${items.length})` : "";
    api.notify(type === "text"
      ? `Not yet in the graph${of}: Sync will read this paragraph.`
      : `${items[i].label}${of}: Sync will write it ${items[i].index === null ? "at the end of" : "here in"} “${s.title}”.`);
  };

  function refresh() {
    recomputePlans();
    if (st.preview) st.preview = buildPreview(st.preview.trigger);
    const staging = st.leftMode === "stager";
    if (st.focus && !staging) st.focus = false;
    main.classList.toggle("w-focus", !!st.focus);
    root.classList.toggle("w-focusing", !!st.focus);
    if (st.focus) renderSceneStrip();
    netView.el.hidden = staging;
    board.el.hidden = !staging;
    if (staging) board.render(); else netView.render();
    timeline.render();
    draft.render();
    aiChip.textContent = useAI() ? "OpenAI" : ai.configured ? "OpenAI paused" : "AI settings";
    aiChip.classList.toggle("on", useAI());
    refreshSync();
  }
  w.refresh = refresh;
  w.refreshCounts = () => {
    if (st.leftMode === "net") netView.render();
    draft.render();
    clearTimeout(planTimer);
    // the badges, Sync (n) and the Manga tab's status line move together
    planTimer = setTimeout(() => { if (destroyed) return; recomputePlans(); timeline.render(); refreshSync(); if (st.tab === "manga") draft.render(); }, 300);
  };

  // ---------------------------------------------------------------- graph → text
  const personasPayload = (p) => p.personas.map(({ id, name, role, description }) => ({ id, name, role, description: description.slice(0, 600) }));
  const netPayload = (n) => ({ label: n.label, time: n.time, personaIds: [...n.personaIds], relations: n.relations.map(({ from, to, label }) => ({ from, to, label })) });
  const changePayload = (c) => ({ type: c.type, from: c.from ?? null, to: c.to ?? null, personaId: c.personaId ?? null, label: c.label ?? null, previous: c.previous ?? null });
  async function modelSentences(changes, avoid = [], p = api.project) {
    const groups = new Map();
    changes.forEach((c, i) => { const k = c.netId + "|" + c.sceneId; groups.set(k, [...(groups.get(k) || []), i]); });
    const texts = new Array(changes.length);
    for (const idxs of groups.values()) {
      const first = changes[idxs[0]];
      const scene = p.scenes.find((s) => s.id === first.sceneId);
      const net = p.nets.find((n) => n.id === first.netId);
      const ctx = contextFor(p, scene.id);
      const res = await aiSuggest({
        personas: personasPayload(p), net: netPayload(net),
        scene: { title: scene.title, start: scene.start, duration: scene.duration, dialogue: scene.dialogue, notes: scene.notes },
        changes: idxs.map((i) => changePayload(changes[i])), before: ctx.before, after: ctx.after, avoid,
      });
      idxs.forEach((i, j) => { texts[i] = res.sentences.find((x) => x.index === j)?.text; });
    }
    if (texts.some((t) => !t)) throw new Error("The model skipped a change.");
    return texts;
  }
  act.accept = (id, text) => {
    const s = api.project.writing?.suggestions.find((x) => x.id === id);
    if (!s) return;
    const edited = text && text.trim() !== s.text ? text.trim() : null;
    api.commit(() => acceptSuggestion(api.project, id, edited), null, "Accept suggestion");
    w.log("suggestion_accepted", { edited: !!edited, source: s.source });
  };
  act.reject = (id) => {
    api.commit(() => rejectSuggestion(api.project, id), null, "Reject suggestion");
    w.log("suggestion_rejected");
  };
  act.regenerate = async (id) => {
    const s = api.project.writing?.suggestions.find((x) => x.id === id);
    if (!s) return;
    st.busy.regen = id;
    draft.render();
    let text = null;
    if (useAI()) {
      try {
        [text] = await modelSentences([{ ...s.change, netId: s.netId, sceneId: s.sceneId, key: s.key }], s.history);
      } catch (err) { api.notify(`${err.message} Used offline rules.`); }
    }
    let variant = s.variant;
    for (let k = 0; k < 8 && (!text || s.history.includes(text)); k++) text = regenerateText(api.project, s, ++variant);
    st.busy.regen = null;
    api.commit(() => {
      const q = api.project.writing.suggestions.find((x) => x.id === id);
      if (!q) return;
      q.text = text; q.variant = Math.min(1000, variant); q.history = [...q.history, text].slice(-50);
    }, null, "Regenerate suggestion");

  };

  // ---------------------------------------------------------------- text → graph
  async function modelInfer(list, t, p = api.project) {
    const base = activeNet(p, t);
    const ctx = contextFor(p, list[0].sceneId, 6, 0);
    const res = await aiInfer({ personas: personasPayload(p), net: netPayload(base), passages: list.map((x) => x.text), context: ctx.before });
    const byName = (name) => p.personas.find((q) => q.name.toLowerCase() === String(name).trim().toLowerCase());
    const newPersonas = [];
    const idFor = (name) => {
      const known = byName(name);
      if (known) return known.id;
      let n = newPersonas.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
      if (!n) { n = { tempId: "new-" + String(name).replace(/\W+/g, "_").slice(0, 60), name: String(name).trim().slice(0, 80), description: "" }; newPersonas.push(n); }
      return n.tempId;
    };
    for (const n of res.newPersonas || []) { idFor(n.name); const x = newPersonas.find((q) => q.name === n.name.trim()); if (x) x.description = (n.description || "").slice(0, 600); }
    const relations = (res.relations || []).map((r) => ({ from: idFor(r.from), to: idFor(r.to), label: r.label, mutual: r.mutual, operation: r.operation, evidence: r.evidence }))
      .filter((r) => r.from !== r.to);
    return { newPersonas, relations };
  }
  act.sync = async () => {
    if (st.busy.sync || destroyed) return;
    document.activeElement?.blur();
    draft.flushEdits();
    recomputePlans();
    if (!w.plans.pending.count) { api.notify("Writing and graph are up to date."); return; }
    st.busy.sync = true;
    refreshSync();
    try {
      const plan = await prepareSync(api.project, useAI() ? {
        infer: (p, list, t) => modelInfer(list, t, p),
        suggest: (p, changes) => modelSentences(changes, [], p),
      } : {});
      if (destroyed) return;
      if (syncFingerprint(api.project) !== plan.fingerprint) {
        api.notify("Your story changed while Sync was running. Nothing was overwritten; press Sync again.");
        return;
      }
      reviewSync(plan);
    } catch (err) { if (!destroyed) api.notify(`Sync could not finish: ${err.message}`); }
    finally { st.busy.sync = false; if (!destroyed) refreshSync(); }
  };

  function reviewSync(plan) {
    const choices = {};
    let result = null;
    const name = (id) => plan.source.personas.find(p => p.id === id)?.name ||
      plan.edits.flatMap(e => e.inferred.newPersonas).find(p => p.tempId === id)?.name || id;
    const preview = el("div", { class: "w-sync-preview" });
    const error = el("p", { class: "w-error", role: "alert" });
    const apply = el("button", { type: "button", class: "w-btn w-primary", onclick: () => {
      if (syncFingerprint(api.project) !== plan.fingerprint) {
        error.textContent = "The story changed. Close this review and press Sync again.";
        apply.disabled = true;
        return;
      }
      if (!result) return;
      const ok = api.commit(() => Object.assign(api.project, result.project), null, "Sync writing and graph");
      if (ok) {
        w.log("sync_applied", { graphEdits: result.graphEdits.reduce((n, e) => n + e.items.length, 0), textEdits: result.textEdits.length,
          conflicts: plan.conflicts.length, writingChosen: Object.values(choices).filter((c) => c === "writing").length, ai: plan.usedModel });
        const first = result.graphEdits[0];
        if (first) { st.playhead = first.time; st.leftMode = "net"; st.sceneId = first.sceneId; }
        syncDialog.close();
        refresh();
        api.notify("Writing and graph synced. Undo restores both together.");
      }
    } }, "Apply sync");
    const renderPreview = () => {
      apply.disabled = plan.conflicts.some(c => !choices[c.key]);
      if (apply.disabled) { preview.replaceChildren(el("p", { class: "w-hint" }, "Choose a version for each conflict to preview the combined update.")); return; }
      try {
        result = applySyncPlan(plan, choices);
        error.textContent = "";
        const graphItems = result.graphEdits.flatMap(e => e.items.map(i =>
          el("li", {}, el("small", { class: "w-hint" }, `${plan.source.scenes.find(s => s.id === e.sceneId).title} · t ${e.time}`),
            el("div", {}, i.kind === "node" ? `Add ${i.name}` : i.kind === "bring" ? `Bring ${name(i.personaId)} into this scene` :
            `${name(i.from)} ${isMutual(i.label || i.previous) ? "↔" : "→"} ${name(i.to)}: ${i.previous || "None"} → ${i.kind === "remove" ? "None" : i.label}`))));
        const text = result.project.scenes.filter(s => s.draft !== plan.source.scenes.find(q => q.id === s.id).draft);
        preview.replaceChildren(...[
          graphItems.length ? el("div", {}, el("h3", {}, "Graph updates"), el("ul", {}, ...graphItems)) : null,
          result.affectedScenes.length ? el("p", { class: "w-hint" }, `Also updates the relationships read by: ${result.affectedScenes.join(", ")}.`) : null,
          ...text.map(scene => {
            const old = paragraphs(plan.source.scenes.find(s => s.id === scene.id).draft);
            const next = paragraphs(scene.draft);
            return el("details", { class: "w-sync-diff", open: true }, el("summary", {}, scene.title),
              ...old.filter(t => !next.includes(t)).map(t => el("del", {}, t)),
              ...next.filter(t => !old.includes(t)).map(t => el("ins", {}, t)));
          }),
          !text.length && !graphItems.length ? el("p", { class: "w-hint" }, "No relationship change was found. Keep the edited writing as prose and mark it reviewed.") : null].filter(Boolean));
      } catch (err) { result = null; apply.disabled = true; error.textContent = err.message; }
    };
    const conflicts = plan.conflicts.map(c => el("fieldset", { class: "w-sync-conflict" },
      el("legend", {}, `${name(c.from)} ↔ ${name(c.to)}`),
      el("p", { class: "w-hint" }, `Both changed in ${plan.source.scenes.find(s => s.id === c.sceneId).title}.`),
      ...[["writing", c.writing], ["graph", c.graph]].map(([side, value]) =>
        el("label", { class: "w-check" }, el("input", { type: "radio", name: c.key, value: side, onchange: () => { choices[c.key] = side; renderPreview(); } }),
          `Use ${side}: ${value}`))));
    const cancel = el("button", { type: "button", class: "w-btn", onclick: () => syncDialog.close() }, "Cancel");
    syncDialog = modal(el("div", { class: "w-sync-review" },
      el("h2", {}, "Sync writing and graph"),
      el("p", { class: "w-hint" }, "Review both sides together. Your story changes only when you apply. Undo restores the entire sync."),
      ...plan.warnings.map(t => el("p", { class: "w-hint" }, t)),
      el("div", { class: "w-sync-review-scroll" }, ...conflicts, preview), error,
      el("div", { class: "w-row w-end" }, cancel, apply)),
      { label: "Sync writing and graph", className: "w-sync-modal", onClose: () => { syncDialog = null; if (!destroyed) syncBtn.focus(); } });
    renderPreview();
    w.log("sync_opened", { graphChanges: plan.graph.length, passages: plan.edits.length, conflicts: plan.conflicts.length, ai: plan.usedModel });
    cancel.focus();
  }
  act.confirmProposal = () => {
    const prop = api.project.writing?.proposal;
    if (!prop) return;
    let label = "";
    const ok = api.commit(() => { const net = confirmProposal(api.project); label = netName(api.project, net); }, null, "Confirm proposed graph");
    if (ok !== false && label) {
      st.playhead = prop.time;
      refresh();
      api.notify(`${label} now holds the change from t=${prop.time}.`);

    }
  };
  act.discardProposal = () => {
    api.commit(() => discardProposal(api.project), null, "Discard proposed graph");

    api.notify("Kept your text; the relation net is unchanged.");
  };
  act.proposalItem = (id, status) => {
    let next = null;
    api.commit(() => { next = setItemStatus(api.project, id, status); }, null, status === "accepted" ? "Accept proposed item" : "Reject proposed item");

    if (next === "confirm") act.confirmProposal();
    if (next === "discard") act.discardProposal();
  };
  act.moveProposal = (t, { live }) => {
    const p = api.project;
    const prop = p.writing?.proposal;
    if (!prop) return;
    const base = p.nets.find((n) => n.id === prop.baseNetId);
    const next = netsByTime(p).find((n) => n.time > base.time);
    const clamped = round1(Math.min(next ? next.time - 0.1 : 1000, Math.max(base.time, t)));
    if (live) { prop.time = clamped; st.playhead = clamped; refresh(); return; }
    const before = api.snapshot();
    prop.time = clamped;
    prop.targetNetId = Math.abs(clamped - base.time) < 0.001 ? base.id : null;
    st.playhead = clamped;
    api.record(before, "Move proposed net");
  };

  // ---------------------------------------------------------------- relation net edits
  const inNet = (fn, label) => {
    const netId = w.viewedNet()?.id;
    return api.commit(() => { const n = api.project.nets.find((x) => x.id === netId); if (n) fn(n, api.project); }, null, label);
  };
  act.addNetAt = (t) => {
    const time = round1(Math.max(0, t));
    const src = activeNet(api.project, time);
    let made = null;
    const ok = api.commit(() => { made = netAt(api.project, time, "Relation net"); }, null, "Add relation net");
    if (ok !== false && made) {
      st.playhead = time;
      st.leftMode = "net";
      refresh();
      api.notify(`Added ${netName(api.project, made)} at t=${time}, a copy of ${netName(api.project, src)}. Edit it to script how relationships turn.`);
    }
  };
  act.editNet = (id, label, time) => {
    api.commit(() => {
      const n = api.project.nets.find((x) => x.id === id);
      if (!n) return;
      n.label = label.slice(0, 160);
      if (n.time !== 0 && Number.isFinite(time) && round1(time) !== n.time) {
        const t = Math.max(0.1, round1(time));
        if (api.project.nets.some((o) => o !== n && Math.abs(o.time - t) < 0.001)) throw new Error("Another relation net already sits at that time.");
        n.time = t;
        reconcileScenes(api.project);
        st.playhead = t;
      }
    }, null, "Edit relation net");
  };
  act.deleteNet = (id) => {
    api.commit(() => {
      const p = api.project;
      p.nets = p.nets.filter((n) => n.id !== id || n.time === 0);
      reconcileScenes(p);
      pruneWriting(p);
    }, null, "Delete relation net");
  };
  act.addPersona = (world) => {
    let id = null;
    inNet((n, p) => {
      const q = newPersona(p, {});
      id = q.id;
      n.personaIds.push(q.id);
      n.nodes[q.id] = [round1(world.x / 8), round1(world.y / 5)];
    }, "Add persona");
    if (id) {
      st.tool = "select";
      st.selection = { kind: "node", id };
      refresh();
      root.querySelector(".w-inspector input")?.select();
    }
  };
  act.bringPersona = (pid, world) => {
    inNet((n) => { if (!n.personaIds.includes(pid)) { n.personaIds.push(pid); n.nodes[pid] = [round1(world.x / 8), round1(world.y / 5)]; } }, "Bring persona into net");
  };
  act.removeFromNet = (pid) => {
    inNet((n, p) => {
      n.personaIds = n.personaIds.filter((x) => x !== pid);
      delete n.nodes[pid];
      n.relations = n.relations.filter((r) => r.from !== pid && r.to !== pid);
      reconcileScenes(p);
    }, "Remove persona from net");
    st.selection = null;
    refresh();
  };
  act.renamePersona = (id, name) => {
    const p = api.project;
    const q = p.personas.find((x) => x.id === id);
    if (!q) return;
    if (p.personas.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) { api.notify("Another persona already has that name."); refresh(); return; }
    const old = q.name;
    let touched = 0;
    api.commit(() => { touched = renamePersona(api.project, id, name); }, null, "Rename persona");
    api.notify(touched ? `Renamed ${old} to ${name} throughout the draft.` : `Renamed ${old} to ${name}.`);
  };
  act.connect = (from, to, x, y) => {
    let relId = null;
    inNet((n, p) => {
      const ex = n.relations.find((r) => (r.from === from && r.to === to) || (r.from === to && r.to === from));
      relId = ex ? ex.id : setRelation(p, n, from, to, "Unknown").id;
    }, "Connect personas");
    st.tool = "select";
    if (relId) { w.edgeMenu(relId, x, y); }
  };
  act.relabel = (relId, label) => {
    inNet((n) => { const r = n.relations.find((x) => x.id === relId); if (r) r.label = label.slice(0, 120); }, "Edit relationship");
  };
  act.swapRelation = (relId) => {
    inNet((n) => { const r = n.relations.find((x) => x.id === relId); if (r) [r.from, r.to] = [r.to, r.from]; }, "Swap relationship direction");
  };
  act.deleteRelation = (relId) => {
    inNet((n) => { n.relations = n.relations.filter((r) => r.id !== relId); }, "Delete relationship");
    st.selection = null;
    refresh();
  };

  // ---------------------------------------------------------------- scenes
  // Open the Stager at full width. The header can restore the split view.
  act.setLeftMode = (mode) => {
    if (st.documentFocus) act.focusDocument(false);
    if (mode !== "stager") {
      board.flushEdits();
      board.closeTools();
    }
    st.leftMode = mode === "stager" ? "stager" : "net";
    st.focus = st.leftMode === "stager";
    if (st.focus) showPane("graph");
    st.linkFrom = null;
    st.sketching = false;
    closePopover();
    refresh();
  };
  act.showNet = (t) => { st.playhead = round1(Math.max(0, t)); act.setLeftMode("net"); };
  act.leaveStager = (tab = "writing") => {
    const scene = w.currentScene();
    if (scene) st.rightSceneId = scene.id;
    act.setLeftMode("net");
    showPane("writing");
    if (!stacked() && tab === "manga") act.focusDocument(true);
    act.setTab(tab);
    if (scene) draft.reveal(scene.id);
    draft.tabs.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
  };
  // Scene navigation lives beside the scene controls, separate from sync.
  act.showRight = () => {
    const s = w.currentScene();
    if (!s) { api.notify("Select a scene on the left first: tap it on the timeline."); return; }
    st.rightSceneId = s.id;
    const where = draft.reveal(s.id);
    if (stacked()) showPane("writing");
    api.notify(where ? `“${s.title}” ${where}.` : `“${s.title}” has no text yet. Write it in the draft, under its heading.`);

  };
  act.showLeft = () => {
    const s = w.rightScene();
    if (!s) { api.notify("Select a scene on the right first: click its heading, a paragraph or a manga page."); return; }
    st.sceneId = s.id;
    if (st.playhead < s.start || st.playhead > sceneEnd(s)) st.playhead = s.start;
    act.setLeftMode("stager");
    board.el.querySelector(".w-stage-back")?.focus({ preventScroll: true });
  };
  act.openStager = (opts = null) => {
    board.flushEdits();
    const p = api.project;
    if (opts && !Number.isFinite(opts.start)) {
      // an existing scene's board (or the empty board when there is no scene yet)
      const s = p.scenes.find((x) => x.id === opts.sceneId);
      if (s) { st.sceneId = s.id; if (st.playhead < s.start || st.playhead > sceneEnd(s)) st.playhead = s.start; }
      act.setLeftMode("stager");
      return;
    }
    const start = round1(Math.max(0, ...p.scenes.map(sceneEnd)));
    const slot = opts ? { start: round1(Math.max(0, opts.start)), end: round1(Math.max(opts.start + 0.25, opts.end)) }
      : { start, end: start + 1 };
    let id = null;
    const ok = api.commit(() => { id = newSceneAt(api.project, slot.start, slot.end).id; reconcileScenes(api.project); }, null, "Add scene");
    if (ok === false || !id) return;
    st.sceneId = id;
    st.playhead = slot.start;
    st.tab = "writing";

    act.setLeftMode("stager");
    requestAnimationFrame(() => { const t = root.querySelector(".w-board-title"); t?.focus(); t?.select(); });
  };
  act.sceneMenu = (id, trigger, event) => {
    const s = api.project.scenes.find((item) => item.id === id);
    if (!s) return;
    const rect = trigger.getBoundingClientRect();
    const restore = () => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); };
    const option = (label, run, danger = false) => el("button", { type: "button",
      class: danger ? "w-btn w-small w-card-delete" : "w-btn w-small",
      onclick: () => { closePopover(); run(); } }, label);
    const edit = (time) => {
      const label = time ? "Scene start time" : "Scene title";
      const field = el("input", time ? { type: "number", min: 0, max: 1000, step: "any", required: true, value: s.start }
        : { type: "text", maxlength: 160, required: true, value: s.title });
      const form = el("form", { class: "w-scene-property" }, el("label", {}, label, field));
      const dialog = modal(form, { label, onClose: restore });
      form.append(el("div", { class: "w-row" },
        el("button", { type: "submit", class: "w-btn w-primary" }, "Save"),
        el("button", { type: "button", class: "w-btn", onclick: dialog.close }, "Cancel")));
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const before = api.snapshot();
        dialog.close();
        const changed = api.commit(() => {
          const p = api.project;
          const current = p.scenes.find((item) => item.id === id);
          if (!current) return;
          if (time) {
            current.start = round1(field.valueAsNumber);
            if (st.sceneId === id) st.playhead = current.start;
            reconcileScenes(p);
            pruneWriting(p);
          } else setSceneTitle(p, id, field.value.trim());
        }, null, time ? "Move scene" : "Rename scene");
        if (time && changed) act.rebound(id, before);
      });
      field.focus();
      field.select();
    };
    const pop = popover(event?.clientX ?? rect.left + rect.width / 2, event?.clientY ?? rect.bottom,
      el("div", { class: "w-ghost-menu w-context-actions" },
        option("Rename scene", () => edit(false)),
        option("Change start time", () => edit(true)),
        option("Preview manga", () => { act.openStager({ sceneId: id }); act.leaveStager("manga"); }),
        st.leftMode === "stager" && !stacked() ? option(st.focus ? "Split view" : "Expand canvas", () => act.toggleFocus()) : null,
        option("Delete scene", () => act.deleteScene(id), true)), { onClose: restore });
    pop.querySelector("button")?.focus();
  };
  act.deleteScene = (id) => {
    board.flushEdits();
    const scenes = scenesByTime(api.project);
    const index = scenes.findIndex((item) => item.id === id);
    if (index < 0) return;
    const scene = scenes[index];
    const next = scenes[index + 1] || scenes[index - 1];
    const ok = api.commit(() => {
      const p = api.project;
      p.scenes = p.scenes.filter((item) => item.id !== id);
      if (st.sceneId === id) {
        st.sceneId = next?.id || null;
        if (next) st.playhead = next.start;
      }
      if (st.rightSceneId === id) st.rightSceneId = next?.id || null;
      reconcileScenes(p);
      pruneWriting(p);
    }, null, "Delete scene");
    if (ok) api.notifyUndo(`Deleted “${scene.title}”.`);
    if (st.leftMode === "stager") (sceneStrip.querySelector('[aria-current="true"]') || root.querySelector(".w-stage-back"))?.focus();
  };
  act.rebound = (sceneId, before) => {
    const s = api.project.scenes.find((x) => x.id === sceneId);
    const old = before.scenes.find((x) => x.id === sceneId);
    if (!s || !old) return;
    const was = activeNet(before, old.start), now = activeNet(api.project, s.start);
    if (was.id === now.id) return;
    const dropped = old.cast.filter((id) => !s.cast.includes(id)).map((id) => api.project.personas.find((q) => q.id === id)?.name).filter(Boolean);
    api.notify(`${s.title} now reads ${netName(api.project, now)}${dropped.length ? ` · ${dropped.join(", ")} left the scene (not in ${netName(api.project, now)})` : ""}.`);
  };
  act.setPlayhead = (t) => { st.playhead = round1(Math.max(0, t)); const s = sceneAt(api.project, st.playhead); if (s) st.sceneId = s.id; refresh(); };
  act.setTab = (tab) => {
    if (tab === "manga" && st.tab !== "manga") w.log("manga_tab_opened", { status: mangaStatus(api.project, w.plans).text, scenes: api.project.scenes.length });
    st.tab = tab;
    refresh();
  };

  // ---------------------------------------------------------------- text edited in the manga
  act.editMangaText = (data, { text, speakerId }) => {
    const index = Number(data.index);
    let ok = false;
    const label = { para: "Edit narration in manga", line: "Edit speech balloon", title: "Rename scene", booktitle: "Rename chapter" }[data.edit];
    api.commit(() => {
      const p = api.project;
      if (data.edit === "para" && data.sentence !== undefined && data.sentence !== "") ok = setSentence(p, data.scene, index, Number(data.sentence), text);
      else if (data.edit === "para") ok = setParagraph(p, data.scene, index, text);
      else if (data.edit === "line") ok = setDialogueLine(p, data.scene, index, { text, speakerId });
      else if (data.edit === "title") ok = setSceneTitle(p, data.scene, text);
      else if (data.edit === "booktitle" && text) {
        const rest = (p.subtitle || "").split("·").slice(1).join("·").trim();
        p.subtitle = (rest ? `${text} · ${rest}` : text).slice(0, 300);
        ok = true;
      }
    }, null, label);
    w.refreshReader?.();
    if (!ok) return;

    if (data.edit === "para")
      api.notify(text ? "Changed in the draft too. It stays highlighted until you Sync." : "Removed that paragraph from the draft.");
    else if (data.edit === "line") api.notify(text ? "Updated the scene’s dialogue." : "Removed the line from the scene’s dialogue.");
  };

  // ---------------------------------------------------------------- menus
  function aiMenu(x, y) {
    const key = el("input", { type: "password", placeholder: "sk-…", autocomplete: "off", spellcheck: "false", maxlength: 512, "aria-label": "OpenAI API key" });
    const error = el("p", { class: "w-error", role: "status", hidden: true });
    const toggle = el("input", { type: "checkbox", checked: ai.enabled, disabled: !ai.configured });
    toggle.addEventListener("change", () => { setAIEnabled(toggle.checked); refresh(); });
    popover(x, y, el("div", { class: "w-ai-menu" },
      el("div", { class: "w-pop-title" }, "OpenAI · optional"),
      el("p", { class: "w-hint" }, ai.configured
        ? `A key is ready in this tab. Sync uses ${ai.model}; every suggestion waits for your review.`
        : "Without a key, Sync uses offline rules for explicit names and relationships. Add your own key for natural-language Sync and AI artwork."),
      ai.configured ? el("label", { class: "w-check" }, toggle, " Use OpenAI for Sync") : null,
      el("form", { class: "w-row", onsubmit: (event) => {
        event.preventDefault();
        try { connectKey(key.value); key.value = ""; closePopover(); refresh(); api.notify("Key ready for this tab. OpenAI checks it on the first request."); }
        catch (err) { error.hidden = false; error.textContent = err.message; }
      } }, key, el("button", { type: "submit", class: "w-btn w-primary w-small" }, ai.configured ? "Replace key" : "Use key")),
      error,
      el("p", { class: "w-hint" }, "The key stays in this tab’s memory and is cleared on reload. It is never saved in projects. This page can access it; use only your own key."),
      el("p", { class: "w-hint" }, "Sync and AI artwork send your story or images directly to OpenAI. API usage is billed to your account."),
      ai.configured ? el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        try { forgetKey(); closePopover(); refresh(); api.notify("Key forgotten. Sync now uses offline rules."); }
        catch (err) { error.hidden = false; error.textContent = err.message; }
      } }, "Forget key") : null,
    ), { onClose: () => { key.value = ""; } });
  }
  function helpMenu(x, y) {
    popover(x, y, el("div", { class: "w-help-menu" },
      el("div", { class: "w-pop-title" }, "Writing and relationships"),
      el("p", { class: "w-hint" }, "Edit the writing, the graph, or both, then press Sync. Review the combined update and choose Apply sync."),
      el("p", { class: "w-hint" }, "If both sides changed the same relationship differently, choose which version to keep. Cancel keeps your edits; Undo restores both sides after applying."),
      el("p", { class: "w-hint" }, "Drag the timeline marker to change time. Click the nets row to add a net, or drag across the scenes row to create a scene. Select a scene to open the Stager."),
      el("p", { class: "w-hint" }, "Open Notes below the draft to edit dialogue and visual notes. Manga previews the current draft automatically."),
      el("p", { class: "w-hint" }, "Your projects save in this browser. Use Export to keep a portable backup."),
      el("p", { class: "w-hint" }, "Study log: Sync previews, badges, reviews, accept/reject decisions, opening the Manga tab, AI drawing runs and Generate a story with AI (start, outline edits and regenerations, scenes written, failures) are logged in this browser only, never in projects."),
      el("button", { type: "button", class: "w-btn w-small", onclick: () => { exportLog(); closePopover(); } }, "Export study log (JSON)"),
    ));
  }

  // ---------------------------------------------------------------- focus mode
  // The stager fills the Writing view: the draft and the arrows step aside and the
  // timeline becomes a row of scene buttons. View state only: the project, the
  // saved pane sizes and the cards are not touched, and Esc or ⤢ restores it.
  function renderSceneStrip() {
    const cur = w.currentScene()?.id;
    const scenes = scenesByTime(api.project);
    const sig = JSON.stringify([cur, scenes.map((s) => [s.id, s.title, s.start])]);
    if (sceneStrip.dataset.sig === sig) return;
    sceneStrip.dataset.sig = sig;
    const hadFocus = sceneStrip.contains(document.activeElement);
    sceneStrip.replaceChildren(el("span", { class: "w-focus-scenes-label" }, "Scenes"),
      ...scenes.map((s, i) => el("button", { type: "button", class: "w-btn w-small", "aria-current": s.id === cur ? "true" : null,
        title: `Scene ${i + 1} · starts at ${s.start}`,
        onclick: () => act.openStager({ sceneId: s.id }),
        oncontextmenu: (e) => { if (!e.shiftKey) { e.preventDefault(); act.sceneMenu(s.id, e.currentTarget, e); } },
        onkeydown: (e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); act.sceneMenu(s.id, e.currentTarget); } },
      }, el("span", { class: "w-scene-order", "aria-hidden": "true" }, i + 1), s.title || "Untitled scene")),
      el("button", { type: "button", class: "w-btn w-small", onclick: () => act.openStager() }, "+ Scene"));
    const selected = sceneStrip.querySelector('[aria-current="true"]');
    if (hadFocus) selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  act.toggleFocus = (on = !st.focus) => {
    if (on && st.leftMode !== "stager") return;
    st.focus = !!on;
    if (st.focus && stacked()) showPane("graph");
    refresh();
  };
  // Esc leaves focus mode, unless something else is using Esc right now
  const onFocusEsc = (e) => {
    if (e.key !== "Escape" || !root.isConnected || st.preview) return;
    if (st.documentFocus && !document.querySelector(".w-popover, .w-modal-backdrop, [role=dialog]")) {
      act.focusDocument(false);
      return;
    }
    if (st.leftMode !== "stager") return;
    if (st.linkFrom || document.querySelector(".w-popover, .w-modal-backdrop")) return;
    if (root.querySelector(".w-drawer:not([hidden])")) return;
    if (root.querySelector(".w-stage-editor:not([hidden])")) { board.closeEditor(); return; }
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (board.clearCanvasMode()) return;
    if (st.focus) act.leaveStager();
  };
  document.addEventListener("keydown", onFocusEsc, true);

  // ---------------------------------------------------------------- keyboard
  const onKey = (e) => {
    if (e.key === "Escape" && st.preview) { hidePreview(); return; }
    if (!root.isConnected || document.querySelector(".w-modal-backdrop")) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (st.documentFocus || st.leftMode !== "net") return;
    const tool = { v: "select", h: "pan", n: "add", c: "connect", x: "delete" }[e.key.toLowerCase()];
    if (tool) { w.setTool(tool); }
  };
  document.addEventListener("keydown", onKey);

  const unsubscribeAI = onAIChange(refresh);
  refreshAIStatus().then(refresh);
  refresh();
  return {
    update() { pruneQuietly(); refresh(); },
    focusScene: (id) => w.selectScene(id),
    destroy() { destroyed = true; narrow.removeEventListener("change", onNarrow); clearTimeout(planTimer); clearTimeout(pressTimer); document.removeEventListener("pointerdown", onOutside, true); unsubscribeAI(); syncDialog?.close(); document.removeEventListener("keydown", onKey); document.removeEventListener("keydown", onFocusEsc, true); netView.destroy(); board.destroy(); timeline.destroy(); draft.destroy(); art.destroy(); closePopover(); },
  };
  function pruneQuietly() {
    const p = api.project;
    ensureWriting(p);
    if (st.sceneId && !p.scenes.some((s) => s.id === st.sceneId)) st.sceneId = null;
    if (st.rightSceneId && !p.scenes.some((s) => s.id === st.rightSceneId)) st.rightSceneId = null;
    const b = w.currentScene()?.board;
    if (st.linkFrom && ![...(b?.notes || []).map((n) => "note:" + n.id), ...(b?.images || []).map((n) => "img:" + n.id)].includes(st.linkFrom)) st.linkFrom = null;
    if (st.selection) {
      const n = w.viewedNet();
      if (!n || (st.selection.kind === "node" ? !n.personaIds.includes(st.selection.id) : !n.relations.some((r) => r.id === st.selection.id))) st.selection = null;
    }
  }
}
