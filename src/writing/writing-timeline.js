// Story timeline for the Writing view (Figure 1a, bottom left): story time, the
// relation nets anchored as diamonds, scenes as ranges, and a playhead that picks
// the net shown on the canvas. Click a point for a net · Drag a range for a scene.

import { el, svg } from "./writing-dom.js";
import { reconcileScenes, activeNet } from "../model.js";
import { netName, netsByTime, scenesByTime, sceneEnd, round1, pruneWriting } from "./writing-model.js";
import { chapterBeats, scenePacingSummary } from "./manga-render.js";
import { sceneTimingAt, applySceneTiming, restoreTimelineEdit } from "./scene-timing.js";

const PAD_R = 22, RULER_Y = 30, NET_Y = 62, SCENE_Y = 88, TRACK_H = 30;
let LABEL_W = 116;

export function createTimeline(w) {
  const { api, st, act } = w;
  const svgEl = svg("svg", { class: "w-tl-svg", role: "group", "aria-label": "Story timeline" });
  const addNet = el("button", { type: "button", class: "w-btn w-small", onclick: () => act.addNetAt(st.playhead) }, "+ Relation net");
  const addScene = el("button", { type: "button", class: "w-btn w-small", onclick: () => act.openStager(null) }, "+ Scene");
  const collapse = el("button", { type: "button", class: "w-tl-collapse", "aria-expanded": "true", title: "Hide or show the story timeline",
    onclick: () => act.toggleTimeline() }, el("span", { class: "w-tl-chevron", "aria-hidden": "true" }, "▾"), el("h2", {}, "Story timeline"));
  const context = el("span", { class: "w-tl-context", "aria-live": "polite" });
  const prevBtn = el("button", { type: "button", class: "w-btn w-small w-tl-step", "aria-label": "Previous scene", title: "Previous scene", onclick: () => step(-1) }, "‹");
  const nextBtn = el("button", { type: "button", class: "w-btn w-small w-tl-step", "aria-label": "Next scene", title: "Next scene", onclick: () => step(1) }, "›");
  const wrap = el("div", { class: "w-tl-wrap" }, svgEl);
  const root = el("section", { class: "w-timeline", "aria-label": "Story timeline" },
    el("div", { class: "w-pane-head w-tl-head" }, collapse, context,
      el("div", { class: "w-head-actions", role: "group", "aria-label": "Timeline actions" }, prevBtn, nextBtn, addNet, addScene)),
    wrap,
  );
  /** Step to the previous or next scene in story order (stays in the Stager if open). */
  function step(d) {
    const list = scenesByTime(api.project);
    if (!list.length) return;
    const i = list.findIndex((s) => s.id === w.currentScene()?.id);
    const next = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? 0 : i + d)))];
    if (!next) return;
    if (st.leftMode === "stager") act.openStager({ sceneId: next.id });
    else w.selectScene(next.id);
  }
  let collapsed = false;
  function setCollapsed(on) {
    collapsed = on;
    wrap.hidden = on;
    collapse.setAttribute("aria-expanded", String(!on));
    root.classList.toggle("is-collapsed", on);
  }

  let geo = null;
  const tracksOf = (p) => Math.max(1, ...p.scenes.map((s) => s.track + 1));
  function horizon(p) {
    let m = 4;
    for (const s of p.scenes) m = Math.max(m, sceneEnd(s));
    for (const n of p.nets) m = Math.max(m, n.time);
    if (p.writing?.proposal) m = Math.max(m, p.writing.proposal.time);
    return Math.ceil(m + 0.4);
  }
  const snap = (t) => Math.max(0, round1(t));

  function renderContext(p) {
    const list = scenesByTime(p);
    const cur = w.currentScene();
    const i = list.findIndex((s) => s.id === cur?.id);
    const net = activeNet(p, st.playhead);
    context.replaceChildren(
      el("span", { class: "w-tl-ctx-time" }, `t ${round1(st.playhead)}`),
      net ? el("span", { class: "w-tl-ctx-net" }, `◆ ${netName(p, net)}${net.label ? ` · ${net.label}` : ""}`) : "",
      cur ? el("span", { class: "w-tl-ctx-scene" }, `Scene ${i + 1} of ${list.length} · ${cur.title || "Untitled"}`) : el("span", { class: "w-tl-ctx-scene" }, "No scenes yet"));
    prevBtn.disabled = i <= 0;
    nextBtn.disabled = i < 0 || i >= list.length - 1;
  }
  function render() {
    const p = api.project;
    renderContext(p);
    if (collapsed) return;
    const W = Math.max(320, svgEl.parentElement?.clientWidth || 600);
    LABEL_W = W < 520 ? 76 : 116;
    root.classList.toggle("narrow", W < 520);
    const H = SCENE_Y + tracksOf(p) * TRACK_H + 6;
    const T = horizon(p);
    const labelWidth = LABEL_W;
    const x = (t) => labelWidth + ((W - labelWidth - PAD_R) * t) / T;
    geo = { W, H, T, x, t: (px) => ((px - labelWidth) * T) / (W - labelWidth - PAD_R) };
    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svgEl.setAttribute("height", H);
    const out = [];
    // row labels
    out.push(svg("text", { class: "w-tl-row", x: 8, y: RULER_Y + 4 }, W < 520 ? "Time" : "Story time"));
    out.push(svg("text", { class: "w-tl-row", x: 8, y: NET_Y + 4 }, W < 520 ? "Nets" : "Relation nets"));
    out.push(svg("text", { class: "w-tl-row", x: 8, y: SCENE_Y + 18 }, "Scenes"));
    // ruler
    out.push(svg("rect", { class: "w-tl-hit", "data-w-zone": "ruler", x: LABEL_W - 8, y: 0, width: W - LABEL_W + 8, height: RULER_Y + 14 }));
    out.push(svg("line", { class: "w-tl-axis", x1: x(0), y1: RULER_Y, x2: x(T), y2: RULER_Y }));
    for (let i = 0; i <= T * 4; i++) {
      const t = i / 4, major = i % 4 === 0;
      out.push(svg("line", { class: major ? "w-tl-tick major" : "w-tl-tick", x1: x(t), y1: RULER_Y, x2: x(t), y2: RULER_Y + (major ? 9 : 5) }));
      if (major) out.push(svg("text", { class: "w-tl-num", x: x(t), y: RULER_Y - 7, "text-anchor": "middle" }, String(t)));
    }
    // nets lane
    out.push(svg("rect", { class: "w-tl-hit", "data-w-zone": "nets", x: LABEL_W - 8, y: NET_Y - 16, width: W - LABEL_W + 8, height: 32 }));
    out.push(svg("line", { class: "w-tl-lane", x1: x(0), y1: NET_Y, x2: x(T), y2: NET_Y }));
    const inForce = activeNet(p, st.playhead);
    const pv = st.preview;
    for (const n of netsByTime(p)) {
      const cx = x(n.time), on = n.id === inForce?.id;
      out.push(svg("g", { class: `w-diamond${on ? " on" : ""}${pv?.nets.has(n.id) ? " preview-net" : ""}`, "data-w-net": n.id, tabindex: "0", role: "button", "aria-label": `${netName(p, n)}: ${n.label}, story time ${n.time}` },
        svg("title", {}, `${netName(p, n)} · ${n.label} · t=${n.time}`),
        svg("rect", { x: cx - 7, y: NET_Y - 7, width: 14, height: 14, transform: `rotate(45 ${cx} ${NET_Y})` }),
        svg("text", { x: cx, y: NET_Y + 22, "text-anchor": "middle" }, netName(p, n))));
    }
    const prop = p.writing?.proposal;
    if (prop) {
      const cx = x(prop.time);
      const label = prop.targetNetId ? `${netName(p, p.nets.find((n) => n.id === prop.targetNetId))}?` : `G${p.nets.length + 1}?`;
      out.push(svg("g", { class: "w-diamond proposed", "data-w-proposal": "1", tabindex: "0", role: "button", "aria-label": `Proposed net at story time ${prop.time}. Drag to move it.` },
        svg("title", {}, `Proposed from text · t=${prop.time} · drag to adjust`),
        svg("rect", { x: cx - 8, y: NET_Y - 8, width: 16, height: 16, transform: `rotate(45 ${cx} ${NET_Y})` }),
        svg("text", { x: cx, y: NET_Y + 22, "text-anchor": "middle" }, label)));
    }
    // scenes lane
    const tracks = tracksOf(p);
    out.push(svg("rect", { class: "w-tl-hit", "data-w-zone": "scenes", x: LABEL_W - 8, y: SCENE_Y - 4, width: W - LABEL_W + 8, height: tracks * TRACK_H + 4 }));
    for (let tr = 0; tr < tracks; tr++) out.push(svg("line", { class: "w-tl-lane faint", x1: x(0), y1: SCENE_Y + tr * TRACK_H + 13, x2: x(T), y2: SCENE_Y + tr * TRACK_H + 13 }));
    const current = w.currentScene();
    const badgesOut = [];
    const plannedBeats = chapterBeats(p, { includeDeleted: true });
    for (const s of scenesByTime(p)) {
      const x1 = x(s.start), x2 = x(sceneEnd(s)), y = SCENE_Y + s.track * TRACK_H;
      const on = s.id === current?.id;
      const missing = s.cast.length < (s.placements?.length || 0);
      const clip = "w-clip-" + s.id;
      // Badges sit between the resize handles (9 px each), right-aligned; the
      // title gives up the room. A bar too short for them keeps the counts in
      // its label and tooltip.
      const d = w.plans?.div.get(s.id);
      const want = d ? [["text", "✎", d.unsynced], ["graph", "◆", d.pending]].filter(([, , n]) => n > 0) : [];
      const sizes = want.map(([, icon, n]) => 14 + 6.5 * `${icon} ${n}`.length);
      const room = x2 - x1 - 24;
      const badgeW = sizes.reduce((a, b) => a + b + 3, 0);
      const fits = want.length && badgeW <= room;
      const words = [d?.unsynced && `${d.unsynced} writing change${d.unsynced > 1 ? "s" : ""} awaiting Sync`, d?.pending && `${d.pending} graph change${d.pending > 1 ? "s" : ""} awaiting Sync`].filter(Boolean).join(", ");
      const titleRoom = Math.max(0, room - (fits ? badgeW : 0));
      const pacing = scenePacingSummary(p, s.id, { beats: plannedBeats });
      const panels = `${pacing.panels} panel${pacing.panels === 1 ? "" : "s"}${pacing.extra ? `, ${pacing.extra} added for readable text` : ""}${pacing.deleted ? `, ${pacing.deleted} deleted` : ""}`;
      out.push(svg("g", { class: `w-bar${on ? " on" : ""}${on && st.leftMode === "stager" ? " staged" : ""}${missing ? " warn" : ""}${pv?.writeScenes.has(s.id) ? " preview-write" : ""}${pv?.readScenes.has(s.id) ? " preview-read" : ""}`, "data-w-scene": s.id, tabindex: "0", role: "button", "aria-label": `Scene ${s.title}, story time ${s.start} to ${round1(sceneEnd(s))}, ${panels}, reads ${netName(p, activeNet(p, s.start))}${words ? `; ${words}` : ""}` },
        svg("title", {}, `${s.title} · t ${s.start}–${round1(sceneEnd(s))} · ${panels} · reads ${netName(p, activeNet(p, s.start))}${words ? ` · ${words}` : ""}`),
        svg("clipPath", { id: clip }, svg("rect", { x: x1 + 12, y, width: titleRoom, height: 26 })),
        svg("rect", { class: "w-bar-body", x: x1, y, width: Math.max(4, x2 - x1), height: 26 }),
        svg("text", { x: x1 + 12 + titleRoom / 2, y: y + 17, "text-anchor": "middle", "clip-path": `url(#${clip})` }, s.title),
        svg("rect", { class: "w-bar-handle", "data-w-handle": "start", x: x1, y, width: 9, height: 26 }),
        svg("rect", { class: "w-bar-handle", "data-w-handle": "end", x: x2 - 9, y, width: 9, height: 26 }),
        svg("text", { class: "w-grip", x: x1 + 4.5, y: y + 17, "text-anchor": "middle" }, "‖"),
        svg("text", { class: "w-grip", x: x2 - 4.5, y: y + 17, "text-anchor": "middle" }, "‖")));
      if (fits) {
        let bx = x2 - 12 - badgeW + 3;
        want.forEach(([type, icon, n], i) => {
          const tip = type === "text"
            ? `${n} paragraph${n > 1 ? "s" : ""} in this scene ${n > 1 ? "are" : "is"} not yet in the graph. Sync will read ${n > 1 ? "them" : "it"}. Tap to show ${n > 1 ? "the next one" : "it"} in the draft.`
            : `${n} graph change${n > 1 ? "s are" : " is"} not yet written into this scene. Tap to show where Sync will write ${n > 1 ? "the next one" : "it"}.`;
          // A sibling of the bar, not inside it: a button must not hold another button.
          badgesOut.push(svg("g", { class: `w-badge ${type}`, "data-w-badge": type, "data-w-badge-scene": s.id, tabindex: "0", role: "button", "aria-label": `${s.title}: ${tip}` },
            svg("title", {}, tip),
            svg("rect", { x: bx, y: y + 6, width: sizes[i], height: 14, rx: 7 }),
            svg("text", { x: bx + sizes[i] / 2, y: y + 16.5, "text-anchor": "middle" }, `${icon} ${n}`)));
          bx += sizes[i] + 3;
        });
      }
    }
    out.push(...badgesOut);
    if (drag?.kind === "range") {
      const a = Math.min(drag.t0, drag.t1), b = Math.max(drag.t0, drag.t1);
      out.push(svg("rect", { class: "w-range", x: x(a), y: SCENE_Y, width: x(b) - x(a), height: 26 }));
    }
    // playhead
    const px = x(st.playhead);
    out.push(svg("g", { class: "w-playhead", "data-w-playhead": "1" },
      svg("line", { x1: px, y1: 12, x2: px, y2: H }),
      svg("path", { d: `M${px - 6} 4h12l-6 9z` }),
      svg("rect", { class: "w-tl-grab", x: px - 8, y: 0, width: 16, height: RULER_Y + 4 })));
    svgEl.replaceChildren(...out);
  }

  // ---------------------------------------------------------------- pointer
  let drag = null;
  const tAt = (e, mapping = geo) => {
    const r = svgEl.getBoundingClientRect();
    return snap(mapping.t(((e.clientX - r.left) * mapping.W) / r.width));
  };
  svgEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !geo) return;
    w.flushEdits?.();
    const t = tAt(e);
    const p = api.project;
    const badge = e.target.closest("[data-w-badge]");
    if (badge) { act.badge(badge.dataset.wBadgeScene, badge.dataset.wBadge); return; }
    const netEl = e.target.closest("[data-w-net]");
    const propEl = e.target.closest("[data-w-proposal]");
    const bar = e.target.closest("[data-w-scene]");
    const zone = e.target.closest("[data-w-zone]")?.dataset.wZone;
    svgEl.setPointerCapture(e.pointerId);
    if (e.target.closest("[data-w-playhead]") || zone === "ruler") {
      drag = { kind: "playhead" };
      act.setPlayhead(t);
    } else if (propEl) {
      drag = { kind: "proposal", t0: t, moved: false };
    } else if (netEl) {
      const n = p.nets.find((x) => x.id === netEl.dataset.wNet);
      drag = { kind: "net", id: n.id, t0: t, start: n.time, before: api.snapshot(), moved: false, fixed: n.time === 0, geo, view: { playhead: st.playhead, sceneId: st.sceneId } };
    } else if (bar) {
      const s = p.scenes.find((x) => x.id === bar.dataset.wScene);
      const handle = e.target.closest("[data-w-handle]")?.dataset.wHandle;
      drag = { kind: handle ? "resize-" + handle : "move", id: s.id, t0: t, start: s.start, duration: s.duration, before: api.snapshot(), moved: false, geo, view: { playhead: st.playhead, sceneId: st.sceneId } };
      w.selectScene(s.id, { keepPlayhead: true });
    } else if (zone === "nets") {
      drag = { kind: "net-new", t0: t };
    } else if (zone === "scenes") {
      drag = { kind: "range", t0: t, t1: t };
    }
  });
  svgEl.addEventListener("pointermove", (e) => {
    if (!drag || !geo) return;
    const t = tAt(e, drag.geo || geo);
    const p = api.project;
    if (drag.kind === "playhead") { act.setPlayhead(t); return; }
    if (drag.kind === "range") { drag.t1 = t; render(); return; }
    if (drag.kind === "proposal") {
      if (Math.abs(t - drag.t0) >= 0.1) drag.moved = true;
      if (drag.moved) act.moveProposal(t, { live: true });
      return;
    }
    if (drag.kind === "net") {
      if (drag.fixed) return;
      const n = p.nets.find((x) => x.id === drag.id);
      const next = Math.min(1000, Math.max(0.1, snap(drag.start + t - drag.t0)));
      if (n && next !== n.time && !p.nets.some((o) => o !== n && Math.abs(o.time - next) < 0.001)) {
        n.time = next; drag.moved = true; st.playhead = next; w.refresh();
      }
      return;
    }
    const s = p.scenes.find((x) => x.id === drag?.id);
    if (!s) return;
    const dt = t - drag.t0;
    const original = drag.before.scenes.find(item => item.id === s.id);
    applySceneTiming(p, s.id, sceneTimingAt(original, drag.kind, dt), original);
    drag.moved = s.start !== original.start || s.duration !== original.duration;
    st.playhead = s.start;
    w.refresh();
  });
  const finish = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    const t = geo ? tAt(e) : 0;
    const p = api.project;
    if (d.kind === "range") {
      const a = Math.min(d.t0, d.t1), b = Math.max(d.t0, d.t1);
      if (b - a >= 0.25) act.openStager({ start: a, end: b });
      else act.setPlayhead(t);
      render();
    } else if (d.kind === "net-new") {
      if (Math.abs(t - d.t0) < 0.2) act.addNetAt(d.t0);
    } else if (d.kind === "net") {
      if (d.moved) { reconcileScenes(p); pruneWriting(p); api.record(d.before); }
      else act.showNet(p.nets.find((x) => x.id === d.id)?.time ?? t);
    } else if (d.kind === "proposal") {
      if (d.moved) act.moveProposal(st.playhead, { live: false });
      else act.showNet(p.writing?.proposal?.time ?? t);
    } else if (d.kind === "move" || d.kind.startsWith("resize")) {
      if (d.moved) { reconcileScenes(p); pruneWriting(p); api.record(d.before); act.rebound(d.id, d.before); }
      else act.openStager({ sceneId: d.id });
    }
  };
  svgEl.addEventListener("pointerup", finish);
  const cancel = () => {
    if (!drag) return;
    const pending = drag; drag = null;
    restoreTimelineEdit(api.project, pending);
    if (pending.view) Object.assign(st, pending.view);
    w.refresh();
  };
  svgEl.addEventListener("pointercancel", cancel);
  svgEl.addEventListener("lostpointercapture", cancel);
  svgEl.addEventListener("contextmenu", (e) => {
    const bar = e.target.closest("[data-w-scene]");
    if (!bar || e.shiftKey) return;
    e.preventDefault();
    act.sceneMenu(bar.dataset.wScene, bar, e);
  });
  svgEl.addEventListener("dblclick", (e) => {
    const bar = e.target.closest("[data-w-scene]");
    if (bar) act.openStager({ sceneId: bar.dataset.wScene });
  });
  svgEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag) { e.preventDefault(); e.stopPropagation(); cancel(); return; }
    const bar = e.target.closest("[data-w-scene]");
    if (bar && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      act.sceneMenu(bar.dataset.wScene, bar);
      return;
    }
    const badge = e.target.closest?.("[data-w-badge]");
    if (badge && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); act.badge(badge.dataset.wBadgeScene, badge.dataset.wBadge); return; }
    const net = e.target.closest?.("[data-w-net]");
    if (e.key === "Enter" && bar) act.openStager({ sceneId: bar.dataset.wScene });
    if (e.key === "Enter" && net) act.showNet(api.project.nets.find((n) => n.id === net.dataset.wNet)?.time ?? 0);
    if (["ArrowLeft", "ArrowRight"].includes(e.key) && (e.target === svgEl || bar || net)) {
      e.preventDefault();
      act.setPlayhead(Math.max(0, round1(st.playhead + (e.key === "ArrowLeft" ? -0.1 : 0.1) * (e.shiftKey ? 5 : 1))));
    }
  });
  svgEl.setAttribute("tabindex", "0");
  const resize = new ResizeObserver(() => render());
  resize.observe(root);
  return { el: root, render, setCollapsed, destroy: () => resize.disconnect() };
}
