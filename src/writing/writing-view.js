// The Writing view (proposal Figure 1): relation net and story timeline on the
// left, the chapter draft and notes on the right, coupled in both directions:
//   Suggest writing update  graph → text  (suggested sentences, Accept / Reject)
//   Update graph from text  text → graph  (dashed proposals + a proposed net)
// It works on the Studio's project, undo history and storage through `api`.

import { el, icon, ICONS, popover, closePopover, modal } from "./writing-dom.js";
import { activeNet, netAt, setRelation, reconcileScenes } from "../model.js";
import { refreshPanels } from "../sync.js";
import {
  ensureWriting, graphChanges, addSuggestions, acceptSuggestion, rejectSuggestion, regenerateText,
  unsyncedParagraphs, inferWithRules, buildProposal, proposalSummary, confirmProposal, discardProposal,
  setItemStatus, markParagraphsSynced, newPersona, netName, netsByTime, sceneAt, scenesByTime, round1,
  contextFor, pruneWriting, sceneEnd, setParagraph, setSentence, setDialogueLine, setSceneTitle, newSceneAt, freeSlot,
} from "./writing-model.js";
import { escapeRe } from "./writing-rules.js";
import { createNetView } from "./writing-net.js";
import { createTimeline } from "./writing-timeline.js";
import { createDraft } from "./writing-draft.js";
import { createBoard } from "./writing-board.js";
import { loadLayout, saveLayout, makeSplitter } from "./writing-split.js";
import { createArtTools } from "./manga-ai-art.js";
import { ai, refreshAIStatus, useAI, setAIEnabled, connectKey, aiSuggest, aiInfer } from "./writing-ai.js";
import { logEvent, studyLog, startSession, summary, exportLog } from "./study-log.js";

export function mountWriting(root, api) {
  const st = { playhead: 0, tab: "writing", tool: "select", selection: null, connectFrom: null, pan: {}, sceneId: null, busy: {}, focusKey: null, leftMode: "net", sketching: false, linkFrom: null, rightSceneId: null };
  const w = { api, st, act: {} };
  const act = w.act;
  const p0 = api.project;
  st.sceneId = scenesByTime(p0)[0]?.id || null;
  st.playhead = scenesByTime(p0)[0]?.start ?? 0;
  st.rightSceneId = st.sceneId; // each side has its own scene; the arrows carry it across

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
  w.pendingChanges = () => graphChanges(api.project).length;
  w.unsyncedCount = () => (api.project.writing?.proposal ? 0 : unsyncedParagraphs(api.project).length);
  w.log = (type, detail) => logEvent(type, detail);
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
  w.panelMenu = art.panelMenu;
  const netView = createNetView(w);
  const board = createBoard(w);
  const timeline = createTimeline(w);
  const draft = createDraft(w);
  const aiChip = el("button", { type: "button", class: "w-ai-chip", onclick: (e) => aiMenu(e.clientX, e.clientY) });
  const menuBtn = el("button", { type: "button", class: "w-icon-btn", title: "Study session and help", "aria-label": "Study session and help", onclick: (e) => studyMenu(e.clientX, e.clientY) }, icon(ICONS.more, 18));
  draft.tabs.append(el("div", { class: "w-tab-spacer" }), aiChip, menuBtn);
  const gutter = el("div", { class: "w-gutter" },
    el("button", { type: "button", class: "w-gutter-btn", title: "Show the scene selected on the left in the draft or manga", "aria-label": "Show the left scene on the right", onclick: () => act.showRight() }, icon(ICONS.right, 18)),
    el("button", { type: "button", class: "w-gutter-btn", title: "Show the scene selected on the right on the stager", "aria-label": "Show the right scene on the left", onclick: () => act.showLeft() }, icon(ICONS.left, 18)));
  const hsplit = el("div", { class: "w-hsplit" }, el("span", { class: "w-grip" }));
  const leftCol = el("div", { class: "w-left" }, netView.el, board.el, hsplit, timeline.el);
  const main = el("div", { class: "w-main" }, leftCol, gutter, el("div", { class: "w-right" }, draft.el));
  root.replaceChildren(main, netView.datalist);

  // ---------------------------------------------------------------- resizable panes
  const lay = loadLayout();
  const stacked = () => window.matchMedia("(max-width: 980px)").matches;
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
    done: () => { saveLayout(lay); w.log("layout_resized", { pane: "columns" }); },
  });
  makeSplitter(hsplit, {
    axis: "y", label: "Resize the relation net or stager and the timeline",
    get: () => topPane().getBoundingClientRect().height,
    set: (px) => {
      const max = stacked() ? Math.max(260, window.innerHeight * 1.4) : leftCol.clientHeight - hsplit.offsetHeight - 120;
      lay.top = Math.round(clamp(px, 200, max));
      applyLayout();
    },
    reset: () => { delete lay.top; applyLayout(); },
    done: () => { saveLayout(lay); w.log("layout_resized", { pane: "left" }); },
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
    done: () => { saveLayout(lay); w.log("layout_resized", { pane: "notes" }); },
  });
  applyLayout();

  function refresh() {
    const staging = st.leftMode === "stager";
    netView.el.hidden = staging;
    board.el.hidden = !staging;
    if (staging) board.render(); else netView.render();
    timeline.render();
    draft.render();
    aiChip.textContent = useAI() ? `AI · ${ai.model}` : "Offline rules";
    aiChip.classList.toggle("on", useAI());
  }
  w.refresh = refresh;
  w.refreshCounts = () => { if (st.leftMode === "net") netView.render(); draft.render(); };

  // ---------------------------------------------------------------- graph → text
  const personasPayload = (p) => p.personas.map(({ id, name, role, description }) => ({ id, name, role, description: description.slice(0, 600) }));
  const netPayload = (n) => ({ label: n.label, time: n.time, personaIds: [...n.personaIds], relations: n.relations.map(({ from, to, label }) => ({ from, to, label })) });
  const changePayload = (c) => ({ type: c.type, from: c.from ?? null, to: c.to ?? null, personaId: c.personaId ?? null, label: c.label ?? null, previous: c.previous ?? null });
  async function modelSentences(changes, avoid = []) {
    const p = api.project;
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
  act.suggest = async () => {
    const changes = graphChanges(api.project);
    if (!changes.length) {
      api.notify(api.project.writing?.suggestions?.length ? "Review the suggestions in the draft first." : "The draft already reflects the graph. Edit a persona or relation first.");
      return;
    }
    w.log("suggest_requested", { changes: changes.length, ai: useAI() });
    st.busy.suggest = true;
    st.tab = "writing";
    refresh();
    let texts = null;
    if (useAI()) {
      try { texts = await modelSentences(changes); } catch (err) { api.notify(`${err.message} Offline rules wrote the suggestions instead.`); }
    }
    st.busy.suggest = false;
    const still = new Set(graphChanges(api.project).map((c) => c.netId + c.key));
    const keep = changes.map((c, i) => [c, texts?.[i]]).filter(([c]) => still.has(c.netId + c.key));
    let made = [];
    api.commit(() => { made = addSuggestions(api.project, keep.map(([c]) => c), texts ? keep.map(([, t]) => t) : null, texts ? "model" : "rules"); }, null, "Suggest writing update");
    if (made[0]) {
      st.sceneId = made[0].sceneId;
      st.rightSceneId = made[0].sceneId;
      refresh();
      requestAnimationFrame(() => root.querySelector(`[data-w-sug="${made[0].id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
    }
  };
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
    w.log("suggestion_regenerated", { ai: useAI() });
  };

  // ---------------------------------------------------------------- text → graph
  async function modelInfer(list, t) {
    const p = api.project;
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
  act.infer = async ({ paras = null, time = null, source = "button" } = {}) => {
    const p = api.project;
    if (p.writing?.proposal) { api.notify("Confirm or discard the proposal on the relation net first."); return; }
    const list = paras || unsyncedParagraphs(p);
    if (!list.length) { api.notify("Nothing new to read. Type or edit a sentence in the draft first; new text is highlighted in yellow."); return; }
    const t = round1(time ?? Math.max(...list.map((x) => x.time)));
    w.log("graph_update_requested", { paragraphs: list.length, source, ai: useAI() });
    st.busy.infer = true;
    refresh();
    let inferred = null;
    let from = "rules";
    if (useAI()) {
      try { inferred = await modelInfer(list, t); from = "model"; } catch (err) { api.notify(`${err.message} Offline rules read the text instead.`); }
    }
    if (!inferred) inferred = inferWithRules(api.project, list);
    st.busy.infer = false;
    const prop = buildProposal(api.project, { paras: list, time: t, inferred, source: from });
    if (!prop) {
      api.commit(() => {
        const by = new Map();
        for (const x of list) by.set(x.sceneId, [...(by.get(x.sceneId) || []), x.text]);
        for (const [sid, texts] of by) markParagraphsSynced(api.project, sid, texts);
      }, null, "Read draft");
      api.notify("The new text doesn’t change the relation net. It is now marked as read.");
      return;
    }
    api.commit(() => { ensureWriting(api.project).proposal = prop; }, null, "Propose graph update");
    st.leftMode = "net";
    st.playhead = prop.time;
    st.selection = null;
    st.tool = "select";
    refresh();
    api.notify(`Proposed from text: ${proposalSummary(prop)} at t=${prop.time}. Click a dashed item to accept or reject it, or use Confirm all.`);
  };
  act.confirmProposal = () => {
    const prop = api.project.writing?.proposal;
    if (!prop) return;
    let label = "";
    const ok = api.commit(() => { const net = confirmProposal(api.project); label = netName(api.project, net); }, null, "Confirm proposed graph");
    if (ok !== false && label) {
      st.playhead = prop.time;
      refresh();
      api.notify(`${label} now holds the change from t=${prop.time}.`);
      w.log("proposal_confirmed", { items: prop.items.filter((i) => i.status !== "rejected").length, source: prop.source });
    }
  };
  act.discardProposal = () => {
    api.commit(() => discardProposal(api.project), null, "Discard proposed graph");
    w.log("proposal_discarded");
    api.notify("Kept your text; the relation net is unchanged.");
  };
  act.proposalItem = (id, status) => {
    let next = null;
    api.commit(() => { next = setItemStatus(api.project, id, status); }, null, status === "accepted" ? "Accept proposed item" : "Reject proposed item");
    w.log(status === "accepted" ? "proposal_item_accepted" : "proposal_item_rejected");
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
  const graphEdit = (kind) => w.log("graph_edit", { kind });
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
      graphEdit("net_added");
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
    graphEdit("net_deleted");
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
      graphEdit("persona_added");
    }
  };
  act.bringPersona = (pid, world) => {
    inNet((n) => { if (!n.personaIds.includes(pid)) { n.personaIds.push(pid); n.nodes[pid] = [round1(world.x / 8), round1(world.y / 5)]; } }, "Bring persona into net");
    graphEdit("persona_brought");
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
    graphEdit("persona_removed");
  };
  act.renamePersona = (id, name) => {
    const p = api.project;
    const q = p.personas.find((x) => x.id === id);
    if (!q) return;
    if (p.personas.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) { api.notify("Another persona already has that name."); refresh(); return; }
    const old = q.name;
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(old)}(?![\\p{L}\\p{N}_])`, "gu");
    let touched = 0;
    api.commit(() => {
      const pp = api.project;
      const qq = pp.personas.find((x) => x.id === id);
      qq.name = name.slice(0, 80);
      for (const s of pp.scenes) {
        for (const k of ["draft", "action", "dialogue"]) if (re.test(s[k])) { s[k] = s[k].replace(re, qq.name); touched++; }
        if (s.sync) {
          s.sync.draft = s.sync.draft.replace(re, qq.name);
          s.sync.names = (s.sync.names || []).map((x) => (x.id === id ? { ...x, name: qq.name } : x));
        }
      }
      for (const g of pp.writing?.suggestions || []) { g.text = g.text.replace(re, qq.name); g.from = g.from.replace(re, qq.name); }
    }, null, "Rename persona");
    api.notify(touched ? `Renamed ${old} to ${name} throughout the draft.` : `Renamed ${old} to ${name}.`);
    graphEdit("persona_renamed");
  };
  act.connect = (from, to, x, y) => {
    let relId = null;
    inNet((n, p) => {
      const ex = n.relations.find((r) => (r.from === from && r.to === to) || (r.from === to && r.to === from));
      relId = ex ? ex.id : setRelation(p, n, from, to, "Unknown").id;
    }, "Connect personas");
    st.tool = "select";
    if (relId) { w.edgeMenu(relId, x, y); graphEdit("relation_added"); }
  };
  act.relabel = (relId, label) => {
    inNet((n) => { const r = n.relations.find((x) => x.id === relId); if (r) r.label = label.slice(0, 120); }, "Edit relationship");
    graphEdit("relation_changed");
  };
  act.swapRelation = (relId) => {
    inNet((n) => { const r = n.relations.find((x) => x.id === relId); if (r) [r.from, r.to] = [r.to, r.from]; }, "Swap relationship direction");
    graphEdit("relation_swapped");
  };
  act.deleteRelation = (relId) => {
    inNet((n) => { n.relations = n.relations.filter((r) => r.id !== relId); }, "Delete relationship");
    st.selection = null;
    refresh();
    graphEdit("relation_deleted");
  };

  // ---------------------------------------------------------------- scenes
  // The stager is a collage board shown in place of the relation net (Fig. 1c).
  act.setLeftMode = (mode) => {
    st.leftMode = mode === "stager" ? "stager" : "net";
    st.linkFrom = null;
    st.sketching = false;
    closePopover();
    refresh();
  };
  act.showNet = (t) => { st.playhead = round1(Math.max(0, t)); act.setLeftMode("net"); };
  // The arrows between the panes carry the selected scene across (→ left to right, ← right to left).
  act.showRight = () => {
    const s = w.currentScene();
    if (!s) { api.notify("Select a scene on the left first: tap it on the timeline."); return; }
    st.rightSceneId = s.id;
    const where = draft.reveal(s.id);
    if (stacked()) draft.el.scrollIntoView({ block: "start", behavior: "smooth" }); // panes are stacked: go down to it
    api.notify(where ? `“${s.title}” ${where}.` : `“${s.title}” has no text yet. Write it in the draft, under its heading.`);
    w.log("show_right", { scene: s.id, tab: st.tab });
  };
  act.showLeft = () => {
    const s = w.rightScene();
    if (!s) { api.notify("Select a scene on the right first: click its heading, a paragraph or a manga page."); return; }
    st.sceneId = s.id;
    if (st.playhead < s.start || st.playhead > sceneEnd(s)) st.playhead = s.start;
    act.setLeftMode("stager");
    board.el.classList.remove("w-flash");
    void board.el.offsetWidth;
    board.el.classList.add("w-flash");
    if (stacked()) board.el.scrollIntoView({ block: "start", behavior: "smooth" });
    api.notify(`“${s.title}” on the stager.`);
    w.log("show_left", { scene: s.id, tab: st.tab });
  };
  act.openStager = (opts = null) => {
    const p = api.project;
    if (opts && !Number.isFinite(opts.start)) {
      // an existing scene's board (or the empty board when there is no scene yet)
      const s = p.scenes.find((x) => x.id === opts.sceneId);
      if (s) { st.sceneId = s.id; if (st.playhead < s.start || st.playhead > sceneEnd(s)) st.playhead = s.start; }
      act.setLeftMode("stager");
      return;
    }
    const slot = opts ? { start: round1(Math.max(0, opts.start)), end: round1(Math.max(opts.start + 0.25, opts.end)) } : freeSlot(p, st.playhead);
    let id = null;
    const ok = api.commit(() => { id = newSceneAt(api.project, slot.start, slot.end).id; reconcileScenes(api.project); }, null, "Add scene");
    if (ok === false || !id) return;
    st.sceneId = id;
    st.playhead = slot.start;
    st.tab = "writing";
    w.log("scene_added", { start: slot.start, end: slot.end, from: opts ? "range" : "button" });
    act.setLeftMode("stager");
    requestAnimationFrame(() => { const t = root.querySelector(".w-board-title"); t?.focus(); t?.select(); });
    api.notify(`New scene at t ${slot.start}–${slot.end}. Name it, then stick on whatever belongs to it.`);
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
  act.setTab = (tab) => { st.tab = tab; refresh(); };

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
    w.log("text_edit", { source: "manga", field: data.edit, removed: !text });
    if (data.edit === "para")
      api.notify(text ? "Changed in the draft too. It stays highlighted until Update graph from text." : "Removed that paragraph from the draft.");
    else if (data.edit === "line") api.notify(text ? "Updated the scene’s dialogue." : "Removed the line from the scene’s dialogue.");
  };

  // ---------------------------------------------------------------- build manga
  act.buildManga = () => {
    const p = api.project;
    const unsynced = unsyncedParagraphs(p).length;
    const changes = graphChanges(p).length;
    const pending = (p.writing?.suggestions?.length || 0) + (p.writing?.proposal ? 1 : 0);
    const build = () => {
      api.commit(() => { for (const s of api.project.scenes) refreshPanels(api.project, s); }, null, "Build manga");
      st.tab = "manga";
      refresh();
      w.log("manga_built", { unsynced, changes, pending });
    };
    if (!unsynced && !changes && !pending) { build(); return; }
    const parts = [
      unsynced && `${unsynced} paragraph${unsynced > 1 ? "s are" : " is"} not yet in the graph`,
      changes && `${changes} graph edit${changes > 1 ? "s are" : " is"} not yet in the draft`,
      pending && `${pending} suggestion${pending > 1 ? "s are" : " is"} waiting for you`,
    ].filter(Boolean);
    const dlg = modal(el("div", { class: "w-confirm" },
      el("h2", {}, "Build manga now?"),
      el("p", {}, `${parts.join("; ")}. Panels are built from the current draft and nets, so they may not match.`),
      el("div", { class: "w-row w-end" },
        el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Review first"),
        el("button", { type: "button", class: "w-btn w-primary", onclick: () => { dlg.close(); build(); } }, "Build anyway"))), { label: "Build manga" });
  };

  // ---------------------------------------------------------------- menus
  function aiMenu(x, y) {
    const key = el("input", { type: "password", placeholder: "sk-…", autocomplete: "off", "aria-label": "OpenAI API key" });
    const toggle = el("input", { type: "checkbox", checked: ai.enabled, disabled: !ai.configured });
    toggle.addEventListener("change", () => { setAIEnabled(toggle.checked); refresh(); });
    popover(x, y, el("div", { class: "w-ai-menu" },
      el("div", { class: "w-pop-title" }, "Suggestions come from"),
      el("p", { class: "w-hint" }, ai.configured
        ? `The local server is connected to ${ai.model}. Every model result still waits for your Accept or Confirm.`
        : "Offline rules: explicit names and relationship words only. Connect an OpenAI key to read natural writing."),
      el("label", { class: "w-check" }, toggle, ` Use ${ai.model || "the model"} when connected`),
      ai.configured ? null : el("div", { class: "w-row" }, key, el("button", { type: "button", class: "w-btn w-primary w-small", onclick: async () => {
        try { await connectKey(key.value); closePopover(); refresh(); api.notify(`Connected. Suggestions now use ${ai.model}.`); } catch (err) { api.notify(err.message); }
      } }, "Connect")),
      el("p", { class: "w-hint" }, "Keys stay in the local server’s memory, never in the browser or project files."),
    ));
  }
  function studyMenu(x, y) {
    const l = studyLog();
    const pid = el("input", { value: l.participant, placeholder: "P01", maxlength: 40, "aria-label": "Participant ID" });
    const cond = el("select", { "aria-label": "Condition" }, ...["mangamation", "baseline-chat"].map((c) => el("option", { value: c, selected: c === l.condition }, c)));
    const s = summary();
    popover(x, y, el("div", { class: "w-study-menu" },
      el("div", { class: "w-pop-title" }, "Study session"),
      el("div", { class: "w-row" }, pid, cond, el("button", { type: "button", class: "w-btn w-small", onclick: () => { startSession(pid.value.trim(), cond.value); closePopover(); api.notify("Started a new study session log."); } }, "New session")),
      el("p", { class: "w-hint" }, `Session ${l.session} · ${l.events.length} events · drafting ${s.drafting_minutes} min · ${s.regenerations} regenerations · ${s.suggestions_accepted} accepted / ${s.suggestions_rejected} rejected`),
      el("div", { class: "w-row" },
        el("button", { type: "button", class: "w-btn w-small", onclick: () => exportLog() }, "Export log (JSON)"),
        el("a", { class: "w-btn w-small", href: "./baseline.html", target: "_blank", rel: "noopener" }, "Open chat baseline ↗")),
      el("div", { class: "w-pop-title" }, "How the coupling works"),
      el("p", { class: "w-hint" }, "Edit the net, then Suggest writing update: sentences appear in teal for you to accept or reject. Write in the draft (yellow = not yet in the graph), then Update graph from text: dashed nodes and edges appear on the net with a proposed net on the timeline."),
    ));
  }

  // ---------------------------------------------------------------- keyboard
  const onKey = (e) => {
    if (!root.isConnected || document.querySelector(".w-modal-backdrop")) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (st.leftMode !== "net") return;
    const tool = { v: "select", h: "pan", n: "add", c: "connect", x: "delete" }[e.key.toLowerCase()];
    if (tool) { w.setTool(tool); }
  };
  document.addEventListener("keydown", onKey);

  refreshAIStatus().then(refresh);
  refresh();
  return {
    update() { pruneQuietly(); refresh(); },
    buildManga: () => act.buildManga(),
    focusScene: (id) => w.selectScene(id),
    destroy() { document.removeEventListener("keydown", onKey); closePopover(); },
  };
  function pruneQuietly() {
    const p = api.project;
    ensureWriting(p);
    if (st.sceneId && !p.scenes.some((s) => s.id === st.sceneId)) st.sceneId = null;
    if (st.rightSceneId && !p.scenes.some((s) => s.id === st.rightSceneId)) st.rightSceneId = null;
    if (st.linkFrom && !w.currentScene()?.board?.notes.some((n) => n.id === st.linkFrom)) st.linkFrom = null;
    if (st.selection) {
      const n = w.viewedNet();
      if (!n || (st.selection.kind === "node" ? !n.personaIds.includes(st.selection.id) : !n.relations.some((r) => r.id === st.selection.id))) st.selection = null;
    }
  }
}
