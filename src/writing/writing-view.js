// The Writing view (proposal Figure 1): relation net and story timeline on the
// left, the chapter draft and notes on the right. One Sync action reviews both
// directions together; legacy inline suggestions/proposals remain readable.
// The app supplies its project, undo history and browser storage through `api`.

import { el, icon, ICONS, popover, closePopover, modal } from "./writing-dom.js";
import { sceneBoardText } from "./scene-board-context.js";
import { activeNet, netAt, setRelation, reconcileScenes, copy } from "../model.js";
import { scenePlayheadAfterTiming } from "./scene-timing.js";
import { stagerNavigation } from "./scene-navigation.js";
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
import { ai, refreshAIStatus, useAI, setAIEnabled, connectKey, forgetKey, onAIChange, aiSuggest, aiInfer, aiRevise } from "./writing-ai.js";
import { prepareSync, applySyncPlan, applyOneWay, syncPending, syncFingerprint, mangaStatus } from "./writing-sync.js";
import { planWritingUpdate, planGraphUpdate, divergence, previewSummary, planDirectionalUpdate } from "./writing-plan.js";
import { preferredSyncDirection, sceneActionChanged } from "./sync-direction.js";
import { reviseStory } from "./writing-revise.js";
import { logEvent } from "./study-log.js";
import { openHelp } from "./help-dialog.js";
import { createLinker } from "./writing-link.js";
import { setMangaBubbleSide } from "./manga-bubble-side.js";
import { setMangaThoughtImage, isMangaThoughtTarget, uploadMangaThoughtImage } from "./manga-thought-image.js";
import { setMangaThoughtPosition } from "./manga-thought-position.js";
import { setMangaSpeechPosition } from "./manga-speech-position.js";

export function mountWriting(root, api) {
  const st = { playhead: 0, tab: "writing", tool: "select", selection: null, connectFrom: null, pan: {}, sceneId: null, busy: {}, focusKey: null, leftMode: "net", sketching: false, linkFrom: null, rightSceneId: null, mangaRtl: false, mangaLayout: "book" };
  const w = { api, st, act: {} };
  const act = w.act;
  // Two tab pairs, one per pane: the left pane switches the relationship graph
  // and the Stager (both are the scene's "what is true" side), the right pane
  // the draft and the manga (the "what is written and drawn" side).
  const makeTabs = (views, label, extraClass, pick) => (active) => {
    const tabs = el("div", { class: `w-tabs ${extraClass}`, role: "tablist", "aria-label": label });
    for (const [view, text] of views) {
      tabs.append(el("button", { type: "button", role: "tab", class: "w-tab", "data-view": view,
        "aria-controls": `workspace-${view}`, onclick: () => pick(view) }, text));
    }
    const select = (view) => {
      for (const button of tabs.children) {
        const on = button.dataset.view === view;
        button.classList.toggle("active", on);
        button.setAttribute("aria-selected", String(on));
        button.tabIndex = on ? 0 : -1;
      }
    };
    tabs.addEventListener("keydown", (e) => {
      const index = views.findIndex(([view]) => view === e.target.dataset.view);
      if (index < 0) return;
      const n = views.length;
      const next = { ArrowLeft: (index + n - 1) % n, ArrowRight: (index + 1) % n, Home: 0, End: n - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const view = views[next][0];
      pick(view);
      // The graph and the Stager each carry their own copy of these tabs, and the
      // view may swap after a transition: keep focus on the copy that is showing.
      const focusVisible = () => {
        const target = [...root.querySelectorAll(`.${extraClass} [data-view="${view}"]`)].find((b) => b.getClientRects().length);
        if (target && document.activeElement !== target) target.focus();
      };
      focusVisible();
      requestAnimationFrame(focusVisible);
      setTimeout(focusVisible, 260);
    });
    select(active);
    return { tabs, select };
  };
  w.workspaceTabs = makeTabs([["writing", "Writing"], ["manga", "Manga"]], "Draft or manga", "w-workspace-tabs", (view) => act.visitWorkspace(view));
  w.leftTabs = makeTabs([["net", "Relationships"], ["stager", "Stager"]], "Relationships or Stager", "w-left-tabs",
    (view) => (view === "stager" ? act.visitWorkspace("stager") : act.setLeftMode("net")));
  let destroyed = false;
  let syncDialog = null;
  let helpDialog = null;
  let flushingEdits = false;
  function flushEdits() {
    if (flushingEdits) return;
    flushingEdits = true;
    try { board.flushEdits(); draft.flushEdits(); }
    finally { flushingEdits = false; }
  }
  w.flushEdits = flushEdits;
  const p0 = api.project;
  st.sceneId = scenesByTime(p0)[0]?.id || null;
  st.playhead = scenesByTime(p0)[0]?.start ?? 0;
  st.rightSceneId = st.sceneId; // each pane keeps its own selected scene

  // ---------------------------------------------------------------- helpers for components
  w.viewedNet = () => activeNet(api.project, st.playhead);
  w.currentScene = () => api.project.scenes.find((s) => s.id === st.sceneId) || sceneAt(api.project, st.playhead) || scenesByTime(api.project)[0] || null;
  let selectedTiming = null;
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
    const p = stagedSource(preferredSyncDirection(api.project, syncPending(api.project))).project;
    const writing = planWritingUpdate(p), graph = planGraphUpdate(p);
    w.plans = { writing, graph, div: divergence(p, { writing, graph }), pending: syncPending(p, { writing, graph }), scope: planDirectionalUpdate(p, { writing, graph }) };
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
  w.fitMangaPictures = art.fit;
  w.panelMenu = art.panelMenu;
  const netView = createNetView(w);
  const board = createBoard(w);
  const timeline = createTimeline(w);
  const draft = createDraft(w);
  const anchored = (event, open) => {
    const r = event.currentTarget.getBoundingClientRect();
    open(r.left + r.width / 2, r.bottom);
  };
  const aiChip = el("button", { type: "button", class: "w-ai-chip", title: "OpenAI settings · connect a key to use Sync", onclick: (e) => anchored(e, aiMenu) });
  const menuBtn = el("button", { type: "button", class: "w-help-btn", onclick: (e) => anchored(e, helpMenu) }, "Help");
  const syncTip = el("div", { class: "w-sync-tip", id: `w-sync-tip-${Math.random().toString(36).slice(2, 8)}`, role: "tooltip", hidden: true });
  const syncBtn = el("button", { type: "button", class: "w-btn w-sync-btn", "aria-describedby": syncTip.id, onclick: () => previewClick() });
  const syncStatus = el("span", { class: "w-sync-status", role: "status", "aria-live": "polite" });
  const syncBar = el("div", { class: "w-workspace-bar" },
    el("div", { class: "w-sync-group", role: "group", "aria-label": "Sync graph and writing" },
      syncBtn, syncStatus, syncTip),
    el("div", { class: "w-workspace-options", role: "group", "aria-label": "Writing assistance" }, aiChip, menuBtn));
  // The arrows between the panes carry edits across, one direction each, then
  // show the scene on the other side: → writes graph and Stager edits into the
  // draft, ← reads draft edits into the graph. Undo takes either back.
  const gutter = el("div", { class: "w-gutter" },
    el("button", { type: "button", class: "w-gutter-btn", title: "Write the graph and Stager changes into the draft, then show the scene there", "aria-label": "Apply left changes to the right", onclick: () => act.carryRight() }, icon(ICONS.right, 16)),
    el("button", { type: "button", class: "w-gutter-btn", title: "Read the draft changes into the graph, then show the scene there", "aria-label": "Apply right changes to the left", onclick: () => act.carryLeft() }, icon(ICONS.left, 16)));
  // The story timeline runs the full width under both panes: it drives the
  // graph, the Stager and the draft alike. Its top edge resizes it.
  const tsplit = el("div", { class: "w-tsplit" }, el("span", { class: "w-grip" }));
  const leftCol = el("div", { class: "w-left" }, netView.el, board.el);
  const main = el("div", { class: "w-main" }, leftCol, gutter, el("div", { class: "w-right" }, draft.el));
  const timelineDock = el("div", { class: "w-timeline-dock" }, tsplit, timeline.el);
  const narrow = window.matchMedia("(max-width: 700px)");
  const stacked = () => narrow.matches;
  const paneNav = el("nav", { class: "w-pane-nav", "aria-label": "Workspace panes" });
  function updateNavigation() {
    const active = st.pane === "writing" ? st.tab : st.leftMode === "stager" ? "stager" : "graph";
    for (const button of paneNav.children) button.setAttribute("aria-pressed", String(button.dataset.view === active));
  }
  const showPane = (pane) => {
    st.pane = pane;
    root.dataset.pane = pane;
    updateNavigation();
  };
  for (const [view, label] of [["writing", "Writing"], ["graph", "Graph"], ["stager", "Stager"], ["manga", "Manga"]]) {
    paneNav.append(el("button", { type: "button", "data-view": view, onclick: () => {
      if (view === "graph") { showPane("graph"); act.setLeftMode("net"); }
      else if (view === "stager" && st.pane === "graph") act.openStager({ sceneId: w.currentScene()?.id });
      else act.visitWorkspace(view);
    } }, label));
  }
  // Sync sits in the header row, beside the story title, to give the panes more height.
  const headerSlot = root.parentElement?.querySelector(".w-header-slot");
  if (headerSlot) headerSlot.replaceChildren(syncBar);
  root.replaceChildren(...(headerSlot ? [] : [syncBar]), paneNav, main, timelineDock, netView.datalist);
  // point at a character, relationship, scene or paragraph: the other panes show the same thing
  const linker = createLinker(w, root);
  showPane("writing");

  // ---------------------------------------------------------------- resizable panes
  const lay = loadLayout();
  const documentFocus = { writing: false, manga: true };
  act.focusDocument = (on) => {
    st.documentFocus = !!on;
    main.classList.toggle("w-document-focus", st.documentFocus);
    root.classList.toggle("w-doc-focusing", st.documentFocus);
    draft.focusButton.textContent = on ? "Split view" : "Focus";
    draft.focusButton.title = on ? "Show the graph and timeline (Esc)" : "Hide the graph and timeline";
  };
  act.toggleDocumentFocus = (on = !st.documentFocus) => {
    documentFocus[st.tab] = on;
    act.focusDocument(on);
  };
  const onNarrow = () => {
    if (stacked() && st.leftMode === "stager") { st.focus = true; showPane("graph"); }
    if (stacked() && st.documentFocus) {
      showPane("writing");
      act.focusDocument(false);
    }
    refresh();
  };
  narrow.addEventListener("change", onNarrow);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const timelineIsCollapsed = () => st.focus && st.leftMode === "stager"
    ? (st.stageTimelineCollapsed ?? true) : !!lay.tlCollapsed;
  function applyLayout() {
    main.classList.toggle("sized", !!lay.split);
    if (lay.split) { main.style.setProperty("--w-l", `${lay.split}fr`); main.style.setProperty("--w-r", `${1 - lay.split}fr`); }
    const collapsed = timelineIsCollapsed();
    timelineDock.classList.toggle("sized", !!lay.tl && !collapsed);
    if (lay.tl) timelineDock.style.setProperty("--w-tl", `${lay.tl}px`);
    timelineDock.classList.toggle("collapsed", collapsed);
    timeline.setCollapsed(collapsed);
    draft.foot.classList.toggle("sized", !!lay.notes);
    if (lay.notes) draft.foot.style.setProperty("--w-notes", `${lay.notes}px`);
  }
  act.toggleTimeline = (open = timelineIsCollapsed()) => {
    if (st.focus && st.leftMode === "stager") {
      st.stageTimelineCollapsed = !open;
      applyLayout();
      timeline.render();
      return;
    }
    if (open) delete lay.tlCollapsed; else lay.tlCollapsed = true;
    applyLayout();
    saveLayout(lay);
    if (open) timeline.render();
  };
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
  makeSplitter(tsplit, {
    axis: "y", sign: -1, label: "Resize the story timeline",
    get: () => timeline.el.getBoundingClientRect().height,
    set: (px) => {
      const max = Math.max(140, root.clientHeight * 0.55);
      lay.tl = Math.round(clamp(px, 96, max));
      delete lay.tlCollapsed;
      applyLayout();
    },
    reset: () => { delete lay.tl; delete lay.tlCollapsed; applyLayout(); },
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
    const total = pending.count;
    syncBtn.replaceChildren(icon(ICONS.regen, 16), busy ? "Syncing…" : total ? `Sync (${total})` : "Sync");
    syncBtn.classList.toggle("w-ready", !!pending.count);
    syncBtn.disabled = busy;
    syncBtn.setAttribute("aria-busy", String(busy));
    // Stays focusable when there is nothing to do; act.sync then says so.
    syncBtn.setAttribute("aria-disabled", String(!pending.count && !busy));
    syncStatus.textContent = busy ? "Checking writing and graph…" :
      pending.graph && pending.writing ? "Writing and graph changed" :
      pending.graph ? "Graph changed" : pending.writing ? "Writing changed" : "Up to date";
    renderTip();
  }

  // ---------------------------------------------------------------- Sync preview (feedforward)
  // Hover, keyboard focus or a long press on Sync shows what it will do: where
  // graph changes will be written (↻ rewrite / + insert) and which yellow
  // paragraphs it will read, on the timeline and in the draft, plus a summary.
  function buildPreview(trigger) {
    const scope = w.plans.scope;
    const pv = { trigger, marks: new Map(), rewrites: new Map(), reads: new Set(), readScenes: new Set(), writeScenes: new Set(scope.sceneIds), nets: new Set(w.plans.writing.map(x => x.netId)) };
    for (const id of scope.sceneIds) {
      const scene = api.project.scenes.find(s => s.id === id);
      paragraphs(scene.draft).forEach((text, index) => pv.rewrites.set(`${id}:${index}`, [
        { sentence: text, label: "↻ AI may revise this scene's prose and dialogue", kind: "rewrite" },
      ]));
    }
    if (scope.direction === "writing") for (const id of scope.writingSceneIds) {
      pv.readScenes.add(id);
      paragraphs(api.project.scenes.find(s => s.id === id).draft).forEach((_, i) => pv.reads.add(`${id}:${i}`));
    }
    return pv;
  }
  function renderTip() {
    syncTip.hidden = !st.preview;
    const summary = previewSummary(stagedSource(w.plans.scope.direction).project, w.plans, { ai: useAI(), direction: w.plans.scope.direction });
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
      w.log("preview_shown", { action: "sync", trigger, rewrites: w.plans.scope.sceneIds.length, inserts: 0, removals: 0,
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
      ? `Writing changed${of}: Sync follows the selected source and reviews prose and dialogue in “${s.title}”.`
      : `${items[i].label}${of}: AI will revise the affected scene's prose and dialogue to follow the selected source.`);
  };

  function refresh() {
    const selectedScene = w.currentScene();
    st.playhead = scenePlayheadAfterTiming(st.playhead, selectedTiming, selectedScene);
    selectedTiming = selectedScene ? { id: selectedScene.id, start: selectedScene.start } : null;
    recomputePlans();
    if (st.preview) st.preview = buildPreview(st.preview.trigger);
    const staging = st.leftMode === "stager";
    updateNavigation();
    if (st.focus && !staging) st.focus = false;
    main.classList.toggle("w-focus", !!st.focus);
    root.classList.toggle("w-focusing", !!st.focus);
    syncBar.classList.toggle("w-off", !!st.focus);
    root.classList.toggle("w-staging", staging);
    applyLayout();
    netView.el.hidden = staging;
    board.el.hidden = !staging;
    if (staging) board.render(); else netView.render();
    timeline.render();
    if (!st.focus) draft.render();
    else w.refreshReader?.();
    aiChip.textContent = useAI() ? "OpenAI" : ai.configured ? "OpenAI paused" : "AI settings";
    aiChip.title = useAI() ? "OpenAI settings · Sync asks OpenAI, then you review" : ai.configured ? "OpenAI settings · enable OpenAI to use Sync" : "OpenAI settings · connect a key to use Sync";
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
        scene: { title: scene.title, start: scene.start, duration: scene.duration, dialogue: scene.dialogue,
          notes: [scene.notes, sceneBoardText(p, scene)].filter(Boolean).join("\n").slice(0, 4000) },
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
  async function modelInfer(list, t, p = api.project, signal) {
    const base = activeNet(p, t);
    const ctx = contextFor(p, list[0].sceneId, 6, 0);
    const scene = p.scenes.find(s => s.id === list[0].sceneId);
    const earlier = paragraphs(scene.draft).slice(0, list[0].index < 0 ? undefined : list[0].index);
    const context = [...ctx.before, ...earlier].slice(-8);
    const res = await aiInfer({ personas: personasPayload(p), net: netPayload(base), passages: list.map((x) => x.text), context }, signal);
    const byName = (name) => p.personas.find((q) => q.name.toLowerCase() === String(name).trim().toLowerCase());
    const newPersonas = [];
    const idFor = (name) => {
      const known = byName(name);
      if (known) return known.id;
      let n = newPersonas.find((x) => x.name.toLowerCase() === String(name).trim().toLowerCase());
      if (!n) { n = { tempId: "new-" + newPersonas.length, name: String(name).trim().slice(0, 80), description: "" }; newPersonas.push(n); }
      return n.tempId;
    };
    for (const n of res.newPersonas || []) { idFor(n.name); const x = newPersonas.find((q) => q.name === n.name.trim()); if (x) x.description = (n.description || "").slice(0, 600); }
    const relations = (res.relations || []).map((r) => ({ from: idFor(r.from), to: idFor(r.to), label: r.label, mutual: r.mutual, operation: r.operation, evidence: r.evidence }))
      .filter((r) => r.from !== r.to);
    return { newPersonas, relations };
  }
  // Keep pending Stager actions inside the same atomic Sync result.
  function stagedSource(direction) {
    const actionIds = direction === "graph" ? api.project.scenes.filter(sceneActionChanged).map(scene => scene.id) : [];
    // The model receives the action separately, so pending events do not become
    // synthetic draft edits or conflict with an old event appended beside them.
    return { project: api.project, actionIds, wrote: 0 };
  }
  function requireSyncAI() {
    if (useAI()) return true;
    api.notify(ai.configured ? "Enable OpenAI to sync the story naturally." : "Connect OpenAI to sync your story.");
    const rect = aiChip.getBoundingClientRect();
    aiMenu(rect.left + rect.width / 2, rect.bottom);
    return false;
  }
  async function requestSyncPlan(direction) {
    const fingerprint = syncFingerprint(api.project);
    const source = copy(api.project);
    const staged = stagedSource(direction);
    const controller = new AbortController();
    st.syncAbort = controller;
    const plan = await prepareSync(staged.project, {
      direction, signal: controller.signal,
      infer: (p, list, t) => modelInfer(list, t, p, controller.signal),
      revise: (p, options) => reviseStory(p, options, aiRevise, controller.signal),
    });
    plan.fingerprint = fingerprint;
    plan.source = source;
    plan.actionIds = staged.actionIds;
    plan.wrote = staged.wrote;
    return plan;
  }
  function currentPlan(plan) {
    board.flushEdits(); draft.flushEdits();
    if (syncFingerprint(api.project) === plan.fingerprint) return true;
    api.notify("Your story changed while Sync was running. Nothing was overwritten; sync again.");
    return false;
  }
  act.sync = async () => {
    if (st.busy.sync || destroyed) return;
    document.activeElement?.blur(); board.flushEdits(); draft.flushEdits();
    recomputePlans();
    if (!w.plans.pending.count) { api.notify("Writing and graph are up to date."); return; }
    if (!requireSyncAI()) return;
    st.busy.sync = true; refreshSync();
    try {
      const plan = await requestSyncPlan(w.plans.scope.direction);
      if (destroyed || !currentPlan(plan)) return;
      reviewSync(plan);
    } catch (err) { if (!destroyed) api.notify(`Sync could not finish: ${err.message}`); }
    finally { st.busy.sync = false; st.syncAbort = null; if (!destroyed) refreshSync(); }
  };

  function reviewSync(plan, onApplied) {
    const choices = { keepGraphTiming: true };
    let result = null;
    const name = (id) => result?.project.personas.find(p => p.id === id)?.name || plan.source.personas.find(p => p.id === id)?.name ||
      plan.edits.flatMap(e => e.inferred.newPersonas).find(p => p.tempId === id)?.name || id;
    const preview = el("div", { class: "w-sync-preview" });
    const error = el("p", { class: "w-error", role: "alert" });
    const apply = el("button", { type: "button", class: "w-btn w-primary", onclick: () => {
      board.flushEdits(); draft.flushEdits();
      if (syncFingerprint(api.project) !== plan.fingerprint) {
        error.textContent = "The story changed. Close this review and press Sync again.";
        apply.disabled = true;
        return;
      }
      if (!result) return;
      const ok = api.commit(() => Object.assign(api.project, result.project), null, "Sync writing and graph");
      if (ok) {
        w.log("sync_applied", { graphEdits: result.graphEdits.reduce((n, e) => n + e.items.length, 0), textEdits: result.textEdits.length,
          conflicts: plan.conflicts.length, writingChosen: plan.direction === "writing" ? plan.conflicts.length : 0, ai: plan.usedModel });
        const first = result.graphEdits[0];
        if (first) { st.playhead = first.time; st.leftMode = "net"; st.sceneId = first.sceneId; }
        syncDialog.close();
        refresh();
        api.notify("Writing and graph synced. Undo restores both together.");
        onApplied?.(result);
      }
    } }, "Apply sync");
    const renderPreview = () => {
      apply.disabled = false;
      try {
        result = applySyncPlan(plan, choices);
        error.textContent = "";
        const graphItems = result.graphEdits.flatMap(e => e.items.map(i =>
          el("li", {}, el("small", { class: "w-hint" }, `${plan.source.scenes.find(s => s.id === e.sceneId).title} · t ${e.time}`),
            el("div", {}, i.kind === "node" ? `Add ${i.name}` : i.kind === "bring" ? `Bring ${name(i.personaId)} into this scene` :
            `${name(i.from)} ${isMutual(i.label || i.previous) ? "↔" : "→"} ${name(i.to)}: ${i.previous || "None"} → ${i.kind === "remove" ? "None" : i.label}`))));
        const text = result.project.scenes.filter(s => { const old = plan.source.scenes.find(q => q.id === s.id); return s.draft !== old.draft || s.dialogue !== old.dialogue; });
        preview.replaceChildren(...[
          graphItems.length ? el("div", {}, el("h3", {}, "Graph updates"), el("ul", {}, ...graphItems)) : null,
          result.affectedScenes.length ? el("p", { class: "w-hint" }, `Also updates the relationships read by: ${result.affectedScenes.join(", ")}.`) : null,
          ...text.map(scene => {
            const original = plan.source.scenes.find(s => s.id === scene.id);
            const old = paragraphs(original.draft);
            const next = paragraphs(scene.draft);
            return el("details", { class: "w-sync-diff", open: true }, el("summary", {}, scene.title),
              ...old.filter(t => !next.includes(t)).map(t => el("del", {}, t)),
              ...next.filter(t => !old.includes(t)).map(t => el("ins", {}, t)),
              scene.dialogue !== original.dialogue ? el("div", {}, el("h3", {}, "Dialogue"), el("del", {}, original.dialogue), el("ins", {}, scene.dialogue)) : null);
          }),
          !text.length && !graphItems.length ? el("p", { class: "w-hint" }, "No relationship change was found. Keep the edited writing as prose and mark it reviewed.") : null].filter(Boolean));
      } catch (err) { result = null; apply.disabled = true; error.textContent = err.message; }
    };
    const timingReview = plan.timingReviews?.length ? el("p", { class: "w-hint" },
      `Paragraph order changed in: ${plan.timingReviews.map(s => s.title).join(", ")}. Existing relationship times stay on the timeline; adjust them there if you want to change the chronology.`) : null;
    const cancel = el("button", { type: "button", class: "w-btn", onclick: () => syncDialog.close() }, "Cancel");
    syncDialog = modal(el("div", { class: "w-sync-review" },
      el("h2", {}, "Sync writing and graph"),
      el("p", { class: "w-hint" }, plan.direction === "graph" ? "Your graph guides this update. AI revises the writing and dialogue to follow it naturally." : "Your writing guides this update. AI updates the relationships and smooths the prose while preserving your story."),
      el("p", { class: "w-hint" }, "Conflicts follow the chosen direction. Apply sync saves everything together; Undo restores the entire update."),
      ...plan.warnings.map(t => el("p", { class: "w-hint" }, t)),
      el("div", { class: "w-sync-review-scroll" }, timingReview, preview), error,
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
  act.setLeftMode = (mode, { focusDocument = false, showWriting = false } = {}) => {
    if (st.documentFocus) act.focusDocument(false);
    if (mode !== "stager") {
      board.flushEdits();
      board.closeTools();
    }
    st.leftMode = mode === "stager" ? "stager" : "net";
    // The Stager opens in the left pane, beside the draft; only a phone, which
    // shows one pane at a time, gives it the whole screen. "Expand canvas" in
    // the scene menu still fills the window on request.
    st.focus = st.leftMode === "stager" && stacked();
    if (st.leftMode === "stager" && stacked()) showPane("graph");
    else if (showWriting) showPane("writing");
    if (focusDocument) act.focusDocument(true);
    st.linkFrom = null;
    st.sketching = false;
    closePopover();
    refresh();
  };
  act.showNet = (t) => { st.playhead = round1(Math.max(0, t)); showPane("graph"); act.setLeftMode("net"); };
  act.leaveStager = (tab = "writing") => {
    const scene = w.currentScene();
    if (scene) st.rightSceneId = scene.id;
    if (tab === "manga" && st.tab !== "manga") logMangaOpened();
    st.tab = tab;
    act.setLeftMode("net", { focusDocument: !stacked() && documentFocus[tab], showWriting: true });
    if (scene) draft.reveal(scene.id, { refresh: false });
    draft.tabs.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
  };
  // Switching views crossfades instead of cutting, so the eye can follow what
  // stayed (the selected scene, the timeline) and what changed. Skipped when the
  // browser lacks View Transitions or the reader asks for reduced motion.
  const withTransition = (fn) => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduce) { fn(); return; }
    document.startViewTransition(fn);
  };
  act.visitWorkspace = (view) => withTransition(() => visitWorkspace(view));
  const visitWorkspace = (view) => {
    if (view === "stager") {
      if (st.leftMode !== "stager") {
        Object.assign(st, stagerNavigation(api.project, st));
        act.setLeftMode("stager");
      }
      else if (stacked()) showPane("graph");
      return;
    }
    if (st.leftMode === "stager") {
      // a phone shows one pane at a time: leave the Stager for the chosen page
      if (stacked()) { act.leaveStager(view); return; }
      // side by side: the Stager stays on the left; only the right pane changes
      if (st.focus) act.toggleFocus(false);
      const scene = w.currentScene();
      if (scene) st.rightSceneId = scene.id;
    }
    showPane("writing");
    act.setTab(view);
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
    Object.assign(st, stagerNavigation(api.project, st, { fromWriting: true }));
    act.setLeftMode("stager");
    board.el.querySelector('[data-view="stager"]')?.focus({ preventScroll: true });
  };
  /**
   * One side of Sync, applied without the review. "graph": the left side's
   * edits into the draft (with any edited "What happens"); "text": the draft's
   * new paragraphs into the graph. Returns { applied, wrote, result }, or null
   * when nothing was applied because the Sync review opened or it failed.
   */
  async function carryAcross(direction) {
    if (st.busy.sync || destroyed) return null;
    board.flushEdits(); draft.flushEdits(); recomputePlans();
    const sourceDirection = direction === "text" ? "writing" : direction;
    const staged = stagedSource(sourceDirection);
    const scope = planDirectionalUpdate(staged.project, { direction: sourceDirection });
    if (!scope.sceneIds.length) return { applied: 0, wrote: 0, result: null };
    if (!requireSyncAI()) return null;
    st.busy.sync = true; refreshSync();
    try {
      const plan = await requestSyncPlan(sourceDirection);
      if (destroyed || !currentPlan(plan)) return null;
      if (plan.conflicts.length) {
        reviewSync(plan, result => {
          const first = result.graphEdits[0];
          if (sourceDirection === "graph") {
            const id = result.textEdits[0] || w.currentScene()?.id;
            if (id) { st.rightSceneId = id; draft.reveal(id); if (stacked()) showPane("writing"); }
          } else if (first) {
            st.sceneId = first.sceneId; st.playhead = first.time; act.setLeftMode("net"); if (stacked()) showPane("graph");
          } else act.showLeft();
        });
        return null;
      }
      const result = applyOneWay(plan, direction);
      const ok = api.commit(() => Object.assign(api.project, result.project), null,
        sourceDirection === "graph" ? "Write graph changes into the draft" : "Read the draft into the graph");
      if (ok) {
        w.log("sync_one_way", { direction, graphEdits: result.graphEdits.reduce((n, e) => n + e.items.length, 0),
          textEdits: result.textEdits.length, ai: plan.usedModel });
      }
      return { applied: ok ? scope.sceneIds.length : 0, wrote: ok ? plan.wrote : 0, result };
    } catch (err) { if (!destroyed) api.notify(`The changes could not be carried across: ${err.message}`); return null; }
    finally { st.busy.sync = false; st.syncAbort = null; if (!destroyed) refreshSync(); }
  }
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  act.carryRight = async () => {
    const selected = w.currentScene();
    const done = await carryAcross("graph");
    if (!done) return;
    // show where the text changed: the written scene, else the selected one
    const s = api.project.scenes.find((x) => x.id === done.result?.textEdits[0]) || selected;
    if (!s) { api.notify(done.applied ? `${plural(done.applied, "scene")} written into the draft.` : "Select a scene on the left first: tap it on the timeline."); return; }
    st.rightSceneId = s.id;
    const where = draft.reveal(s.id);
    if (stacked()) showPane("writing");
    const parts = [
      done.applied && `${plural(done.applied, "scene")} written into the draft`,
      done.wrote && `${plural(done.wrote, "sentence")} from What happens added`,
    ].filter(Boolean);
    const place = where ? `“${s.title}” ${where}.` : `“${s.title}” has no text yet.`;
    if (parts.length) api.notifyUndo(`${parts.join(" · ")}. ${place}`);
    else api.notify(`Nothing new on the left to apply. ${place}`);
  };
  act.carryLeft = async () => {
    const s = w.rightScene();
    const done = await carryAcross("text");
    if (!done) return;
    const first = done.result?.graphEdits[0];
    if (first) {
      // show the net that now holds what the draft said
      st.sceneId = first.sceneId;
      st.playhead = first.time;
      act.setLeftMode("net");
      if (stacked()) showPane("graph");
      api.notifyUndo(`${plural(done.applied, "scene")} read into the graph.`);
      return;
    }
    if (!s) { api.notify(done.applied ? `${plural(done.applied, "scene")} read: no relationship change found.` : "Select a scene on the right first: click its heading, a paragraph or a manga page."); return; }
    act.showLeft();
    if (done.applied) api.notifyUndo(`${plural(done.applied, "scene")} read: no relationship change found.`);
    else api.notify(`Nothing new in the draft to apply. “${s.title}” on the stager.`);
  };
  act.openStager = (opts = null) => {
    board.flushEdits();
    const p = api.project;
    if (opts && !Number.isFinite(opts.start)) {
      // an existing scene's board (or the empty board when there is no scene yet)
      const s = p.scenes.find((x) => x.id === opts.sceneId);
      if (s) Object.assign(st, stagerNavigation(p, st, { sceneId: s.id }));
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
    const edit = (kind) => {
      const time = kind === "start", duration = kind === "duration";
      const label = time ? "Scene start time" : duration ? "Scene duration (timeline units)" : "Scene title";
      const field = el("input", (time || duration) ? { type: "number", min: duration ? 0.25 : 0, max: duration ? 100 : 1000, step: "any", required: true, value: duration ? s.duration : s.start }
        : { type: "text", maxlength: 160, required: true, value: s.title });
      const form = el("form", { class: "w-scene-property" }, el("label", {}, label, field),
        duration ? el("p", { class: "w-hint" }, "One timeline unit starts with one panel, rounded up. Crowded text adds panels to keep the artwork clear. Deleted panels stay hidden until restored.") : null);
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
          } else if (duration) current.duration = field.valueAsNumber;
          else setSceneTitle(p, id, field.value.trim());
        }, null, time ? "Move scene" : duration ? "Change scene duration" : "Rename scene");
        if (time && changed) act.rebound(id, before);
      });
      field.focus();
      field.select();
    };
    const pop = popover(event?.clientX ?? rect.left + rect.width / 2, event?.clientY ?? rect.bottom,
      el("div", { class: "w-ghost-menu w-context-actions" },
        option("Rename scene", () => edit("title")),
        option("Change start time", () => edit("start")),
        option("Change duration", () => edit("duration")),
        option("Preview manga", () => { act.openStager({ sceneId: id }); act.leaveStager("manga"); }),
        option("Preview AI prompt", () => art.showScenePrompt(id)),
        st.leftMode === "stager" && !stacked() ? option(st.focus ? "Split view" : "Expand canvas", () => act.toggleFocus()) : null,
        ...board.sceneActions(id).map(([label, run, danger]) => option(label, run, danger)),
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
    if (st.leftMode === "stager") board.el.querySelector('[data-view="stager"]')?.focus();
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
  const logMangaOpened = () => w.log("manga_tab_opened", { status: mangaStatus(api.project, w.plans).text, scenes: api.project.scenes.length });
  act.setTab = (tab) => {
    if (tab === st.tab) return;
    const scene = w.rightScene();
    if (tab === "manga") logMangaOpened();
    st.tab = tab;
    if (!stacked() && st.leftMode !== "stager") act.focusDocument(documentFocus[tab]);
    refresh();
    if (scene) draft.reveal(scene.id, { refresh: false });
  };

  // ---------------------------------------------------------------- text edited in the manga
  act.moveMangaThought = (data, position) => {
    let ok = false;
    const saved = api.commit(() => {
      ok = setMangaThoughtPosition(api.project, data, position);
      if (!ok) throw new Error("This thought changed. Open its current panel and try again.");
    }, null, position === null ? "Reset thought position" : "Move thought bubble");
    if (!ok) return false;
    if (saved === false) return true;
    w.refreshReader?.();
    api.notifyUndo(position === null ? "Restored automatic thought placement." : "Moved the thought bubble.");
    return true;
  };
  act.moveMangaSpeech = (data, position) => {
    let ok = false;
    const saved = api.commit(() => {
      ok = setMangaSpeechPosition(api.project, data, position);
      if (!ok) throw new Error("This speech bubble changed. Open its current panel and try again.");
    }, null, position === null ? "Reset speech position" : "Move speech bubble");
    if (!ok) return false;
    if (saved === false) return true;
    w.refreshReader?.();
    api.notifyUndo(position === null ? "Restored automatic speech placement." : "Moved the speech bubble.");
    return true;
  };
  act.editMangaText = (data, { text, speakerId, textChanged, bubbleSide, thoughtImage, thoughtImageFile, signal }) => {
    if (textChanged === false) {
      const target = { ...data, speaker: speakerId || data.speaker };
      if (thoughtImageFile) return uploadMangaThoughtImage(api, target, thoughtImageFile, { signal }).then(() => {
        w.refreshReader?.(); api.notify("Added a picture to the thought cloud. Your writing is unchanged."); return true;
      }).catch(error => { if (!signal?.aborted) api.notify(error.message || "The thought image could not be saved."); return false; });
      let ok = true;
      if (thoughtImage !== undefined && !isMangaThoughtTarget(api.project, target)) {
        api.notify("This thought changed. Open its current panel and try again."); return false;
      }
      if (bubbleSide !== undefined || thoughtImage !== undefined) api.commit(() => {
        if (thoughtImage !== undefined) ok = setMangaThoughtImage(api.project, target, thoughtImage);
        if (ok && bubbleSide !== undefined) ok = setMangaBubbleSide(api.project, target, bubbleSide);
        if (!ok) throw new Error("This thought picture or position could not be saved. Open its current panel and try again.");
      }, null, thoughtImage !== undefined ? thoughtImage ? "Set thought picture" : "Restore thought text" : "Move character bubble");
      w.refreshReader?.();
      if (!ok) { api.notify("This bubble’s position could not be saved. Open the current panel and try again."); return false; }
      if (thoughtImage !== undefined) api.notify(thoughtImage ? "Filled the thought cloud with a picture. Your writing is unchanged." : "Restored the thought text.");
      else if (bubbleSide !== undefined) api.notify(bubbleSide === "auto" ? "Restored automatic bubble placement." : "Moved the character’s bubble.");
      return true;
    }
    const index = Number(data.index);
    let ok = false;
    const label = { para: "Edit narration in manga", line: "Edit speech balloon", title: "Rename scene", booktitle: "Rename chapter", storytitle: "Rename book" }[data.edit];
    api.commit(() => {
      const p = api.project;
      if (data.edit === "para" && data.sentence !== undefined && data.sentence !== "") ok = setSentence(p, data.scene, index, Number(data.sentence), text);
      else if (data.edit === "para") ok = setParagraph(p, data.scene, index, text);
      else if (data.edit === "line") ok = setDialogueLine(p, data.scene, index, { text, speakerId });
      else if (data.edit === "title") ok = setSceneTitle(p, data.scene, text);
      else if (data.edit === "storytitle" && text) { p.title = text.slice(0, 200); ok = true; }
      else if (data.edit === "booktitle" && text) {
        const rest = (p.subtitle || "").split("·").slice(1).join("·").trim();
        p.subtitle = (rest ? `${text} · ${rest}` : text).slice(0, 300);
        ok = true;
      }
    }, null, label);
    w.refreshReader?.();
    if (!ok) { api.notify("This edit could not be saved. Keep the complete scene draft and dialogue under 20,000 characters each. Your original text is unchanged."); return false; }

    if (data.edit === "para")
      api.notify(text ? "Changed in the draft too. It stays highlighted until you Sync." : "Removed that paragraph from the draft.");
    else if (data.edit === "line") api.notify(text ? "Updated the scene’s dialogue." : "Removed the line from the scene’s dialogue.");
    return true;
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
        ? `A key is ready in this tab. Sync uses ${ai.model}; Sync opens a review; the arrows apply their chosen direction unless both sides changed.`
        : "Connect your key for natural-language Sync and artwork. Sync stops if the model cannot finish; your story stays unchanged."),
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
        try { forgetKey(); closePopover(); refresh(); api.notify("Key forgotten. Connect a key when you want to use Sync again."); }
        catch (err) { error.hidden = false; error.textContent = err.message; }
      } }, "Forget key") : null,
    ), { onClose: () => { key.value = ""; } });
  }
  function helpMenu() {
    if (helpDialog) return;
    closePopover();
    helpDialog = openHelp({ onClose: () => { helpDialog = null; if (!destroyed) menuBtn.focus(); } });
  }

  // ---------------------------------------------------------------- focus mode
  // The stager fills the Writing view: the draft and the arrows step aside; the
  // timeline stays below to move between scenes. View state only: the project,
  // the saved pane sizes and the cards are not touched, and Esc restores it.
  act.toggleFocus = (on = !st.focus) => {
    if (on && st.leftMode !== "stager") return;
    st.focus = !!on;
    if (st.focus && stacked()) showPane("graph");
    refresh();
  };
  // Esc leaves focus mode, unless something else is using Esc right now
  const onFocusEsc = (e) => {
    if (e.key !== "Escape" || !root.isConnected || st.preview) return;
    if (document.querySelector(".w-popover, .w-modal-backdrop, [role=dialog], .modal-backdrop")) return;
    if (draft.cancelMangaGesture()) { e.preventDefault(); e.stopPropagation(); return; }
    if (board.cancelGesture()) { e.preventDefault(); e.stopPropagation(); return; }
    if (st.documentFocus) {
      act.toggleDocumentFocus(false);
      return;
    }
    if (st.leftMode !== "stager") return;
    if (st.linkFrom) return;
    if (board.closeOverlay()) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (board.clearCanvasMode()) return;
    if (st.focus && !stacked()) act.toggleFocus(false); // expanded canvas → back to the split
    else if (st.focus) act.leaveStager();
  };
  document.addEventListener("keydown", onFocusEsc, true);

  // ---------------------------------------------------------------- keyboard
  const onKey = (e) => {
    if (e.key === "Escape" && st.preview) { hidePreview(); return; }
    if (!root.isConnected || document.querySelector(".w-modal-backdrop")) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (st.documentFocus || st.leftMode !== "net" || (stacked() && st.pane !== "graph")) return;
    const tool = { v: "select", h: "pan", n: "add", c: "connect", x: "delete" }[e.key.toLowerCase()];
    if (tool) { w.setTool(tool); }
  };
  document.addEventListener("keydown", onKey);

  const unsubscribeAI = onAIChange(refresh);
  refreshAIStatus().then(refresh);
  refresh();
  return {
    update() { pruneQuietly(); refresh(); },
    buildManga: () => art.build(),
    mangaOptions: () => ({ rtl: false, art: st.showArt ?? true }),
    flushEdits,
    focusScene: (id) => w.selectScene(id),
    destroy() { destroyed = true; syncBar.remove(); st.syncAbort?.abort(); linker.destroy(); narrow.removeEventListener("change", onNarrow); clearTimeout(planTimer); clearTimeout(pressTimer); document.removeEventListener("pointerdown", onOutside, true); unsubscribeAI(); syncDialog?.close(); helpDialog?.close(); document.removeEventListener("keydown", onKey); document.removeEventListener("keydown", onFocusEsc, true); netView.destroy(); board.destroy(); timeline.destroy(); draft.destroy(); art.destroy(); closePopover(); },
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
