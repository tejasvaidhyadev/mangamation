// DOM, popover and dialog helpers for the Writing workspace.

export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(n.style, v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (k === "html") n.innerHTML = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
export const svgNS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs = {}, ...children) {
  const n = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) n.setAttribute(k, v);
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
export const icon = (d, size = 18) =>
  svg("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, svg("path", { d }));
export const ICONS = {
  select: "M5 3l14 10-7 1-3 7z",
  pan: "M8 13V6a2 2 0 0 1 4 0v6-8a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v9c0 4-3 6-7 6-3 0-5-2-6-4l-3-5c-1-3 2-4 4 0z",
  add: "M4 4h16v16H4zM12 8v8M8 12h8",
  pencil: "m14 6 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20z",
  eraser: "m8 20-5-5a2 2 0 0 1 0-3L13 3a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-9 9H8zm-1-12 9 9m-4 3h9",
  marquee: "M4 8V4h4m3 0h2m3 0h4v4m0 3v2m0 3v4h-4m-3 0h-2m-3 0H4v-4m0-3v-2",
  note: "M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 18v-5a2 2 0 0 1 2-2h5M7 8h10M7 12h5",
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l5-5 4 4 3-3 6 6M16 8h.01",
  connect: "M7 17a3 3 0 1 1 0-.1M17 7a3 3 0 1 1 0-.1M9 15l6-6",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  right: "M4 12h16M14 6l6 6-6 6",
  left: "M20 12H4M10 6l-6 6 6 6",
  regen: "M20 7A8 8 0 0 0 6 5L3 8M3 3v5h5M4 17a8 8 0 0 0 14 2l3-3M21 21v-5h-5",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

const focusable = "button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),summary,[tabindex='0']";
// A reader creates its own stacking context. Keep its menus/dialogs inside it,
// above the book, so they remain visible and own keyboard focus.
const overlayHost = () => document.body.querySelector(".w-reader") || document.body;
const restoreOverlayFocus = (previous, host) => {
  const target = previous?.isConnected && !previous.disabled ? previous : host !== document.body ? host.querySelector(".w-book") : null;
  target?.focus({ preventScroll: true });
};
const focusOverlay = (box) => {
  if (!box.isConnected || box.contains(document.activeElement)) return;
  (box.querySelector(focusable) || box).focus({ preventScroll: true });
};
let openPop = null;
export function positionPopover(pop, x, y) {
  const r = pop.getBoundingClientRect();
  const left = Math.min(Math.max(8, x - r.width / 2), window.innerWidth - r.width - 8);
  const top = y + r.height + 16 > window.innerHeight ? Math.max(8, y - r.height - 12) : y + 12;
  Object.assign(pop.style, { left: left + "px", top: top + "px" });
}
export function popover(x, y, content, { className = "", onClose, trigger } = {}) {
  closePopover();
  const host = overlayHost(), previousFocus = document.activeElement;
  const pop = el("div", { class: "w-popover " + className, role: "dialog", tabindex: -1 }, content);
  host.appendChild(pop);
  queueMicrotask(() => focusOverlay(pop));
  positionPopover(pop, x, y);
  const outside = (e) => { if (!pop.contains(e.target) && !trigger?.contains(e.target)) closePopover(); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePopover(); } };
  const pending = openPop = { pop, onClose, outside, key, host, previousFocus };
  setTimeout(() => {
    if (openPop !== pending) return;
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
  }, 0);
  return pop;
}
export function closePopover() {
  if (!openPop) return;
  const { pop, onClose, outside, key, host, previousFocus } = openPop;
  const restore = pop.contains(document.activeElement) || document.activeElement === document.body;
  openPop = null;
  document.removeEventListener("pointerdown", outside, true);
  document.removeEventListener("keydown", key, true);
  pop.remove();
  if (restore) restoreOverlayFocus(previousFocus, host);
  onClose?.();
}

// canClose: while it returns false, Escape and a tap outside do not close (a run in progress).
export function modal(content, { className = "", onClose, label = "Dialog", canClose = () => true } = {}) {
  const host = overlayHost(), previousFocus = document.activeElement;
  const box = el("div", { class: "w-modal " + className, role: "dialog", "aria-modal": "true", "aria-label": label, tabindex: -1 }, content);
  const backdrop = el("div", { class: "w-modal-backdrop" }, box);
  host.appendChild(backdrop);
  queueMicrotask(() => focusOverlay(box));
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove(); document.removeEventListener("keydown", onKey, true);
    restoreOverlayFocus(previousFocus, host);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); if (canClose()) close(); }
    if (e.key === "Tab") {
      const f = [...box.querySelectorAll(focusable)];
      if (!f.length) { e.preventDefault(); box.focus(); return; }
      if (!box.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? f.at(-1) : f[0]).focus(); }
      else if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop && canClose()) close(); });
  return { box, close };
}

export function setBusy(btn, busy, text) {
  if (!btn) return;
  if (busy) { btn.dataset.label ??= btn.textContent; btn.textContent = text; btn.disabled = true; btn.classList.add("busy"); }
  else { if (btn.dataset.label) btn.textContent = btn.dataset.label; delete btn.dataset.label; btn.disabled = false; btn.classList.remove("busy"); }
}

/** Caret offset inside a contenteditable element (plain text). */
export function caretOffset(node) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !node.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0).cloneRange();
  r.selectNodeContents(node);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return r.toString().length;
}
export function setCaret(node, offset) {
  node.focus();
  const sel = window.getSelection();
  const r = document.createRange();
  let remaining = offset ?? node.textContent.length;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = walker.nextNode())) {
    if (remaining <= t.length) { r.setStart(t, remaining); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); return; }
    remaining -= t.length;
  }
  r.selectNodeContents(node);
  r.collapse(false);
  sel.removeAllRanges();
  sel.addRange(r);
}
