// Linked highlighting across the Writing view's panes (brushing and linking).
// Point at, or focus, one thing in one view and the same thing lights up in the
// others: a character in the graph shows the sentences that name them and the
// scenes they appear in; a scene on the timeline shows its cast; a paragraph
// shows who it talks about. The views stay separate, but the reader no longer
// has to hold the mapping between them in their head.
//
// The functions below are pure (tested in tests/link.test.mjs); createLinker()
// applies their result to the DOM with classes and the CSS Custom Highlight API,
// which marks text without touching the editable paragraphs.

import { findMentions } from "./writing-rules.js";
import { paragraphs, pairKey } from "./writing-model.js";

/** Who a piece of text names, using the same reading as Sync (so "A rival" is not A). */
export function personasInText(people, text) {
  return new Set(findMentions(people, text || "").map((m) => m.id));
}

/** Scenes where any of these characters is on stage or named in the draft. */
export function scenesWith(p, ids) {
  const want = new Set(ids);
  const out = new Set();
  if (!want.size) return out;
  const people = p.personas.filter((x) => want.has(x.id));
  for (const s of p.scenes) {
    if ((s.cast || []).some((id) => want.has(id)) || paragraphs(s.draft).some((t) => personasInText(people, t).size)) out.add(s.id);
  }
  return out;
}

/** The relation with this id, in whichever net holds it. */
function relationById(p, id) {
  for (const n of p.nets) {
    const r = n.relations.find((x) => x.id === id);
    if (r) return r;
  }
  return null;
}

/**
 * What one source links to.
 * source: { kind: "node", id } | { kind: "edge", id } | { kind: "scene", id } | { kind: "para", sceneId, text }
 * Returns { personas, scenes, pair, sourceScene, from }; personas and scenes are Sets,
 * pair is [a, b] when the source is a relationship (only paragraphs naming both match).
 */
export function linkFor(p, source) {
  const none = { personas: new Set(), scenes: new Set(), pair: null, sourceScene: null, from: source?.kind || null };
  if (!source) return none;
  if (source.kind === "node") {
    if (!p.personas.some((x) => x.id === source.id)) return none;
    return { ...none, personas: new Set([source.id]), scenes: scenesWith(p, [source.id]) };
  }
  if (source.kind === "edge") {
    const r = relationById(p, source.id);
    if (!r) return none;
    // scenes where both are present: the relationship can only play out there
    const a = scenesWith(p, [r.from]), b = scenesWith(p, [r.to]);
    return { ...none, personas: new Set([r.from, r.to]), scenes: new Set([...a].filter((id) => b.has(id))), pair: [r.from, r.to] };
  }
  if (source.kind === "scene") {
    const s = p.scenes.find((x) => x.id === source.id);
    if (!s) return none;
    const personas = new Set([...(s.cast || []).filter((id) => p.personas.some((x) => x.id === id)), ...personasInText(p.personas, s.draft)]);
    return { ...none, personas, scenes: new Set([s.id]), sourceScene: s.id };
  }
  if (source.kind === "para") {
    return { ...none, personas: personasInText(p.personas, source.text), scenes: new Set(source.sceneId ? [source.sceneId] : []), sourceScene: source.sceneId || null };
  }
  return none;
}

/** Does this relation sit between two linked characters (or touch the one linked character)? */
export function edgeLinked(link, rel) {
  if (!rel) return false;
  if (link.pair) return pairKey(rel.from, rel.to) === pairKey(...link.pair);
  if (link.personas.size === 1) return link.personas.has(rel.from) || link.personas.has(rel.to);
  return link.personas.has(rel.from) && link.personas.has(rel.to);
}

/** Does a paragraph belong in the highlight? A pair needs both names; a scene its own paragraphs. */
export function paragraphLinked(p, link, sceneId, text) {
  if (link.from === "scene") return link.scenes.has(sceneId);
  if (link.from === "para") return false; // the paragraph is the source; the other panes answer it
  const named = personasInText(p.personas.filter((x) => link.personas.has(x.id)), text);
  if (link.pair) return named.has(link.pair[0]) && named.has(link.pair[1]);
  return named.size > 0;
}

/**
 * What changed from one net to the next, so moving the playhead across a ◆
 * shows the difference instead of silently swapping the picture.
 * Returns { pairs: Set<pairKey>, nodes: Set<personaId> }.
 */
export function netChanges(prev, next) {
  const out = { pairs: new Set(), nodes: new Set() };
  if (!prev || !next || prev.id === next.id) return out;
  const before = new Map(prev.relations.map((r) => [pairKey(r.from, r.to), `${r.from}>${r.to}:${r.label}`]));
  for (const r of next.relations) {
    const k = pairKey(r.from, r.to);
    if (before.get(k) !== `${r.from}>${r.to}:${r.label}`) out.pairs.add(k);
  }
  const was = new Set(prev.personaIds);
  for (const id of next.personaIds) if (!was.has(id)) out.nodes.add(id);
  return out;
}

// ---------------------------------------------------------------- DOM

const HOVER_DELAY = 120; // a pointer passing over does not flash the screen
const SOURCES = "[data-w-node],[data-w-edge],[data-w-scene],[data-w-scene-para],.w-token[data-persona]";

/**
 * Wire linked highlighting into the Writing view.
 * @param {object} w  the view context ({ api, st })
 * @param {HTMLElement} root  the element holding graph, timeline, draft and Stager
 */
export function createLinker(w, root) {
  const supportsTextHighlight = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
  let source = null; // the element pointed at or focused
  let pending = null;
  let frame = 0;
  let marked = [];

  function sourceOf(node) {
    const elx = node?.closest?.(SOURCES);
    if (!elx || !root.contains(elx)) return null;
    // the "Write here…" line and suggestions are not about anyone yet
    if (elx.matches("[data-w-scene-para]") && !elx.querySelector(".w-para-text")) return null;
    return elx;
  }
  function describe(elx) {
    if (!elx) return null;
    if (elx.dataset.wNode) return { kind: "node", id: elx.dataset.wNode };
    if (elx.dataset.persona) return { kind: "node", id: elx.dataset.persona };
    if (elx.dataset.wEdge) return { kind: "edge", id: elx.dataset.wEdge };
    if (elx.dataset.wScene) return { kind: "scene", id: elx.dataset.wScene };
    if (elx.dataset.wScenePara) return { kind: "para", sceneId: elx.dataset.wScenePara, text: elx.querySelector(".w-para-text")?.textContent || "" };
    return null;
  }

  function clearMarks() {
    for (const n of marked) n.classList.remove("w-link", "w-link-para", "w-link-source");
    marked = [];
    root.classList.remove("w-linking");
    if (supportsTextHighlight) CSS.highlights.delete("w-link");
  }
  const mark = (n, cls = "w-link") => { n.classList.add(cls); marked.push(n); };

  function apply() {
    frame = 0;
    clearMarks();
    if (!source || !source.isConnected) { source = null; return; }
    const p = w.api.project;
    const link = linkFor(p, describe(source));
    if (!link.personas.size && !link.scenes.size) return;
    root.classList.add("w-linking");
    mark(source, "w-link-source");
    for (const n of root.querySelectorAll("[data-w-node]")) if (link.personas.has(n.dataset.wNode)) mark(n);
    for (const n of root.querySelectorAll(".w-token[data-persona]")) if (link.personas.has(n.dataset.persona)) mark(n);
    const rels = new Map(p.nets.flatMap((n) => n.relations.map((r) => [r.id, r])));
    for (const n of root.querySelectorAll("[data-w-edge]")) if (edgeLinked(link, rels.get(n.dataset.wEdge))) mark(n);
    for (const n of root.querySelectorAll(".w-bar[data-w-scene]")) if (link.scenes.has(n.dataset.wScene)) mark(n);
    // the draft: a bar beside each matching paragraph, the names themselves marked
    const people = p.personas.filter((x) => link.personas.has(x.id));
    const ranges = [];
    for (const para of root.querySelectorAll(".w-para[data-w-scene-para]")) {
      const textEl = para.querySelector(".w-para-text");
      if (!textEl || para === source) continue;
      const text = textEl.textContent;
      if (!paragraphLinked(p, link, para.dataset.wScenePara, text)) continue;
      mark(para, "w-link-para");
      if (!supportsTextHighlight) continue;
      // names are marked only in plain paragraphs (Sync's outlines add child spans)
      const node = textEl.firstChild;
      if (!node || node.nodeType !== 3 || textEl.childNodes.length !== 1) continue;
      for (const m of findMentions(people, text)) {
        const r = new Range();
        r.setStart(node, m.idx);
        r.setEnd(node, m.idx + m.len);
        ranges.push(r);
      }
    }
    if (supportsTextHighlight && ranges.length) CSS.highlights.set("w-link", new Highlight(...ranges));
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(apply); };

  function point(next, delay) {
    clearTimeout(pending);
    if (next === source) return;
    pending = setTimeout(() => { source = next; schedule(); }, delay);
  }

  // pointer: mouse and pen hover; a drag (button held) never starts a highlight
  root.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch" || e.buttons) return;
    const s = sourceOf(e.target);
    if (s) point(s, HOVER_DELAY);
  });
  root.addEventListener("pointerout", (e) => {
    if (e.pointerType === "touch") return;
    const from = sourceOf(e.target);
    if (!from || sourceOf(e.relatedTarget) === from) return;
    // back to the focused element, if any, else nothing
    point(sourceOf(document.activeElement), HOVER_DELAY);
  });
  // keyboard and touch: focus is the pointer
  root.addEventListener("focusin", (e) => { const s = sourceOf(e.target); if (s) point(s, 0); });
  root.addEventListener("focusout", (e) => { if (!sourceOf(e.relatedTarget)) point(null, 0); });

  // the panes redraw often (typing, Sync counts, the playhead): mark the new nodes
  const observer = new MutationObserver(() => { if (source) schedule(); });
  observer.observe(root, { childList: true, subtree: true, characterData: true });

  return {
    clear() { clearTimeout(pending); source = null; clearMarks(); },
    destroy() { observer.disconnect(); clearTimeout(pending); cancelAnimationFrame(frame); clearMarks(); },
  };
}
