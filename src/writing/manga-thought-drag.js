import { captureCanvasDrag } from "./board-pointer-drag.js";
import { validBubbleAnchor } from "./manga-bubble-anchor.js";

const selector = ".m-edit[data-thought-index],.m-edit[data-speech-index]";
const indexKey = data => data.speechIndex !== undefined ? "speechIndex" : "thoughtIndex";
const sameBubble = (a, b) => a.scene === b.scene && a.panel === b.panel &&
  indexKey(a) === indexKey(b) && a[indexKey(a)] === b[indexKey(b)];
const finite = value => value !== undefined && value !== "" && Number.isFinite(Number(value));
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const address = target => ({ ...target.dataset });

function geometry(target) {
  const d = target.dataset;
  const keys = ["dragX", "dragY", "dragWidth", "dragHeight", "dragBoundX", "dragBoundY", "dragBoundWidth", "dragBoundHeight"];
  if (!keys.every(key => finite(d[key]))) return null;
  const box = { x: +d.dragX, y: +d.dragY, w: +d.dragWidth, h: +d.dragHeight };
  const bounds = { x: +d.dragBoundX, y: +d.dragBoundY, w: +d.dragBoundWidth, h: +d.dragBoundHeight };
  if (box.w <= 0 || box.h <= 0 || bounds.w < box.w || bounds.h < box.h) return null;
  const imageRect = prefix => {
    const keys = ["X", "Y", "Width", "Height"].map(key => prefix + key);
    return keys.every(key => finite(d[key])) && +d[prefix + "Width"] > 0 && +d[prefix + "Height"] > 0
      ? { x: +d[prefix + "X"], y: +d[prefix + "Y"], w: +d[prefix + "Width"], h: +d[prefix + "Height"] } : null;
  };
  // The first overlay can reclaim its old text lane and enlarge the picture.
  // Anchor the release to those future pixels so it stays under the pointer.
  const art = imageRect("dragDropArt") || imageRect("dragArt");
  return { box, bounds, art };
}

/** Convert through the parent transform, which includes reader zoom, SVG
 * viewBox scaling, page position and nested lettering translations. */
function localPoint(parent, event) {
  try {
    const inverse = parent.getScreenCTM()?.inverse();
    if (!inverse) return null;
    const x = inverse.a * event.clientX + inverse.c * event.clientY + inverse.e;
    const y = inverse.b * event.clientX + inverse.d * event.clientY + inverse.f;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch { return null; }
}

function moveBox({ box, bounds, art }, dx, dy) {
  const x = clamp(box.x + dx, bounds.x, bounds.x + bounds.w - box.w);
  const y = clamp(box.y + dy, bounds.y, bounds.y + bounds.h - box.h);
  const anchor = art ? { x: (x + box.w / 2 - art.x) / art.w, y: (y + box.h / 2 - art.y) / art.h } : null;
  return { dx: x - box.x, dy: y - box.y,
    position: { x: bounds.w === box.w ? 0 : (x - bounds.x) / (bounds.w - box.w),
      y: bounds.h === box.h ? 0 : (y - bounds.y) / (bounds.h - box.h),
      ...(validBubbleAnchor(anchor) ? { anchor } : {}) } };
}

/** Own speech and thought gestures so moving a bubble never pans or turns the book.
 * A tap still edits; only release commits, as one Undo operation. */
export function attachThoughtDrag(host, {
  onMove, onTap, canStart = () => true, onDragStart, onDragEnd,
} = {}) {
  let active = null, keyboardActive = false, destroyed = false;
  let swallowedClick = null;
  const bubble = event => {
    const target = event.target?.closest?.(selector);
    return target && host.contains(target) ? target : null;
  };
  const restore = state => {
    if (state.transform === null) state.target.removeAttribute("transform");
    else state.target.setAttribute("transform", state.transform);
    state.target.classList?.remove("m-thought-dragging");
  };
  const current = state => !destroyed && host.contains(state.target) && state.target.isConnected !== false &&
    state.target.parentElement === state.parent &&
    sameBubble(state.target.dataset, state.data) &&
    state.target.dataset.speaker === state.data.speaker;
  const claim = event => { event.preventDefault(); event.stopPropagation(); };
  const focusAgain = data => queueMicrotask(() => {
    if (destroyed) return;
    const target = [...host.querySelectorAll(selector)].find(node => sameBubble(node.dataset, data));
    target?.focus?.({ preventScroll: true });
  });
  const consumeClick = event => {
    if (destroyed || !swallowedClick) return false;
    const marker = swallowedClick;
    swallowedClick = null;
    if (Date.now() - marker.time > 800 || event && event.detail === 0) return false;
    if (event) {
      const target = bubble(event);
      if (!target || !sameBubble(target.dataset, marker.data)) return false;
    }
    if (event) claim(event);
    return true;
  };
  const down = event => {
    if (destroyed) return;
    const target = bubble(event);
    if (!target || event.button !== undefined && event.button !== 0 || event.isPrimary === false || !canStart(address(target))) return;
    const measured = geometry(target), parent = target.parentElement;
    const at = parent && localPoint(parent, event);
    if (!measured || !at) return;
    claim(event);
    // A second pointer cannot steal the current bubble or turn the page.
    if (active) return;
    swallowedClick = null;
    const state = { target, parent, data: address(target), measured, at,
      transform: target.getAttribute("transform"), preview: null, cancel: null };
    active = state;
    target.focus?.({ preventScroll: true });
    onDragStart?.();
    state.cancel = captureCanvasDrag(event, {
      target, threshold: 4, isCurrent: () => current(state),
      onMove(move) {
        const point = localPoint(parent, move);
        if (!point) { state.cancel?.(); return; }
        state.preview = moveBox(measured, point.x - at.x, point.y - at.y);
        target.classList?.add("m-thought-dragging");
        const { dx, dy } = state.preview;
        // Renderer emits no own transform. Preserve one if a caller has added it.
        target.setAttribute("transform", `translate(${dx} ${dy})${state.transform ? ` ${state.transform}` : ""}`);
      },
      onFinish({ moved, cancelled }) {
        if (active !== state) return;
        const valid = !cancelled && current(state);
        restore(state); active = null;
        swallowedClick = { time: Date.now(), data: state.data };
        let restoreFocus = false;
        try {
          if (valid && moved && state.preview && (Math.abs(state.preview.dx) > .001 || Math.abs(state.preview.dy) > .001)) {
            onMove?.(state.data, state.preview.position); restoreFocus = true;
          } else if (valid && !moved) onTap?.(target);
        } finally { onDragEnd?.(); if (restoreFocus) focusAgain(state.data); }
      },
    });
  };
  const key = event => {
    if (destroyed) return;
    const target = bubble(event);
    if (!target || !canStart(address(target)) || active || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      claim(event); onTap?.(target); return;
    }
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!(event.key in directions) && event.key !== "Home") return;
    const measured = geometry(target);
    if (!measured) return;
    claim(event);
    const data = address(target), step = event.shiftKey ? 20 : 4;
    keyboardActive = true; onDragStart?.();
    try {
      if (event.key === "Home") onMove?.(data, null);
      else {
        const [dx, dy] = directions[event.key], next = moveBox(measured, dx * step, dy * step);
        if (Math.abs(next.dx) > .001 || Math.abs(next.dy) > .001) onMove?.(data, next.position);
      }
    } finally { keyboardActive = false; onDragEnd?.(); focusAgain(data); }
  };
  const click = event => consumeClick(event);
  host.addEventListener("pointerdown", down, true);
  host.addEventListener("keydown", key, true);
  host.addEventListener("click", click, true);
  return {
    isDragging: () => !!active || keyboardActive,
    consumeClick,
    cancel: () => active?.cancel?.(),
    destroy() {
      if (destroyed) return;
      destroyed = true; active?.cancel?.();
      host.removeEventListener("pointerdown", down, true);
      host.removeEventListener("keydown", key, true);
      host.removeEventListener("click", click, true);
      swallowedClick = null;
    },
  };
}
