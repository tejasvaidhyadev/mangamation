// The manga as a book: a cover, then facing pages read right to left (or left to
// right). Pages turn like paper (the leaf lifts and folds over the spine), by
// tapping the page edges, swiping, the arrow buttons, the arrow keys or the page
// slider. In the full-screen reader, double-tap (or pinch) to zoom and drag to
// look around. Captions, balloons and scene titles are edited in place.

import { el } from "./writing-dom.js";

const ASPECT = 905 / 640;
const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * @param {object} o
 * @param {() => {cover: string, pages: string[]}} o.getPages
 * @param {() => boolean} o.rtl
 * @param {{page: number, index: number}} o.state   persists the open page across renders
 * @param {"pane"|"reader"} o.mode
 * @param {(data: DOMStringMap) => object|null} o.editInfo  current text, speakers…
 * @param {(data: DOMStringMap, value: {text: string, speakerId?: string}) => void} o.onSave
 * @param {() => void} [o.onExpand]  open the full-screen reader (pane mode)
 * @param {() => void} [o.onClose]   close (reader mode)
 * @param {(page: number) => void} [o.onTurn]  after a turn (page 0 = cover)
 */
export function createBook(o) {
  const stage = el("div", { class: "w-book-stage" });
  const prevBtn = el("button", { type: "button", class: "w-turn", "aria-label": "Previous page" });
  const nextBtn = el("button", { type: "button", class: "w-turn", "aria-label": "Next page" });
  const where = el("span", { class: "w-book-where", "aria-live": "polite" });
  const slider = el("input", { type: "range", class: "w-book-slider", min: 0, max: 0, value: 0, step: 1, "aria-label": "Go to page" });
  const bar = el("div", { class: "w-book-bar" },
    slider,
    where,
    o.mode === "pane"
      ? el("button", { type: "button", class: "w-btn w-small", onclick: () => o.onExpand?.() }, "⤢ Full screen")
      : el("button", { type: "button", class: "w-btn w-small", onclick: () => o.onClose?.() }, "Close ✕"));
  const root = el("div", { class: `w-book ${o.mode}` }, stage, bar);
  prevBtn.addEventListener("click", (e) => { e.stopPropagation(); turn(-1); });
  nextBtn.addEventListener("click", (e) => { e.stopPropagation(); turn(1); });
  slider.addEventListener("input", () => {
    const v = views[Number(slider.value)];
    if (!v) return;
    o.state.page = v.cover ? 0 : v.first;
    render();
    o.onTurn?.(o.state.page);
  });

  let views = [];
  let geo = { pageW: 300, spread: false };
  let sheet = null;
  let flipping = null;
  const zoom = { z: 1, x: 0, y: 0 };
  const editingState = {};

  function measure() {
    if (o.mode === "reader") return { W: window.innerWidth - 110, H: window.innerHeight - 76 };
    const pane = root.closest(".w-doc-pane") || root.parentElement;
    const head = pane?.querySelector(".w-manga-head");
    const W = Math.max(260, (root.clientWidth || pane?.clientWidth || 600) - 92);
    // stacked layout (portrait tablets, phones): the page scrolls, so let the book be tall
    const stacked = window.innerWidth <= 980;
    const H = stacked ? Math.max(420, window.innerHeight * 0.8) : Math.max(360, (pane?.clientHeight || 700) - (head?.offsetHeight || 60) - 70);
    return { W, H };
  }
  function build() {
    const { cover, pages } = o.getPages();
    const { W, H } = measure();
    const singleW = Math.min(W, H / ASPECT);
    const spreadW = Math.min(W / 2, H / ASPECT);
    const spread = spreadW >= (o.mode === "reader" ? 300 : 230) && spreadW >= singleW * 0.6;
    const list = [{ pages: [cover], cover: true }];
    if (spread) for (let i = 0; i < pages.length; i += 2) list.push({ pages: pages.slice(i, i + 2), first: i + 1 });
    else pages.forEach((p, i) => list.push({ pages: [p], first: i + 1 }));
    return { list, pageW: Math.floor(spread ? spreadW : singleW), spread, total: pages.length };
  }
  /** Which side of the spread a page of view `v` sits on. */
  const sideOf = (v, i, rtl) => (v.pages.length === 1 ? "solo" : (i === 0) === rtl ? "right" : "left");
  function leaf(svg, side, pageW) {
    return el("div", { class: `w-leaf ${side}`, style: { width: pageW + "px", height: Math.round(pageW * ASPECT) + "px" }, html: svg });
  }
  function render({ slide = 0 } = {}) {
    editing.close();
    flipping?.finish();
    const { list, pageW, spread, total } = build();
    views = list;
    geo = { pageW, spread };
    // the position is a page number (0 = cover), so pane and reader agree
    const page = Math.max(0, Math.min(o.state.page || 0, total));
    let index = views.findIndex((x) => (x.cover ? page === 0 : page >= x.first && page < x.first + x.pages.length));
    if (index < 0) index = views.length - 1;
    o.state.index = index;
    const v = views[index];
    const rtl = o.rtl();
    const leaves = v.pages.map((svg, i) => leaf(svg, sideOf(v, i, rtl), pageW));
    if (rtl && leaves.length === 2) leaves.reverse(); // first page sits on the right
    sheet = el("div", { class: `w-spread ${v.cover ? "cover" : v.pages.length === 2 ? "open" : "single"}${slide ? (slide > 0 ? " turn-next" : " turn-prev") : ""}${rtl ? " rtl" : ""}` }, ...leaves);
    applyZoom();
    // the "next" control sits where the reader's eye goes next
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === views.length - 1;
    prevBtn.textContent = rtl ? "›" : "‹";
    nextBtn.textContent = rtl ? "‹" : "›";
    stage.replaceChildren(rtl ? nextBtn : prevBtn, sheet, rtl ? prevBtn : nextBtn);
    stage.style.minHeight = Math.round(pageW * ASPECT) + 8 + "px";
    slider.max = String(views.length - 1);
    slider.value = String(index);
    slider.style.direction = rtl ? "rtl" : "ltr"; // manga sliders run right to left too
    where.textContent = v.cover ? `Cover · ${total} page${total === 1 ? "" : "s"}` : v.pages.length === 2 ? `${v.first}–${v.first + 1} / ${total}` : `${v.first} / ${total}`;
  }
  /** Turn the leaf over the spine: the old page lifts and folds onto the other side. */
  function turn(d) {
    const from = o.state.index || 0;
    const next = from + d;
    if (next < 0 || next >= views.length || flipping) return;
    const old = views[from], neu = views[next];
    const rtl = o.rtl();
    o.state.page = neu.cover ? 0 : neu.first;
    resetZoom();
    const paper = !reduceMotion() && !old.cover && !neu.cover && old.pages.length === neu.pages.length;
    if (!paper) {
      render({ slide: reduceMotion() ? 0 : d });
      o.onTurn?.(o.state.page);
      return;
    }
    const pageOf = (v, side) => v.pages.find((_, i) => sideOf(v, i, rtl) === side) || "";
    render();
    const { pageW } = geo;
    const H = Math.round(pageW * ASPECT);
    const two = neu.pages.length === 2;
    // the leaf starts on the side the reader turns from
    const start = (d > 0) === rtl ? "left" : "right";
    const land = start === "left" ? "right" : "left";
    const front = two ? pageOf(old, start) : old.pages[0];
    const back = two ? pageOf(neu, land) : "";
    const x = two ? (start === "left" ? 0 : pageW) : 0;
    const cover = two && pageOf(old, land) ? el("div", { class: "w-flip-under", style: { left: (land === "left" ? 0 : pageW) + "px", width: pageW + "px", height: H + "px" }, html: pageOf(old, land) }) : null;
    const flip = el("div", { class: "w-flip", style: { left: x + "px", width: pageW + "px", height: H + "px", transformOrigin: start === "left" ? "right center" : "left center" } },
      el("div", { class: "w-face front", html: front }, el("i", { class: "w-fold" })),
      el("div", { class: "w-face back" + (back ? "" : " blank"), html: back }, el("i", { class: "w-fold" })));
    if (cover) sheet.appendChild(cover);
    sheet.appendChild(flip);
    const angle = start === "left" ? 180 : -180;
    const anim = flip.animate([{ transform: "rotateY(0deg)" }, { transform: `rotateY(${angle * 0.5}deg)`, offset: 0.5 }, { transform: `rotateY(${angle}deg)` }], { duration: 620, easing: "cubic-bezier(.45,.05,.35,1)" });
    const shades = [...flip.querySelectorAll(".w-fold")].map((s) => s.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }], { duration: 620 }));
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      flip.remove();
      cover?.remove();
      flipping = null;
    };
    // the page underneath shows once the leaf has passed the middle
    if (cover) setTimeout(() => cover.remove(), 330);
    anim.onfinish = end;
    flipping = { finish: () => { anim.finish(); shades.forEach((s) => s.finish()); end(); } };
    o.onTurn?.(o.state.page);
  }

  // ---------------------------------------------------------------- zoom (reader)
  function applyZoom() {
    if (!sheet) return;
    sheet.style.transform = zoom.z > 1 ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.z})` : "";
    root.classList.toggle("zoomed", zoom.z > 1);
  }
  function resetZoom() { zoom.z = 1; zoom.x = 0; zoom.y = 0; applyZoom(); }
  function zoomAt(clientX, clientY, z) {
    const r = sheet.getBoundingClientRect();
    // keep the point under the finger where it is
    const cx = clientX - (r.left + r.width / 2) + zoom.x, cy = clientY - (r.top + r.height / 2) + zoom.y;
    const k = z / zoom.z;
    zoom.x = clamp(zoom.x - cx * (k - 1), z), zoom.y = clampY(zoom.y - cy * (k - 1), z);
    zoom.z = z;
    if (z <= 1.01) resetZoom(); else applyZoom();
  }
  const clamp = (x, z) => { const w = (sheet?.offsetWidth || 600) * (z - 1) * 0.5; return Math.max(-w, Math.min(w, x)); };
  const clampY = (y, z) => { const h = (sheet?.offsetHeight || 800) * (z - 1) * 0.5; return Math.max(-h, Math.min(h, y)); };

  // ---------------------------------------------------------------- tap, swipe, pinch, keys
  const pts = new Map();
  let down = null, pinch = null, lastTap = 0;
  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".w-medit,.w-turn")) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (o.mode === "reader" && pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom.z, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      down = null;
      return;
    }
    down = { x: e.clientX, y: e.clientY, t: Date.now(), target: e.target, zx: zoom.x, zy: zoom.y };
    if (zoom.z > 1) stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const z = Math.max(1, Math.min(3, (pinch.z * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d));
      zoomAt(pinch.cx, pinch.cy, z);
      return;
    }
    if (down && zoom.z > 1) {
      zoom.x = clamp(down.zx + e.clientX - down.x, zoom.z);
      zoom.y = clampY(down.zy + e.clientY - down.y, zoom.z);
      applyZoom();
    }
  });
  const lift = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  stage.addEventListener("pointercancel", (e) => { lift(e); down = null; });
  stage.addEventListener("pointerup", (e) => {
    lift(e);
    if (!down || e.target.closest(".w-medit,.w-turn")) { down = null; return; }
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    const start = down;
    down = null;
    if (zoom.z > 1 && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) return; // that was a pan
    const rtl = o.rtl();
    if (zoom.z === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) { turn((dx > 0) === rtl ? 1 : -1); return; }
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return;
    const target = start.target.closest?.(".m-edit");
    if (target) { openEditor(target); return; }
    const r0 = stage.getBoundingClientRect();
    const mid = (e.clientX - r0.left) / r0.width;
    const panel = start.target.closest?.("[data-beat]");
    if (panel && o.onPanel && zoom.z === 1 && mid >= 0.16 && mid <= 0.84 && o.mode === "pane") { o.onPanel(panel.dataset.beat, e.clientX, e.clientY); return; }
    // double tap: zoom in the reader
    const now = Date.now();
    if (o.mode === "reader" && now - lastTap < 320) { lastTap = 0; zoomAt(e.clientX, e.clientY, zoom.z > 1 ? 1 : 2.2); return; }
    lastTap = now;
    if (zoom.z > 1) return;
    const r = stage.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    if (fx < 0.16) turn(rtl ? 1 : -1);
    else if (fx > 0.84) turn(rtl ? -1 : 1);
  });
  stage.addEventListener("wheel", (e) => {
    if (o.mode !== "reader" || !(e.ctrlKey || zoom.z > 1)) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.max(1, Math.min(3, zoom.z * (e.deltaY < 0 ? 1.12 : 0.89))));
  }, { passive: false });
  const onKey = (e) => {
    if (!root.isConnected || editingState.open) return;
    if (o.mode === "pane" && !root.contains(document.activeElement) && document.activeElement !== document.body) return;
    const rtl = o.rtl();
    if (e.key === "ArrowLeft") { e.preventDefault(); turn(rtl ? 1 : -1); }
    if (e.key === "ArrowRight") { e.preventDefault(); turn(rtl ? -1 : 1); }
    if (e.key === "Escape" && o.mode === "reader") { if (zoom.z > 1) resetZoom(); else o.onClose?.(); }
  };
  document.addEventListener("keydown", onKey);
  root.tabIndex = -1;

  const editing = attachEditor(stage, o);
  const closeEditor = () => editing.close();
  const openEditor = (t) => editing.open(t);
  Object.defineProperty(editingState, "open", { get: () => editing.isOpen(), configurable: true });

  return {
    el: root,
    render: () => render(),
    turn,
    isEditing: () => editing.isOpen(),
    destroy() { document.removeEventListener("keydown", onKey); closeEditor(); flipping?.finish(); },
  };
}

/** In-place text editor over a caption, balloon or title inside `host` (position: relative). */
export function attachEditor(host, o) {
  let editor = null;
  function close() {
    editor?.remove();
    editor = null;
    host.querySelectorAll(".m-edit.editing").forEach((n) => n.classList.remove("editing"));
  }
  function open(target) {
    close();
    const info = o.editInfo(target.dataset);
    if (!info) return;
    target.classList.add("editing");
    const r = target.getBoundingClientRect();
    const sr = host.getBoundingClientRect();
    const text = el("textarea", { class: `w-medit-text ${info.kind}`, rows: info.kind === "title" || info.kind === "booktitle" ? 1 : 3, maxlength: info.kind === "line" ? 1000 : 4000, "aria-label": info.label }, info.text);
    const who = info.speakers?.length
      ? el("select", { "aria-label": "Who says it" }, ...info.speakers.map((s) => el("option", { value: s.id, selected: s.id === info.speakerId }, s.name)))
      : null;
    const data = { ...target.dataset };
    const save = () => {
      const v = text.value.trim();
      if (!v && !info.removable) { text.focus(); return; }
      close();
      o.onSave(data, { text: v, speakerId: who?.value || null });
    };
    text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    editor = el("div", { class: "w-medit", role: "dialog", "aria-label": info.label },
      el("div", { class: "w-medit-label" }, info.label),
      text,
      el("div", { class: "w-row w-between" },
        who ? el("label", { class: "w-medit-who" }, "Said by ", who) : el("span", { class: "w-hint" }, info.note || ""),
        el("div", { class: "w-row" },
          info.removable ? el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => { close(); o.onSave(data, { text: "", speakerId: null }); } }, "Delete") : null,
          el("button", { type: "button", class: "w-btn w-small", onclick: close }, "Cancel"),
          el("button", { type: "button", class: "w-btn w-primary w-small", onclick: save }, "Save"))));
    host.appendChild(editor);
    const width = Math.min(sr.width - 16, Math.max(260, r.width + 24));
    const left = Math.min(sr.width - width - 8, Math.max(8, r.left - sr.left - 12));
    const top = Math.max(8, Math.min(host.scrollHeight - 180, r.top - sr.top + host.scrollTop - 10));
    Object.assign(editor.style, { left: left + "px", top: top + "px", width: width + "px" });
    text.focus({ preventScroll: true });
    text.select();
  }
  return { open, close, isOpen: () => !!editor };
}
