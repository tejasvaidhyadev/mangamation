// The manga as a left-to-right book: a cover, then facing pages. Pages turn
// like paper (the leaf lifts and folds over the spine), by
// tapping the page edges, swiping, the arrow buttons, the arrow keys or the page
// slider. In the full-screen reader, double-tap (or pinch) to zoom and drag to
// look around. Captions, balloons and scene titles are edited in place.

import { el } from "./writing-dom.js";
import { BOOK_ASPECT as ASPECT, bookLayout, bookPosition, bookTurnIndex, bookPanelPage } from "./book-navigation.js";
import { attachThoughtDrag } from "./manga-thought-drag.js";

const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Coalesce live artwork updates while lettering is being edited. */
export function createBookRefresh({ isEditing, render }) {
  let pending = false, destroyed = false;
  const flush = () => {
    if (!pending || destroyed || isEditing()) return false;
    pending = false;
    render();
    return true;
  };
  return {
    request() { if (destroyed) return false; pending = true; return flush(); },
    flush,
    destroy() { destroyed = true; pending = false; },
  };
}

/**
 * @param {object} o
 * @param {() => {cover: string, pages: string[]}} o.getPages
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
  const artworkStatus = o.mode === "reader" && o.getStatus ? el("span", { class: "w-hint", role: "status" }) : null;
  const slider = el("input", { type: "range", class: "w-book-slider", min: 0, max: 0, value: 0, step: 1, "aria-label": "Go to page" });
  const bar = el("div", { class: "w-book-bar" },
    slider,
    where,
    artworkStatus,
    o.onDownload ? el("button", { type: "button", class: "w-btn w-small", "aria-haspopup": "menu", onclick: e => o.onDownload(e) }, "Download") : null,
    o.mode === "pane"
      ? el("button", { type: "button", class: "w-btn w-small", onclick: () => o.onExpand?.() }, "⤢ Full screen")
      : el("button", { type: "button", class: "w-btn w-small", onclick: () => o.onClose?.() }, "Close ✕"));
  const root = el("div", { class: `w-book ${o.mode}`, dir: "ltr", "aria-label": "Manga book, read left to right" }, stage, bar);
  prevBtn.addEventListener("click", (e) => { e.stopPropagation(); turn(-1); });
  nextBtn.addEventListener("click", (e) => { e.stopPropagation(); turn(1); });
  slider.addEventListener("input", () => {
    const v = views[Number(slider.value)];
    if (!v) return;
    o.state.page = v.cover ? 0 : v.first;
    resetZoom();
    render();
    o.onTurn?.(o.state.page);
  });

  let views = [];
  let renderedPage = null, pagePanels = null, panelSignature = "", activePanel = null;
  let geo = { pageW: 300, spread: false };
  let sheet = null;
  let flipping = null;
  const zoom = { z: 1, x: 0, y: 0 };
  const editingState = {};

  function measure() {
    if (o.mode === "reader") return { W: Math.max(1, root.clientWidth - 100), H: Math.max(1, root.clientHeight - bar.offsetHeight - 34) };
    const pane = root.closest(".w-doc-pane") || root.parentElement;
    const W = Math.max(1, (root.clientWidth || pane?.clientWidth || 600) - 92);
    const H = Math.max(1, root.clientHeight - bar.offsetHeight - 28);
    return { W, H };
  }
  function build() {
    const { W, H } = measure();
    const content = o.getPages();
    return { ...bookLayout(content, { width: W, height: H, reader: o.mode === "reader" }), panels: content.pages?.panels };
  }
  /** Which side of the spread a page of view `v` sits on. */
  const sideOf = (v, i) => v.pages.length === 1 ? "solo" : i === 0 ? "left" : "right";
  function leaf(svg, side, pageW) {
    return el("div", { class: `w-leaf ${side}`, style: { width: pageW + "px", height: Math.round(pageW * ASPECT) + "px" }, html: svg });
  }
  function render({ slide = 0 } = {}) {
    thoughtDrag.cancel?.();
    const focused = root.contains(document.activeElement) ? document.activeElement : null;
    editing.close();
    flipping?.finish();
    const { views: list, pageW, spread, total, panels } = build();
    const nextSignature = panels ? JSON.stringify(panels) : "";
    if (o.state.page === renderedPage && nextSignature !== panelSignature) {
      const focus = focused?.closest?.(".m-edit[data-panel],[data-beat]")?.dataset;
      const anchor = focus?.scene && (focus.panel || focus.beat)
        ? { sceneId: focus.scene, key: focus.panel || focus.beat } : activePanel;
      o.state.page = bookPanelPage(pagePanels, panels, o.state.page, anchor);
    } else if (o.state.page !== renderedPage) activePanel = null;
    pagePanels = panels; panelSignature = nextSignature;
    views = list;
    geo = { pageW, spread };
    // the position is a page number (0 = cover), so pane and reader agree
    const { page, index } = bookPosition(views, o.state.page, total);
    o.state.page = page;
    renderedPage = page;
    o.state.index = index;
    const v = views[index];
    if (!v) {
      sheet = null; stage.replaceChildren(); where.textContent = "No pages";
      prevBtn.disabled = nextBtn.disabled = slider.disabled = true;
      slider.max = slider.value = "0";
      return;
    }
    const leaves = v.pages.map((svg, i) => leaf(svg, sideOf(v, i), pageW));
    sheet = el("div", { class: `w-spread ${v.cover ? "cover" : v.pages.length === 2 ? "open" : "single"}${slide ? (slide > 0 ? " turn-next" : " turn-prev") : ""}` }, ...leaves);
    applyZoom();
    // the "next" control sits where the reader's eye goes next
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === views.length - 1;
    prevBtn.textContent = "‹";
    nextBtn.textContent = "›";
    stage.replaceChildren(prevBtn, sheet, nextBtn);
    stage.style.minHeight = Math.round(pageW * ASPECT) + 8 + "px";
    slider.max = String(views.length - 1);
    slider.value = String(index);
    slider.disabled = views.length < 2;
    slider.style.direction = "ltr";
    if (artworkStatus) { const status = o.getStatus(); artworkStatus.textContent = status?.text || ""; artworkStatus.title = status?.title || ""; }
    where.textContent = v.cover ? `Cover · ${total} page${total === 1 ? "" : "s"}` : v.pages.length === 2 ? `${v.first}–${v.first + 1} / ${total}` : `${v.first} / ${total}`;
    slider.setAttribute("aria-valuetext", where.textContent);
    if (focused && document.activeElement !== focused) (focused.isConnected && !focused.disabled ? focused : root).focus({ preventScroll: true });
  }
  /** Turn the leaf over the spine: the old page lifts and folds onto the other side. */
  function turn(d) {
    flipping?.finish();
    const from = o.state.index || 0;
    const next = bookTurnIndex(views, from, d);
    if (next < 0 || next === from) return;
    const old = views[from], neu = views[next];
    o.state.page = neu.cover ? 0 : neu.first;
    resetZoom();
    const paper = !reduceMotion() && !old.cover && !neu.cover && old.pages.length === neu.pages.length;
    if (!paper) {
      render({ slide: reduceMotion() ? 0 : d });
      o.onTurn?.(o.state.page);
      return;
    }
    const pageOf = (v, side) => v.pages.find((_, i) => sideOf(v, i) === side) || "";
    render();
    const { pageW } = geo;
    const H = Math.round(pageW * ASPECT);
    const two = neu.pages.length === 2;
    // the leaf starts on the side the reader turns from
    const start = d > 0 ? "right" : "left";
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
    const anim = flip.animate([{ transform: "rotateY(0deg)" }, { transform: `rotateY(${angle * 0.5}deg)`, offset: 0.5 }, { transform: `rotateY(${angle}deg)` }], { duration: 320, easing: "cubic-bezier(.45,.05,.35,1)" });
    const shades = [...flip.querySelectorAll(".w-fold")].map((s) => s.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }], { duration: 320 }));
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      flip.remove();
      cover?.remove();
      flipping = null;
    };
    // the page underneath shows once the leaf has passed the middle
    if (cover) setTimeout(() => cover.remove(), 170);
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
    if (thoughtDrag.isDragging()) return;
    if (e.target.closest(".w-medit,.w-turn") || o.onThoughtMove && e.target.closest("[data-thought-index]") ||
        o.onSpeechMove && e.target.closest("[data-speech-index]")) return;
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
    if (zoom.z === 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) { turn(dx < 0 ? 1 : -1); return; }
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) return;
    const target = start.target.closest?.(".m-edit");
    if (target) { openEditor(target); return; }
    const r0 = stage.getBoundingClientRect();
    const mid = (e.clientX - r0.left) / r0.width;
    const panel = start.target.closest?.("[data-beat]");
    if (panel && o.onPanel && zoom.z === 1 && mid >= 0.16 && mid <= 0.84 && o.mode === "pane") { o.onPanel(panel.dataset.beat, e.clientX, e.clientY, panel.dataset.scene); return; }
    // double tap: zoom in the reader
    const now = Date.now();
    if (o.mode === "reader" && now - lastTap < 320) { lastTap = 0; zoomAt(e.clientX, e.clientY, zoom.z > 1 ? 1 : 2.2); return; }
    lastTap = now;
    if (zoom.z > 1) return;
    const r = stage.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    if (fx < 0.16) turn(-1);
    else if (fx > 0.84) turn(1);
  });
  stage.addEventListener("contextmenu", (event) => {
    const panel = event.target.closest?.("[data-beat]");
    if (!panel || !o.onPanel || event.target.closest(".w-medit")) return;
    event.preventDefault();
    o.onPanel(panel.dataset.beat, event.clientX, event.clientY, panel.dataset.scene);
  });
  stage.addEventListener("wheel", (e) => {
    if (o.mode !== "reader" || !(e.ctrlKey || zoom.z > 1)) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.max(1, Math.min(3, zoom.z * (e.deltaY < 0 ? 1.12 : 0.89))));
  }, { passive: false });
  const onKey = (e) => {
    if (e.defaultPrevented) return;
    if (!root.isConnected || root.closest("[hidden]")) return;
    if (document.body.querySelector(".w-modal-backdrop,.w-popover")) return;
    if (o.mode === "pane" && document.querySelector(".w-reader")) return;
    if (o.mode === "pane" && !root.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (e.key === "Tab" && o.mode === "reader") {
      const controls = [...root.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea, [tabindex='0']")];
      const first = controls[0], last = controls.at(-1);
      if (first && (e.shiftKey ? document.activeElement === first || document.activeElement === root : document.activeElement === last || document.activeElement === root)) {
        e.preventDefault(); (e.shiftKey ? last : first).focus();
      }
      return;
    }
    if (editingState.open) return;
    if (e.key === "Escape" && o.mode === "reader") { if (zoom.z > 1) resetZoom(); else o.onClose?.(); return; }
    if (e.target.closest?.("input,textarea,select,[contenteditable='true']")) return;
    if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); turn(-1); }
    if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); turn(1); }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault(); o.state.page = e.key === "Home" ? 0 : build().total; resetZoom(); render(); o.onTurn?.(o.state.page);
    }
  };
  document.addEventListener("keydown", onKey);
  root.tabIndex = 0;

  const liveRefresh = createBookRefresh({ isEditing: () => editing.isOpen() || thoughtDrag.isDragging(), render });
  const editing = attachEditor(stage, { ...o, onEditorClose: () => queueMicrotask(liveRefresh.flush) });
  const closeEditor = () => editing.close();
  const openEditor = (t) => editing.open(t);
  const thoughtDrag = attachThoughtDrag(stage, {
    onMove: (data, position) => {
      activePanel = { sceneId: data.scene, key: data.panel };
      return (data.speechIndex !== undefined ? o.onSpeechMove : o.onThoughtMove)?.(data, position);
    },
    onTap: target => { activePanel = { sceneId: target.dataset.scene, key: target.dataset.panel }; openEditor(target); },
    canStart: data => !!(data.speechIndex !== undefined ? o.onSpeechMove : o.onThoughtMove) && !editing.isOpen() && !flipping,
    onDragEnd: () => queueMicrotask(liveRefresh.flush),
  });
  Object.defineProperty(editingState, "open", { get: () => editing.isOpen(), configurable: true });

  return {
    el: root,
    render: () => render(),
    refresh: liveRefresh.request,
    resize() { const next = build(); if (next.pageW !== geo.pageW || next.spread !== geo.spread) render(); },
    turn,
    isEditing: () => editing.isOpen() || thoughtDrag.isDragging(),
    cancelGesture() { const active = thoughtDrag.isDragging(); thoughtDrag.cancel(); return active; },
    destroy() { liveRefresh.destroy(); thoughtDrag.destroy(); document.removeEventListener("keydown", onKey); closeEditor(); flipping?.finish(); },
  };
}

/** In-place text editor over a caption, balloon or title inside `host` (position: relative). */
export function attachEditor(host, o) {
  let editor = null;
  let cancelPending = null;
  function close() {
    const wasOpen = !!editor;
    cancelPending?.(); cancelPending = null;
    editor?.remove();
    editor = null;
    host.querySelectorAll(".m-edit.editing").forEach((n) => n.classList.remove("editing"));
    if (wasOpen) o.onEditorClose?.();
  }
  function open(target) {
    close();
    const data = { ...target.dataset, panel: target.dataset.panel || target.closest(".m-panel-lettering")?.dataset.panel };
    if (target.querySelector(".m-speech-body,.m-thought-body")) data.bubble = "true";
    if (target.querySelector(".m-thought-body,.m-thought-image")) data.thought = "true";
    const info = o.editInfo(data);
    if (!info) return;
    target.classList.add("editing");
    const r = target.getBoundingClientRect();
    const sr = host.getBoundingClientRect();
    const text = el("textarea", { class: `w-medit-text ${info.kind}`, rows: info.kind === "title" || info.kind === "booktitle" ? 1 : 3, maxlength: info.kind === "title" ? 200 : info.kind === "booktitle" ? 300 : 20000, "aria-label": info.label }, info.text);
    const who = info.speakers?.length
      ? el("select", { "aria-label": "Who says it" }, ...info.speakers.map((s) => el("option", { value: s.id, selected: s.id === info.speakerId }, s.name)))
      : null;
    const side = info.bubbleSide !== undefined ? el("select", { "aria-label": "Character side in this picture" },
      ...[["auto", "Automatic"], ["left", "Left"], ["center", "Center"], ["right", "Right"]].map(([value, label]) => el("option", { value, selected: value === info.bubbleSide }, label))) : null;
    const sideHint = side ? el("small", { class: "w-hint" }, "Position only; keeps the illustration and writing.") : null;
    const pictures = info.thoughtImages;
    const picture = pictures ? el("select", { "aria-label": "Thought picture" },
      el("option", { value: "", selected: !info.thoughtImage }, "Text only"),
      ...pictures.map(image => el("option", { value: image.id, selected: image.id === info.thoughtImage }, image.label))) : null;
    const imagePreview = picture ? el("img", { alt: "Selected thought picture", hidden: true,
      style: { display: "none", maxWidth: "100%", height: "96px", objectFit: "contain", margin: "4px auto" } }) : null;
    const uploadInput = picture ? el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, "aria-label": "Upload thought image" }) : null;
    let uploadedFile = null, saving = false, positionEditor = () => {};
    const upload = picture ? el("button", { type: "button", class: "w-btn w-small", onclick: () => uploadInput.click() }, "Upload thought image") : null;
    const imageHint = picture ? el("small", { class: "w-hint" }, "Choose a picture to fill the cloud. The full thought stays in the draft.") : null;
    const movePosition = data.speechIndex !== undefined ? o.onSpeechMove : data.thoughtIndex !== undefined ? o.onThoughtMove : null;
    const resetPosition = movePosition ? el("button", {
      type: "button", class: "w-btn w-small", onclick: () => {
        if (movePosition(data, null) !== false) close();
      },
    }, "Reset position") : null;
    const error = el("small", { class: "w-error", role: "status", hidden: true });
    const updatePreview = () => {
      if (!picture) return;
      const image = !uploadedFile && pictures.find(item => item.id === picture.value);
      imagePreview.hidden = !image; imagePreview.style.display = image ? "block" : "none";
      if (image) imagePreview.src = image.data;
      imageHint.textContent = uploadedFile ? `Ready to upload: ${uploadedFile.name}` : "Choose a picture to fill the cloud. The full thought stays in the draft.";
      positionEditor();
    };
    picture?.addEventListener("change", () => { uploadedFile = null; uploadInput.value = ""; refreshSide(); });
    uploadInput?.addEventListener("change", () => {
      const file = uploadInput.files?.[0]; if (!file) return;
      uploadedFile = file; imagePreview.hidden = true; imagePreview.style.display = "none";
      imageHint.textContent = `Ready to upload: ${file.name}`;
      refreshSide();
    });
    updatePreview();
    const changed = () => text.value.trim() !== info.text.trim() || !!who && who.value !== info.speakerId;
    const refreshSide = () => {
      if (resetPosition) resetPosition.disabled = saving || changed() || !!uploadedFile;
      if (side) { side.disabled = saving || changed() || !!uploadedFile; sideHint.textContent = changed() ? "Save wording first, then place its bubble." : uploadedFile ? "Save the uploaded picture first, then choose the character side." : "Position only; keeps the illustration and writing."; }
      if (picture) { picture.disabled = upload.disabled = saving || changed(); if (changed()) imageHint.textContent = "Save wording first, then choose its thought picture."; else updatePreview(); }
    };
    text.addEventListener("input", refreshSide);
    who?.addEventListener("change", refreshSide);
    const save = () => {
      if (saving) return;
      const v = text.value.trim();
      if (!v && !info.removable) { text.focus(); return; }
      const controller = new AbortController(), currentEditor = editor;
      const value = { text: v, speakerId: who?.value || data.speaker || null, textChanged: changed(), bubbleSide: side && !side.disabled ? side.value : undefined,
        ...(picture && !picture.disabled ? uploadedFile ? { thoughtImageFile: uploadedFile, signal: controller.signal } : { thoughtImage: picture.value || null } : {}) };
      const result = o.onSave(data, value);
      if (!result?.then) { if (result !== false) close(); return; }
      saving = true; cancelPending = () => controller.abort();
      text.disabled = true; if (who) who.disabled = true;
      refreshSide(); error.hidden = true;
      result.then(ok => { if (editor === currentEditor && ok !== false) close(); }, failure => {
        if (editor === currentEditor) { error.textContent = failure?.message || "The image could not be saved."; error.hidden = false; }
      }).finally(() => {
        if (editor !== currentEditor) return;
        saving = false; cancelPending = null; text.disabled = false; if (who) who.disabled = false; refreshSide();
      });
    };
    text.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    });
    editor = el("div", { class: "w-medit", role: "dialog", "aria-label": info.label },
      el("div", { class: "w-medit-label" }, info.label),
      text,
      picture ? el("label", { class: "w-medit-who", style: { display: "grid", gap: "4px", margin: "8px 0" } },
        "Thought picture", picture, imagePreview, upload, uploadInput, imageHint) : null,
      side ? el("label", { class: "w-medit-who", style: { display: "grid", gap: "4px", margin: "8px 0" } }, "Character side in this picture", side, sideHint) : null,
      resetPosition ? el("div", { class: "w-thought-position" },
        el("small", { class: "w-hint" }, `Drag the ${data.speechIndex !== undefined ? "speech bubble" : "cloud"} over the picture. Arrow keys move it; Home restores automatic placement.`), resetPosition) : null,
      error,
      el("div", { class: "w-row w-between" },
        who ? el("label", { class: "w-medit-who" }, "Said by ", who) : el("span", { class: "w-hint" }, info.note || ""),
        el("div", { class: "w-row" },
          info.removable ? el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => { if (o.onSave(data, { text: "", speakerId: null }) !== false) close(); } }, "Delete") : null,
          el("button", { type: "button", class: "w-btn w-small", onclick: close }, "Cancel"),
          el("button", { type: "button", class: "w-btn w-primary w-small", onclick: save }, "Save"))));
    host.appendChild(editor);
    const width = Math.min(sr.width - 16, Math.max(260, r.width + 24));
    const left = Math.min(sr.width - width - 8, Math.max(8, r.left - sr.left - 12));
    Object.assign(editor.style, { width: width + "px", maxHeight: Math.max(100, sr.height - 16) + "px", overflowY: "auto" });
    positionEditor = () => {
      if (!editor) return;
      const height = editor.getBoundingClientRect().height;
      const top = Math.max(8, Math.min(sr.height - height - 8, r.top - sr.top - 10)) + host.scrollTop;
      Object.assign(editor.style, { left: left + "px", top: top + "px" });
    };
    positionEditor();
    text.focus({ preventScroll: true });
    text.select();
  }
  return { open, close, isOpen: () => !!editor };
}
