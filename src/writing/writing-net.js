// Relation net canvas for the Writing view (Figure 1a, left): the net in force at
// the playhead, edited with Select / Pan / Add node / Connect / Delete, plus the
// dashed proposals that "Update graph from text" places on it (Figure 1d).

import { el, svg, icon, ICONS, popover, closePopover } from "./writing-dom.js";
import { isMutual, nodeLabel, netName, netEnd, pairKey, proposalSummary, round1 } from "./writing-model.js";
import { netChanges } from "./writing-link.js";

const CHANGE_MS = 1800; // how long a relationship that changed with the net keeps pulsing

const SX = 8, SY = 5; // preserve the coordinates of existing saved projects
const PRESETS = ["Allies", "Mentor", "Unknown", "Strangers", "Rivals", "Pursues", "Friends", "Family", "Protects", "Betrays", "Enemies", "Distrust"];
const TOOLS = [
  ["select", "Select", ICONS.select, "V"],
  ["pan", "Pan", ICONS.pan, "H"],
  ["add", "Add node", ICONS.add, "N"],
  ["connect", "Connect", ICONS.connect, "C"],
  ["delete", "Delete", ICONS.trash, "X"],
];
const nodeW = (label) => Math.max(116, Math.min(220, 26 + label.length * 9));
const NODE_H = 42;

export function createNetView(w) {
  const { api, st, act } = w;
  const toolbar = el("div", { class: "w-toolbar", role: "toolbar", "aria-label": "Relation net tools" });
  const canvasSvg = svg("svg", { class: "w-net-svg", tabindex: "0", role: "application", "aria-label": "Relation net canvas" });
  const inspector = el("div", { class: "w-inspector", hidden: true });
  const empty = el("div", { class: "w-net-empty", hidden: true });
  const canvasWrap = el("div", { class: "w-canvas" }, canvasSvg, inspector, empty);
  const badge = el("button", { class: "w-net-badge", type: "button", title: "Rename or retime this relation net" });
  const propCaption = el("span", { class: "w-prop-caption" });
  const confirmBtn = el("button", { class: "w-btn w-primary", type: "button", onclick: () => act.confirmProposal() }, "Confirm all");
  const discardBtn = el("button", { class: "w-btn", type: "button", onclick: () => act.discardProposal() }, "Discard");
  const propBox = el("div", { class: "w-prop-actions" }, propCaption, el("div", { class: "w-prop-buttons" }, confirmBtn, discardBtn));
  const root = el("section", { class: "w-net", "aria-label": "Relation net" },
    el("div", { class: "w-pane-head w-net-head" },
      w.leftTabs("net").tabs,
      toolbar,
      badge),
    el("div", { class: "w-net-body" }, canvasWrap),
    propBox,
  );

  for (const [id, label, d, key] of TOOLS)
    toolbar.appendChild(el("button", { type: "button", class: "w-tool", "data-tool": id, title: `${label} (${key})`, "aria-label": `${label} (${key})`, "aria-pressed": "false", onclick: () => setTool(id) }, icon(d, 18), el("span", { class: "w-tool-label" }, label)));
  function setTool(t) { st.tool = t; st.connectFrom = null; render(); }
  w.setTool = setTool;

  badge.addEventListener("click", (e) => netMenu(e.clientX, e.clientY));

  // ---------------------------------------------------------------- geometry
  const project = () => api.project;
  const net = () => w.viewedNet();
  const fittedMembers = new Map();
  // Moving the playhead across a ◆ swaps the net: what differs from the previous
  // one pulses for a moment, so the change is seen rather than hunted for.
  let shownNet = null;
  let changed = null;
  const snapshot = (n) => ({ id: n.id, personaIds: [...n.personaIds], relations: n.relations.map(({ from, to, label }) => ({ from, to, label })) });
  /** Pulse an element that changed with the net, continuing the animation across re-renders. */
  const pulse = (node, age) => { node.classList.add("w-changed"); node.style.animationDelay = `-${Math.round(age)}ms`; return node; };
  const view = () => {
    const n = net();
    if (!n) return { x: 0, y: 0, k: 1 };
    if (!st.pan[n.id]) st.pan[n.id] = fitView(n);
    return st.pan[n.id];
  };
  function fitView(n) {
    const pts = n.personaIds.map((id) => n.nodes[id]).filter(Boolean);
    const r = canvasSvg.getBoundingClientRect();
    const W = r.width || 600, H = r.height || 320;
    if (!pts.length) return { x: W / 2 - 50 * SX, y: H / 2 - 30 * SY, k: 1 };
    const xs = pts.map((p) => p[0] * SX), ys = pts.map((p) => p[1] * SY);
    const minX = Math.min(...xs) - 120, maxX = Math.max(...xs) + 120, minY = Math.min(...ys) - 60, maxY = Math.max(...ys) + 90;
    const k = Math.min(1.15, W / (maxX - minX), H / (maxY - minY));
    return { k, x: W / 2 - ((minX + maxX) / 2) * k, y: H / 2 - ((minY + maxY) / 2) * k };
  }
  const toWorld = (e) => {
    const r = canvasSvg.getBoundingClientRect();
    const v = view();
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
  };
  const readableScale = () => Math.max(1, 0.85 / view().k);
  const displayWidth = (label) => nodeW(label) * readableScale();
  const displayHeight = () => NODE_H * readableScale();
  const posOf = (n, id) => ({ x: n.nodes[id][0] * SX, y: n.nodes[id][1] * SY });

  function boxEdge(c, w2, h2, toward) {
    const dx = toward.x - c.x, dy = toward.y - c.y;
    if (!dx && !dy) return { ...c };
    const s = Math.min(w2 / Math.abs(dx || 1e-9), h2 / Math.abs(dy || 1e-9));
    return { x: c.x + dx * s, y: c.y + dy * s };
  }

  // ---------------------------------------------------------------- render
  function render() {
    const p = project();
    const n = net();
    for (const b of toolbar.children) {
      const on = b.dataset.tool === st.tool;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    canvasWrap.dataset.tool = st.tool;
    const prop = p.writing?.proposal;
    propBox.hidden = !prop;
    if (prop) propCaption.textContent = `Proposed from text: ${proposalSummary(prop)}`;

    if (!n) { canvasSvg.replaceChildren(); return; }
    if (shownNet && shownNet.id !== n.id && p.nets.some((x) => x.id === shownNet.id)) {
      const c = netChanges(shownNet, n);
      changed = c.pairs.size || c.nodes.size ? { ...c, netId: n.id, at: performance.now() } : null;
    }
    shownNet = snapshot(n);
    const age = changed?.netId === n.id ? performance.now() - changed.at : Infinity;
    const fresh = age < CHANGE_MS;
    // Characters can be added from Cast while the graph is hidden.
    const previous = fittedMembers.get(n.id);
    if (previous && n.personaIds.some((id) => !previous.has(id))) w.refit();
    fittedMembers.set(n.id, new Set(n.personaIds));
    const end = netEnd(p, n);
    badge.replaceChildren(
      el("span", { class: "w-diamond-mini" }, "◆"),
      el("strong", {}, netName(p, n)),
      el("span", {}, ` · t ${n.time}${end === null ? " onward" : `–${end}`} · ${n.label}`),
    );

    const v = view();
    const defs = svg("defs", {},
      marker("w-arrow", "#2b2b2b"), marker("w-arrow-sel", "var(--w-accent-ink)"), marker("w-arrow-ghost", "var(--w-accent-ink)"),
      svg("pattern", { id: "w-dots", width: 18, height: 18, patternUnits: "userSpaceOnUse" }, svg("circle", { cx: 1, cy: 1, r: 1, fill: "#dcdcdf" })),
    );
    const g = svg("g", { transform: `translate(${v.x} ${v.y}) scale(${v.k})` });
    const ghosts = ghostItems(p, n);

    // edges
    const relabel = new Map(ghosts.filter((i) => i.kind === "relation" && i.previous).map((i) => [pairKey(i.from, i.to), i]));
    const removed = new Set(ghosts.filter((i) => i.kind === "remove").map((i) => pairKey(i.from, i.to)));
    const groups = new Map();
    for (const r of n.relations) {
      const k = pairKey(r.from, r.to);
      if (!n.nodes[r.from] || !n.nodes[r.to]) continue;
      const sel = st.selection?.kind === "edge" && st.selection.id === r.id;
      const re = relabel.get(k);
      const line = edge(n, r.from, r.to, re ? `${r.label} → ${re.label}` : r.label, isMutual(re?.label || r.label), {
        cls: (sel ? "sel " : "") + (re ? "relabel " : "") + (removed.has(k) ? "removed" : ""),
        data: { "data-w-edge": r.id, ...(re ? { "data-w-ghost": re.id } : {}) },
        flipped: re && !isMutual(re.label) && re.from !== r.from,
      });
      g.appendChild(fresh && changed.pairs.has(k) ? pulse(line, age) : line);
      groups.set(k, true);
    }
    // ghost edges
    for (const it of ghosts) {
      if (it.kind !== "relation" || it.previous) continue;
      const a = ghostPos(n, ghosts, it.from), b = ghostPos(n, ghosts, it.to);
      if (!a || !b) continue;
      g.appendChild(edgeBetween(a.c, a.w, b.c, b.w, it.label, isMutual(it.label), { cls: "ghost " + it.status, data: { "data-w-ghost": it.id } }));
    }
    // nodes
    for (const id of n.personaIds) {
      const persona = p.personas.find((x) => x.id === id);
      if (!persona || !n.nodes[id]) continue;
      const c = posOf(n, id);
      const label = nodeLabel(persona);
      const wdt = displayWidth(label);
      const sel = st.selection?.kind === "node" && st.selection.id === id;
      const pending = st.connectFrom === id;
      const nodeEl = svg("g", { class: `w-node${sel ? " sel" : ""}${pending ? " connecting" : ""}`, "data-w-node": id, transform: `translate(${c.x - wdt / 2} ${c.y - displayHeight() / 2})` },
        svg("rect", { width: wdt, height: displayHeight(), rx: 3 }),
        svg("rect", { class: "w-node-color", width: 5, height: displayHeight() - 10, x: 6, y: 5, rx: 2, fill: persona.color }),
        svg("text", { x: wdt / 2 + 3, y: displayHeight() / 2 + 5, "text-anchor": "middle", style: `font-size:${16 * readableScale()}px` }, label),
        ...[[wdt / 2, displayHeight()], [0, displayHeight() / 2], [wdt, displayHeight() / 2]].map(([cx, cy]) => svg("circle", { class: "w-port", cx, cy, r: 4 })),
      );
      g.appendChild(fresh && changed.nodes.has(id) ? pulse(nodeEl, age) : nodeEl);
    }
    // ghost nodes
    for (const it of ghosts) {
      if (it.kind !== "node" && it.kind !== "bring") continue;
      const label = it.kind === "node" ? nodeLabel({ name: it.name }) : nodeLabel(p.personas.find((x) => x.id === it.personaId));
      const wdt = displayWidth(label);
      const c = { x: it.x * SX, y: it.y * SY };
      g.appendChild(svg("g", { class: `w-node ghost ${it.status}`, "data-w-ghost": it.id, transform: `translate(${c.x - wdt / 2} ${c.y - displayHeight() / 2})` },
        svg("rect", { width: wdt, height: displayHeight(), rx: 3 }),
        svg("text", { x: wdt / 2, y: displayHeight() / 2 + 5, "text-anchor": "middle", style: `font-size:${16 * readableScale()}px` }, label)));
    }
    if (drag?.kind === "connect" && drag.to) {
      const a = posOf(n, drag.from);
      g.appendChild(svg("line", { class: "w-rubber", x1: a.x, y1: a.y, x2: drag.to.x, y2: drag.to.y }));
    }
    canvasSvg.replaceChildren(defs, svg("rect", { class: "w-bg", x: -5000, y: -5000, width: 10000, height: 10000, fill: "url(#w-dots)", transform: `translate(${v.x % 18} ${v.y % 18})` }), g);

    empty.hidden = n.personaIds.length > 0 || ghosts.length > 0;
    empty.replaceChildren(el("h3", {}, "Lay down your cast"), el("p", {}, "Choose ", el("b", {}, "Add node"), " and click the canvas to place a persona. ", el("b", {}, "Connect"), " two personas to name their relationship."));
    renderInspector();
  }
  function marker(id, color) {
    return svg("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: "auto-start-reverse" }, svg("path", { d: "M0 0L10 5L0 10z", fill: color }));
  }
  function ghostItems(p, n) {
    const prop = p.writing?.proposal;
    if (!prop) return [];
    const host = prop.targetNetId || prop.baseNetId;
    if (n.id !== host || st.playhead < prop.time - 1e-6) return [];
    return prop.items.filter((i) => i.status !== "rejected");
  }
  function ghostPos(n, ghosts, id) {
    if (n.nodes[id] && n.personaIds.includes(id)) {
      const persona = api.project.personas.find((x) => x.id === id);
      return { c: posOf(n, id), w: displayWidth(nodeLabel(persona)) };
    }
    const g = ghosts.find((i) => i.tempId === id || i.personaId === id);
    if (!g) return null;
    const label = g.kind === "node" ? nodeLabel({ name: g.name }) : nodeLabel(api.project.personas.find((x) => x.id === g.personaId));
    return { c: { x: g.x * SX, y: g.y * SY }, w: displayWidth(label) };
  }
  function edge(n, from, to, label, mutual, opts) {
    const pf = api.project.personas.find((x) => x.id === from), pt = api.project.personas.find((x) => x.id === to);
    let a = { c: posOf(n, from), w: displayWidth(nodeLabel(pf)) }, b = { c: posOf(n, to), w: displayWidth(nodeLabel(pt)) };
    if (opts.flipped) [a, b] = [b, a];
    return edgeBetween(a.c, a.w, b.c, b.w, label, mutual, opts);
  }
  function edgeBetween(ac, aw, bc, bw, label, mutual, { cls = "", data = {} } = {}) {
    const p1 = boxEdge(ac, aw / 2 + 4, displayHeight() / 2 + 4, bc);
    const p2 = boxEdge(bc, bw / 2 + 4, displayHeight() / 2 + 4, ac);
    const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    const scale = readableScale();
    const lw = Math.max(54, label.length * 9 + 18) * scale;
    const labelY = Math.abs(p2.y - p1.y) < 30 * scale ? my - 26 * scale : my;
    const ghost = cls.includes("ghost") || cls.includes("relabel");
    const sel = cls.includes("sel");
    const m = ghost ? "w-arrow-ghost" : sel ? "w-arrow-sel" : "w-arrow";
    return svg("g", { class: "w-edge " + cls, ...data },
      svg("line", { class: "w-edge-hit", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }),
      svg("line", { class: "w-edge-line", x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, "marker-end": `url(#${m})`, "marker-start": mutual ? `url(#${m})` : null }),
      svg("rect", { class: "w-edge-label-bg", x: mx - lw / 2, y: labelY - 12 * scale, width: lw, height: 24 * scale, rx: 3 }),
      svg("text", { class: "w-edge-label", x: mx, y: labelY + 5 * scale, "text-anchor": "middle", style: `font-size:${16 * readableScale()}px` }, label),
    );
  }

  // ---------------------------------------------------------------- inspector
  function renderInspector() {
    const sel = st.selection;
    const p = project();
    const n = net();
    const persona = sel?.kind === "node" && n?.personaIds.includes(sel.id) ? p.personas.find((x) => x.id === sel.id) : null;
    if (!persona || st.tool !== "select") { inspector.hidden = true; inspector.dataset.for = ""; return; }
    if (inspector.dataset.for === persona.id && inspector.contains(document.activeElement)) return;
    inspector.dataset.for = persona.id;
    inspector.hidden = false;
    const field = (label, input) => el("label", { class: "w-field" }, el("span", {}, label), input);
    const name = el("input", { value: persona.name, maxlength: 80, "aria-label": "Persona name" });
    const role = el("input", { value: persona.role, maxlength: 160, placeholder: "Role in the story" });
    const desc = el("textarea", { maxlength: 600, rows: 2, placeholder: "Appearance, used for every panel" }, persona.description);
    const hair = el("select", {}, ...["short", "bob", "long"].map((h) => el("option", { value: h, selected: h === persona.hair }, h)));
    const color = el("input", { type: "color", value: persona.color, "aria-label": "Persona colour" });
    const save = (fn, label) => api.commit(() => { const q = api.project.personas.find((x) => x.id === persona.id); fn(q); }, label);
    name.addEventListener("change", () => { const v = name.value.trim(); if (v && v !== persona.name) act.renamePersona(persona.id, v); });
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
    role.addEventListener("change", () => save((q) => (q.role = role.value.slice(0, 160))));
    desc.addEventListener("change", () => save((q) => (q.description = desc.value.slice(0, 600))));
    hair.addEventListener("change", () => save((q) => (q.hair = hair.value)));
    color.addEventListener("change", () => save((q) => (q.color = color.value)));
    inspector.replaceChildren(
      el("div", { class: "w-inspector-head" }, el("strong", {}, "Persona"), el("button", { type: "button", class: "w-x", "aria-label": "Close", onclick: () => { st.selection = null; render(); } }, "×")),
      field("Name", name), field("Role", role), field("Appearance", desc),
      el("div", { class: "w-row" }, field("Hair", hair), field("Colour", color)),
      el("p", { class: "w-hint" }, "Defined once: every net, scene and panel uses this persona. Appearance words such as scarf, coat, glasses or silver hair shape the manga drawing."),
      el("button", { type: "button", class: "w-btn w-small", onclick: () => act.removeFromNet(persona.id) }, `Remove from ${netName(p, n)}`),
    );
  }

  // ---------------------------------------------------------------- popovers
  function edgeMenu(rel, x, y) {
    const p = project();
    const nm = (id) => p.personas.find((q) => q.id === id)?.name || "?";
    const input = el("input", { value: rel.label, maxlength: 120, "aria-label": "Relationship label", list: "w-rel-presets" });
    const apply = (label) => {
      const v = (label ?? input.value).trim();
      if (!v) return;
      closePopover();
      act.relabel(rel.id, v);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") apply(); });
    const pop = popover(x, y, el("div", { class: "w-edge-menu" },
      el("div", { class: "w-pop-title" }, `${nm(rel.from)} ${isMutual(rel.label) ? "–" : "→"} ${nm(rel.to)}`),
      el("div", { class: "w-row" }, input, el("button", { type: "button", class: "w-btn w-primary w-small", onclick: () => apply() }, "Set")),
      el("div", { class: "w-chips" }, ...PRESETS.map((l) => el("button", { type: "button", class: "w-chip" + (l.toLowerCase() === rel.label.toLowerCase() ? " on" : ""), onclick: () => apply(l) }, l))),
      el("div", { class: "w-row w-between" },
        el("button", { type: "button", class: "w-btn w-small", disabled: isMutual(rel.label), title: "Swap who acts on whom", onclick: () => { closePopover(); act.swapRelation(rel.id); } }, `Make it ${nm(rel.to)} → ${nm(rel.from)}`),
        el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => { closePopover(); act.deleteRelation(rel.id); } }, "Delete")),
    ));
    setTimeout(() => { input.focus(); input.select(); }, 0);
    return pop;
  }
  function addMenu(world, x, y) {
    const p = project();
    const n = net();
    const absent = p.personas.filter((q) => !n.personaIds.includes(q.id));
    popover(x, y, el("div", { class: "w-add-menu" },
      el("button", { type: "button", class: "w-btn w-primary w-small", onclick: () => { closePopover(); act.addPersona(world); } }, "+ New persona"),
      absent.length ? el("div", { class: "w-pop-sub" }, "Bring in from another net:") : null,
      ...absent.map((q) => el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); act.bringPersona(q.id, world); } }, nodeLabel(q))),
    ));
  }
  function ghostMenu(itemId, x, y) {
    const it = project().writing?.proposal?.items.find((i) => i.id === itemId);
    if (!it) return;
    const p = project();
    const nm = (id) => p.personas.find((q) => q.id === id)?.name || p.writing.proposal.items.find((i) => i.tempId === id)?.name || "?";
    const what = it.kind === "node" ? `New persona ${it.name}${it.description ? ` — ${it.description}` : ""}`
      : it.kind === "bring" ? `Bring ${nm(it.personaId)} into this net`
      : it.kind === "remove" ? `End ${nm(it.from)}–${nm(it.to)} ${it.previous}`
      : `${nm(it.from)} ${isMutual(it.label) ? "–" : "→"} ${nm(it.to)}: ${it.previous ? `${it.previous} → ` : ""}${it.label}`;
    popover(x, y, el("div", { class: "w-ghost-menu" },
      el("div", { class: "w-pop-title" }, what),
      it.evidence ? el("p", { class: "w-evidence" }, "From the draft: “", it.evidence, "”") : null,
      el("div", { class: "w-row" },
        el("button", { type: "button", class: "w-btn w-primary w-small", onclick: () => { closePopover(); act.proposalItem(it.id, "accepted"); } }, "Accept"),
        el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); act.proposalItem(it.id, "rejected"); } }, "Reject")),
    ));
  }
  function netMenu(x, y) {
    const p = project();
    const n = net();
    if (!n) return;
    const label = el("input", { value: n.label, maxlength: 160, "aria-label": "Net label" });
    const time = el("input", { type: "number", step: "0.1", min: "0", max: "1000", value: n.time, disabled: n.time === 0, "aria-label": "Story time" });
    popover(x, y, el("div", { class: "w-net-menu" },
      el("div", { class: "w-pop-title" }, `${netName(p, n)} · relation net`),
      el("label", { class: "w-field" }, el("span", {}, "Label"), label),
      el("label", { class: "w-field" }, el("span", {}, n.time === 0 ? "Story time (the opening net stays at 0)" : "Story time"), time),
      el("div", { class: "w-row w-between" },
        el("button", { type: "button", class: "w-btn w-primary w-small", onclick: () => { closePopover(); act.editNet(n.id, label.value.trim() || n.label, Number(time.value)); } }, "Save"),
        n.time !== 0 ? el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => { closePopover(); act.deleteNet(n.id); } }, "Delete net") : null),
    ));
  }

  // ---------------------------------------------------------------- pointer
  let drag = null;
  canvasSvg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    closePopover();
    canvasSvg.focus({ preventScroll: true });
    const n = net();
    if (!n) return;
    const ghost = e.target.closest("[data-w-ghost]");
    const nodeEl = e.target.closest("[data-w-node]");
    const edgeEl = e.target.closest("[data-w-edge]");
    const world = toWorld(e);
    if (ghost && (!edgeEl || e.target.closest(".w-edge-label-bg,.w-edge-label"))) { ghostMenu(ghost.dataset.wGhost, e.clientX, e.clientY); return; }
    const tool = e.shiftKey ? "pan" : st.tool;
    if (tool === "pan" || (!nodeEl && !edgeEl && tool === "select")) {
      drag = { kind: "pan", sx: e.clientX, sy: e.clientY, v0: { ...view() }, moved: false };
      canvasSvg.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === "add" && !nodeEl) { addMenu(world, e.clientX, e.clientY); return; }
    if (tool === "delete") {
      if (nodeEl) act.removeFromNet(nodeEl.dataset.wNode);
      else if (edgeEl) act.deleteRelation(edgeEl.dataset.wEdge);
      return;
    }
    if (tool === "connect" && nodeEl) {
      const id = nodeEl.dataset.wNode;
      if (st.connectFrom && st.connectFrom !== id) { const from = st.connectFrom; st.connectFrom = null; act.connect(from, id, e.clientX, e.clientY); return; }
      drag = { kind: "connect", from: id, to: null };
      canvasSvg.setPointerCapture(e.pointerId);
      return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.wNode;
      st.selection = { kind: "node", id };
      const c = posOf(n, id);
      drag = { kind: "node", id, netId: n.id, off: { x: world.x - c.x, y: world.y - c.y }, before: api.snapshot(), moved: false };
      canvasSvg.setPointerCapture(e.pointerId);
      render();
      return;
    }
    if (edgeEl) {
      const rel = n.relations.find((r) => r.id === edgeEl.dataset.wEdge);
      if (!rel) return;
      st.selection = { kind: "edge", id: rel.id };
      render();
      edgeMenu(rel, e.clientX, e.clientY);
    }
  });
  canvasSvg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (drag.kind === "pan") {
      const v = view();
      const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      v.x = drag.v0.x + dx; v.y = drag.v0.y + dy;
      render();
    } else if (drag.kind === "node") {
      const w2 = toWorld(e);
      const n = api.project.nets.find((x) => x.id === drag.netId);
      if (!n?.nodes[drag.id]) return;
      n.nodes[drag.id] = [round1((w2.x - drag.off.x) / SX), round1((w2.y - drag.off.y) / SY)];
      drag.moved = true;
      render();
    } else if (drag.kind === "connect") {
      drag.to = toWorld(e);
      render();
    }
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.kind === "pan" && !d.moved && st.tool === "select") { st.selection = null; st.connectFrom = null; render(); }
    if (d.kind === "node") {
      if (d.moved) api.record(d.before);
      else render();
    }
    if (d.kind === "connect") {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-w-node]");
      const to = target?.dataset.wNode;
      if (to && to !== d.from) act.connect(d.from, to, e.clientX, e.clientY);
      else { st.connectFrom = d.from; render(); }
    }
  };
  canvasSvg.addEventListener("pointerup", end);
  canvasSvg.addEventListener("pointercancel", () => { drag = null; render(); });
  canvasSvg.addEventListener("dblclick", (e) => {
    const nodeEl = e.target.closest("[data-w-node]");
    if (nodeEl) { st.tool = "select"; st.selection = { kind: "node", id: nodeEl.dataset.wNode }; render(); inspector.querySelector("input")?.focus(); }
  });
  canvasSvg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const v = view();
    const r = canvasSvg.getBoundingClientRect();
    const k = Math.min(2.5, Math.max(0.35, v.k * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    v.x = mx - ((mx - v.x) * k) / v.k;
    v.y = my - ((my - v.y) * k) / v.k;
    v.k = k;
    render();
  }, { passive: false });
  canvasSvg.addEventListener("keydown", (e) => {
    if (["Delete", "Backspace"].includes(e.key) && st.selection) {
      e.preventDefault();
      if (st.selection.kind === "node") act.removeFromNet(st.selection.id);
      else act.deleteRelation(st.selection.id);
    }
    if (e.key === "Escape") { st.connectFrom = null; st.selection = null; render(); }
  });

  w.edgeMenu = (relId, x, y) => {
    const rel = net()?.relations.find((r) => r.id === relId);
    if (rel) { st.selection = { kind: "edge", id: relId }; render(); edgeMenu(rel, x, y); }
  };
  w.refit = () => { const n = net(); if (n) st.pan[n.id] = fitView(n); };
  // Preserve the chosen camera while editing; fit only when its actual viewport changes.
  let lastSize = "";
  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height) return;
    const size = `${Math.round(width)}:${Math.round(height)}`;
    if (size === lastSize) return;
    lastSize = size;
    w.refit();
    render();
  });
  resize.observe(canvasWrap);
  return { el: root, render, destroy: () => resize.disconnect(), datalist: el("datalist", { id: "w-rel-presets" }, ...PRESETS.map((l) => el("option", { value: l }))) };
}
