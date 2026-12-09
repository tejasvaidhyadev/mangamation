// Notes, references, sketches and the optional stage share one scene board.

import { el, svg, icon, ICONS, popover, closePopover, positionPopover } from "./writing-dom.js";
import { activeNet, EXPRESSIONS, okUrl, uid } from "../model.js";
import { readArtwork, addArtwork } from "../media.js";
import { resolveSceneReferences } from "./scene-references.js";
import { assignedCharacterReference } from "./identity-references.js";
import { assignImageUse, imageUseValue } from "./board-image-roles.js";
import { boardMaterial, boardConnection, connectBoardMaterial } from "./board-connections.js";
import { captureBoardImport } from "./board-import-target.js";
import { BOARD_ZOOM_MIN, BOARD_ZOOM_MAX, clampBoardZoom, boardSurface, preserveBoardView, zoomBoardAt, panBoardBy, fitBoardZoom, boardPoint, boardPercent } from "./board-viewport.js";
import { createCanvasSpaceResolver, canvasPercent, stageRectangle, stageGrabOffset, stageDragPosition, canvasBounds, unionCanvasBounds, resizeCanvasBox } from "./board-canvas.js";
import { captureCanvasDrag } from "./board-pointer-drag.js";
import "./board-enhancements.css";
import { lookOf, palette, toneDefs, bust } from "./manga-art.js";
import { visualIntent } from "./manga-intent.js";
import { explainShots, SHOT_LABELS, chapterBeats, scenePacingSummary, nearer, CARD_USE } from "./manga-render.js";
import {
  MAX_SKETCH_LABELS, MAX_SKETCH_LABEL, MAX_SKETCH_PROMPT,
  sketchLabels, looseStrokeIndices, strokeBounds, selectSketchStrokes, deleteSketchDrawing, eraseSketchStrokes,
} from "./sketch-labels.js";
import {
  addToCast, isMutual, netName, round1, sceneEnd, scenesByTime, addBoardNote, addBoardImage, writeActionIntoDraft,
  NOTE_COLORS, dialogueRows, setDialogueRow, stagePlace, previousStage, carryOverPositions,
  saveToLibrary, addFromLibrary, addDropped,
} from "./writing-model.js";

const NOTE_FILL = { yellow: "#fff3a6", pink: "#ffd9e3", blue: "#d8ecff", green: "#dcf5d3" };
const TITLES = { action: "What happens", dialogue: "Dialogue", notes: "Visual notes" };
// One-tap shots for the Visual note: only shots the renderer can draw.
const SHOT_CHIPS = [["Establishing", "establishing shot"], ["Wide", "wide shot"], ["Two-shot", "two-shot"], ["Over-the-shoulder", "over the shoulder"], ["Close-up", "close-up"], ["Hands", "close-up of hands"], ["Shadow", "in shadow"]];
// Image is a visual reference. The other materials are editable cards.
const KINDS = {
  note: { label: "Note", icon: "📝", color: "yellow", hint: "Adds context to the scene prompt", placeholder: "A detail that belongs to this scene…" },
  image: { label: "Image", icon: "🖼️", hint: "A visual reference" },
  prop: { label: "Prop", icon: "🧰", color: "blue", hint: "An object in the scene", placeholder: "An object in the scene, e.g. a red umbrella" },
  place: { label: "Visual detail", icon: "📍", color: "green", hint: "A visual detail for the AI prompt", placeholder: "e.g. Paper lanterns over the gate" },
  outfit: { label: "Outfit", icon: "👕", color: "pink", hint: "What someone wears", placeholder: "What someone wears here, e.g. a torn school blazer" },
  sfx: { label: "Sound effect", icon: "💥", color: "yellow", hint: "Lettered in this scene’s action panels", placeholder: "The sound, e.g. KRAK!" },
  mood: { label: "Mood", icon: "🌙", color: "blue", hint: "Describe how the scene should feel", placeholder: "How the scene should feel" },
  quote: { label: "Quote", icon: "❝", color: "yellow", hint: "Keep a line with the scene", placeholder: "A line to keep in mind" },
  link: { label: "Link", icon: "🔗", color: "blue", hint: "AI uses your description without opening the link", placeholder: "What this link is for" },
};
const kindOf = (n) => (KINDS[n?.kind] && n.kind !== "image" ? n.kind : "note");
const CHARACTER_MATERIALS = new Set(["note", "image", "prop", "outfit"]);
const FACE_NAMES = { neutral: "Calm", smile: "Smiling", grin: "Grinning", determined: "Determined", sad: "Sad", shock: "Shocked", angry: "Angry", menace: "Menacing" };
const tilt = (id) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return ((h % 5) - 2) * 0.7; };

export function createBoard(w) {
  const { api, st, act } = w;
  const title = el("input", { class: "w-board-title", maxlength: 160, "aria-label": "Scene title", placeholder: "Untitled scene" });
  const menuBtn = el("button", { type: "button", class: "w-icon-btn", "aria-label": "Scene options", title: "Scene options" }, icon(ICONS.more, 18));
  const { tabs: leftTabs } = w.leftTabs("stager");
  // scene navigation: ‹ 2 / 5 › in story order
  const prevScene = el("button", { type: "button", class: "w-icon-btn w-stager-step", "aria-label": "Previous scene", title: "Previous scene (Alt+←)", onclick: () => stepScene(-1) }, "‹");
  const nextScene = el("button", { type: "button", class: "w-icon-btn w-stager-step", "aria-label": "Next scene", title: "Next scene (Alt+→)", onclick: () => stepScene(1) }, "›");
  const sceneCount = el("span", { class: "w-stager-count", "aria-live": "polite" });
  const sceneNav = el("div", { class: "w-stager-nav", role: "group", "aria-label": "Scenes" }, prevScene, sceneCount, nextScene);
  const timeChip = el("button", { type: "button", class: "w-stager-chip", title: "Open the relationship graph this scene reads", onclick: () => { const sc = scene(); if (sc) act.showNet(sc.start); } });
  const panelBtn = el("button", { type: "button", class: "w-btn w-small w-stager-panel-btn", "aria-controls": "w-stage-editor" }, "Scene panel");
  const fileIn = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
  const drawingFileIn = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", "aria-label": "Character drawing file", hidden: true });
  const settingFileIn = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", "aria-label": "Setting image file", hidden: true });
  const tool = (label, glyph, attrs = {}) => el("button", {
    type: "button", class: "w-scene-tool", "aria-label": label,
    "data-tool-tip": attrs["aria-keyshortcuts"] ? `${label} · ${attrs["aria-keyshortcuts"]}` : label,
    ...attrs,
  }, icon(glyph, 20));
  const moveBtn = tool("Move", ICONS.select, { "aria-pressed": "true", "aria-keyshortcuts": "V",
    onclick: () => { st.linkFrom = null; chooseCanvasTool("move"); } });
  const sketchBtn = tool("Sketch", ICONS.pencil, { "aria-pressed": "false", "aria-keyshortcuts": "P",
    onclick: () => chooseCanvasTool(st.sketching ? "move" : "sketch") });
  const eraseBtn = tool("Erase strokes", ICONS.eraser, { hidden: true, "aria-pressed": "false", "aria-keyshortcuts": "E",
    onclick: () => chooseCanvasTool(eraseMode ? "move" : "erase") });
  const labelBtn = tool("Label by area", ICONS.marquee, { hidden: true, "aria-pressed": "false", "aria-keyshortcuts": "L",
    onclick: () => chooseCanvasTool(labelMode ? "move" : "label") });
  const sketchHint = el("span", { class: "w-sketch-hint", role: "status", hidden: true });
  // The scene panel: docked beside the canvas on wide screens, over it on narrow ones.
  const editor = el("aside", { id: "w-stage-editor", class: "w-stage-editor w-inspector", "aria-label": "Scene panel" });
  const editorBody = el("div", { class: "w-stage-editor-body", role: "tabpanel" });
  const drawer = el("div", { class: "w-drawer w-inspector-materials", id: "w-add-drawer", role: "tabpanel", hidden: true, "aria-label": "Saved materials" });
  const addBtn = tool("Materials", ICONS.add, { "aria-haspopup": "dialog", "aria-expanded": "false",
    onclick: () => { if (addBtn.getAttribute("aria-expanded") === "true") closePopover(); else openAddMenu(); } });
  const PANEL_TABS = [["cast", "Cast", "♙"], ["dialogue", "Dialogue", "▤"], ["action", "Details", "✎"], ["materials", "Library", "✦"]];
  const tabButtons = new Map();
  const tabList = el("div", { class: "w-inspector-tabs", role: "tablist", "aria-label": "Scene panel" });
  for (const [key, label, glyph] of PANEL_TABS) {
    const b = el("button", { type: "button", role: "tab", class: "w-inspector-tab", "data-tab": key, "aria-selected": "false",
      onclick: () => setEditor(key, b) }, el("span", { class: "w-tool-symbol", "aria-hidden": "true" }, glyph), el("span", { class: "w-inspector-tab-label" }, label));
    tabButtons.set(key, b);
    tabList.append(b);
  }
  tabList.addEventListener("keydown", (e) => {
    const keys = [...tabButtons.keys()];
    const i = keys.indexOf(editorKey);
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    setEditor(keys[(i + d + keys.length) % keys.length]);
  });
  const editorDone = el("button", { type: "button", class: "w-x w-inspector-close", "aria-label": "Hide the scene panel", title: "Hide the scene panel", onclick: () => setEditor(null) }, "×");
  const editorTitle = el("h3", { id: "w-stage-editor-title", class: "w-inspector-title" });
  editor.append(el("div", { class: "w-inspector-head" }, tabList, editorDone), editorTitle, editorBody, drawer);
  editorBody.addEventListener("focusout", () => requestAnimationFrame(() => { if (!editor.hidden && root.isConnected) render(); }));
  const noteButton = tool("Sticky note", ICONS.note, { "aria-keyshortcuts": "N", onclick: () => addKind("note") });
  const imageButton = tool("Add image", ICONS.image, { "aria-keyshortcuts": "I", onclick: () => addKind("image") });
  const tools = el("div", { class: "w-scene-tools", role: "group", "aria-label": "Scene tools" },
    el("div", { class: "w-scene-tool-group" }, moveBtn, sketchBtn, eraseBtn, labelBtn),
    el("div", { class: "w-scene-tool-group" }, noteButton, imageButton, addBtn), fileIn, drawingFileIn, settingFileIn);
  const banner = el("div", { class: "w-board-banner", hidden: true });
  const board = el("div", { class: "w-board" });
  const links = svg("svg", { class: "w-board-links" });
  const sketch = svg("svg", { class: "w-board-sketch", viewBox: "0 0 100 100", preserveAspectRatio: "none" });
  const sketchTags = el("div", { class: "w-sketch-tags", "aria-label": "Sketch labels" });
  const stage = el("div", { class: "w-scene-stage", id: "scene-stage", hidden: true });
  const scrapHint = el("div", { class: "w-scrapbook-hint" },
    el("p", {}, "Double-click to write a note, or drop or paste an image here."));
  board.append(links, stage, scrapHint, sketchTags, sketchHint);
  const surface = el("div", { class: "w-board-surface" }, board);
  const scroll = el("div", { class: "w-board-scroll", tabindex: "0", role: "region", "aria-label": "Scene canvas. Pinch or Ctrl+scroll to zoom; scroll to pan." }, surface);
  const zoomOut = el("button", { type: "button", "aria-label": "Zoom out board", title: "Zoom out", onclick: () => setBoardZoom(boardZoom() / 1.2) }, "−");
  const zoomReset = el("button", { type: "button", "aria-label": "Reset board zoom", title: "Reset to 100%", onclick: () => setBoardZoom(1) }, "100%");
  const zoomIn = el("button", { type: "button", "aria-label": "Zoom in board", title: "Zoom in", onclick: () => setBoardZoom(boardZoom() * 1.2) }, "+");
  const zoomFit = el("button", { type: "button", "aria-label": "Fit board", title: "Fit the whole board", onclick: () => fitBoard() }, "Fit");
  tools.append(el("div", { class: "w-board-zoom", role: "group", "aria-label": "Board zoom" }, zoomOut, zoomReset, zoomIn, zoomFit));
  const area = el("div", { class: "w-board-area w-stager-area" }, tools, scroll, editor);
  const empty = el("div", { class: "w-board-empty", hidden: true },
    el("h3", {}, "No scene here yet"),
    el("p", { class: "w-hint" }, "Drag across the Scenes row of the timeline, or start one here."),
    el("button", { type: "button", class: "w-btn w-primary", onclick: () => act.openStager() }, "+ Scene"));
  const root = el("section", { class: "w-board-pane w-stager", "aria-label": "Stager", id: "workspace-stager" },
    el("div", { class: "w-pane-head w-stager-head" }, leftTabs, sceneNav, title, timeChip, panelBtn, menuBtn),
    banner, area, empty);

  const cards = new Map();
  let destroyed = false;
  const scene = () => w.currentScene();
  const sid = () => scene()?.id;
  let editorKey = "cast";
  let editorReturn = null;
  let stageOpen = true;
  let panelPref = false;
  let labelMode = false;
  let eraseMode = false;
  let erasure = null;
  const overlayMode = () => root.clientWidth > 0 && root.clientWidth < 860;
  const panelVisible = () => panelPref;
  let selectedCard = null;
  const inScene = (fn, label) => {
    return editScene(sid(), fn, label);
  };
  const editScene = (id, fn, label) => {
    return api.commit(() => { const s = api.project.scenes.find((x) => x.id === id); if (s) fn(s, api.project); }, null, label);
  };
  const references = (s) => resolveSceneReferences(api.project, s);
  const drawingFor = (s, id) => assignedCharacterReference(api.project, s, id);
  const referenceSignature = (s) => JSON.stringify([s.cast.map(id => {
    const ref = drawingFor(s, id); return ref && [ref.personaId, ref.assetId, ref.sceneId, ref.inherited, api.project.scenes.find(source => source.id === ref.sceneId)?.title];
  }), references(s).setting?.assetId]);
  const importTarget = (sceneId, spot) => captureBoardImport(api, sceneId, { ...spot, space: { ...spaceFor(sceneId) } }, () => !destroyed);
  const referenceSpace = createCanvasSpaceResolver();
  const spaceFor = (id = sid()) => referenceSpace(api.project.scenes.find(s => s.id === id), scroll.clientWidth, scroll.clientHeight);
  const preserveSpace = (s, space = spaceFor(s.id)) => { s.board ??= { notes: [], images: [], pos: {} }; s.board.space ??= { ...space }; };
  let viewBounds = null, resizeGesture = null;
  function contentBounds() {
    const s = scene(), space = spaceFor();
    const rectangles = [];
    if (!stage.hidden) rectangles.push({ x: stage.offsetLeft, y: stage.offsetTop, width: stage.offsetWidth, height: stage.offsetHeight });
    rectangles.push(...[...cards.values()].map(c => ({ x: c.offsetLeft, y: c.offsetTop, width: c.offsetWidth, height: c.offsetHeight })));
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const line of s?.strokes || []) for (const point of line) {
      const x = point[0] / 100 * space.width, y = point[1] / 100 * space.height;
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
    if (left !== Infinity) rectangles.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
    if (!rectangles.length) rectangles.push({ x: 0, y: 0, width: space.width, height: space.height });
    return canvasBounds(rectangles, 30);
  }

  // Zoom changes the viewport only; saved card, stage and sketch coordinates stay unchanged.
  const boardZoom = () => clampBoardZoom(st.boardZoom ?? 1);
  function boardExtent() {
    viewBounds = unionCanvasBounds(viewBounds, contentBounds());
    return { worldWidth: viewBounds.right - viewBounds.left, worldHeight: viewBounds.bottom - viewBounds.top,
      worldLeft: viewBounds.left, worldTop: viewBounds.top,
      viewportWidth: Math.max(1, scroll.clientWidth), viewportHeight: Math.max(1, scroll.clientHeight), scale: boardZoom() };
  }
  function applyBoardZoom(preserve = false) {
    const previous = { left: parseFloat(board.style.left) || 0, top: parseFloat(board.style.top) || 0,
      scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop };
    const extent = boardExtent();
    const preserved = preserve ? preserveBoardView(extent, previous) : null;
    if (preserved) viewBounds = preserved.bounds;
    const view = preserved?.surface || boardSurface(extent);
    Object.assign(surface.style, { width: `${view.width}px`, height: `${view.height}px` });
    Object.assign(board.style, { left: `${view.left}px`, top: `${view.top}px`, transform: `scale(${view.scale})` });
    board.style.setProperty("--canvas-left", `${viewBounds.left}px`);
    board.style.setProperty("--canvas-top", `${viewBounds.top}px`);
    board.style.setProperty("--canvas-width", `${viewBounds.right - viewBounds.left}px`);
    board.style.setProperty("--canvas-height", `${viewBounds.bottom - viewBounds.top}px`);
    const space = spaceFor();
    Object.assign(sketch.style, { left: `${viewBounds.left}px`, top: `${viewBounds.top}px`, width: `${viewBounds.right - viewBounds.left}px`, height: `${viewBounds.bottom - viewBounds.top}px` });
    sketch.setAttribute("viewBox", `${viewBounds.left / space.width * 100} ${viewBounds.top / space.height * 100} ${(viewBounds.right-viewBounds.left)/space.width*100} ${(viewBounds.bottom-viewBounds.top)/space.height*100}`);
    if (preserved) scroll.scrollTo(preserved.scrollLeft, preserved.scrollTop);
    zoomReset.textContent = `${Math.round(view.scale * 100)}%`;
    zoomOut.disabled = view.scale <= BOARD_ZOOM_MIN;
    zoomIn.disabled = view.scale >= BOARD_ZOOM_MAX;
  }
  const viewGestureActive = () => drag || pinDrag || stroke || selection || erasure || panDrag || stageDragging || resizeGesture;
  function setBoardZoom(scale, cursor = null) {
    if (!scene() || viewGestureActive()) return;
    const view = boardExtent();
    const next = zoomBoardAt({ ...view, scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop,
      cursorX: cursor?.x ?? view.viewportWidth / 2, cursorY: cursor?.y ?? view.viewportHeight / 2 }, scale);
    st.boardZoom = next.scale;
    applyBoardZoom();
    scroll.scrollTo(next.scrollLeft, next.scrollTop);
    scroll.dispatchEvent(new Event("boardzoom"));
    drawLinks();
  }
  function fitBoard() {
    if (!scene() || viewGestureActive()) return;
    viewBounds = contentBounds();
    const view = boardExtent();
    setBoardZoom(fitBoardZoom(view.worldWidth, view.worldHeight, view.viewportWidth, view.viewportHeight));
    scroll.scrollTo(0, 0);
  }
  function panCanvasBy(dx, dy) {
    if (!scene() || (!dx && !dy)) return;
    const next = panBoardBy({ ...boardExtent(), scrollLeft: scroll.scrollLeft, scrollTop: scroll.scrollTop }, dx, dy);
    viewBounds = next.bounds;
    applyBoardZoom();
    scroll.scrollTo(next.scrollLeft, next.scrollTop);
  }
  const cursorInBoard = (event) => {
    const rect = scroll.getBoundingClientRect();
    const x = event.clientX - rect.left - scroll.clientLeft, y = event.clientY - rect.top - scroll.clientTop;
    return { x: x >= 0 && x <= scroll.clientWidth ? x : scroll.clientWidth / 2,
      y: y >= 0 && y <= scroll.clientHeight ? y : scroll.clientHeight / 2 };
  };
  let nativeGesture = null, panDrag = null, stageDragging = false, cancelStageDrag = null;
  scroll.addEventListener("wheel", event => {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
    if (!event.ctrlKey && !event.metaKey) {
      // Text fields keep their own scrolling; the surrounding canvas pans freely.
      if (event.target.closest("textarea,select,[contenteditable]")) return;
      event.preventDefault(); event.stopPropagation();
      panCanvasBy(event.shiftKey && !event.deltaX ? event.deltaY * unit : event.deltaX * unit,
        event.shiftKey && !event.deltaX ? 0 : event.deltaY * unit);
      return;
    }
    event.preventDefault(); event.stopPropagation();
    if (nativeGesture) return;
    const delta = Math.max(-500, Math.min(500, event.deltaY * unit));
    setBoardZoom(boardZoom() * Math.exp(-delta * 0.002), cursorInBoard(event));
  }, { passive: false });
  scroll.addEventListener("gesturestart", event => {
    event.preventDefault(); event.stopPropagation();
    nativeGesture = { scale: boardZoom(), cursor: cursorInBoard(event) };
  }, { passive: false });
  scroll.addEventListener("gesturechange", event => {
    event.preventDefault(); event.stopPropagation();
    if (nativeGesture && Number.isFinite(event.scale)) setBoardZoom(nativeGesture.scale * event.scale, nativeGesture.cursor);
  }, { passive: false });
  const endNativeGesture = () => { nativeGesture = null; };
  scroll.addEventListener("gestureend", event => { event.preventDefault(); event.stopPropagation(); endNativeGesture(); }, { passive: false });
  document.addEventListener("gestureend", endNativeGesture);
  scroll.addEventListener("pointerdown", event => {
    if (viewGestureActive()) { event.preventDefault(); event.stopPropagation(); return; }
    const rect = scroll.getBoundingClientRect();
    if (event.clientX >= rect.left + scroll.clientLeft + scroll.clientWidth || event.clientY >= rect.top + scroll.clientTop + scroll.clientHeight) return;
    const background = event.button === 0 && (!event.pointerType || event.pointerType === "mouse") && !st.sketching && !labelMode && !eraseMode && !st.linkFrom &&
      !event.target.closest("[data-ckey],[data-token],[data-sketch-label],button,input,textarea,select,a");
    if ((event.button !== 1 && !background) || !scene()) return;
    event.preventDefault(); event.stopPropagation();
    scroll.focus({ preventScroll: true });
    if (background) selectCard(null);
    scroll.setPointerCapture(event.pointerId);
    panDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    scroll.classList.add("is-panning");
  }, true);
  scroll.addEventListener("pointermove", event => {
    if (!panDrag || event.pointerId !== panDrag.id) return;
    event.preventDefault(); event.stopPropagation();
    const dx = panDrag.x - event.clientX, dy = panDrag.y - event.clientY;
    panDrag.x = event.clientX; panDrag.y = event.clientY;
    panCanvasBy(dx, dy);
  });
  const endPan = event => {
    if (panDrag?.id !== event.pointerId) return;
    panDrag = null; scroll.classList.remove("is-panning");
    if (scroll.hasPointerCapture(event.pointerId)) scroll.releasePointerCapture(event.pointerId);
  };
  scroll.addEventListener("pointerup", endPan);
  scroll.addEventListener("pointercancel", endPan);
  scroll.addEventListener("lostpointercapture", endPan);

  /** Show a tab of the scene panel (null hides the panel). */
  function setEditor(key, trigger = null) {
    if (!key) {
      if (editor.contains(document.activeElement)) document.activeElement.blur();
      panelPref = false;
      render();
      (editorReturn?.isConnected ? editorReturn : panelBtn).focus({ preventScroll: true });
      return;
    }
    if (editor.contains(document.activeElement) && key !== editorKey) document.activeElement.blur();
    editorKey = key;
    editorReturn = trigger && !editor.contains(trigger) ? trigger : editorReturn;
    panelPref = true;
    if (key === "cast") stageOpen = true;
    setCanvasTool("move");
    render();
    tabButtons.get(key)?.focus({ preventScroll: true });
  }
  panelBtn.addEventListener("click", () => {
    if (panelVisible()) setEditor(null); else setEditor(editorKey, panelBtn);
  });
  function toggleStage(open) {
    setCanvasTool("move");
    stageOpen = open;
    render();
    if (open) scroll.scrollTop = 0;
  }
  function openAddMenu(point = null) {
    if (st.sketching || st.linkFrom || labelMode || eraseMode) {
      setCanvasTool("move");
      st.linkFrom = null;
      render();
    }
    const rect = addBtn.getBoundingClientRect();
    const clickSpot = point ? spotAt(point.x, point.y) : null;
    const returnTo = point ? scroll : addBtn;
    const add = (kind, spot) => { closePopover(); addKind(kind, spot); };
    const tiles = Object.entries(KINDS).map(([kind, material]) => {
      const label = kind === "note" ? "Sticky note" : kind === "image" ? "Add image" : material.label;
      const button = el("button", { type: "button", class: "w-material-sample", title: material.hint,
        style: { "--sample-paper": NOTE_FILL[material.color] || "#e3ebe6" },
        onclick: () => add(kind, clickSpot) },
      el("span", { class: "w-material-paper", "aria-hidden": "true" }, material.icon),
      el("span", {}, label));
      makeMaterialDraggable(button, kind, (spot) => add(kind, spot));
      return button;
    });
    const option = (label, run) => el("button", { type: "button", class: "w-btn w-small",
      onclick: () => { closePopover(); run(); } }, label);
    const pop = popover(point?.x ?? rect.left + rect.width / 2, point?.y ?? rect.bottom,
      el("div", { class: "w-material-tray" },
        el("h3", {}, "Materials"),
        option("Choose characters", () => setEditor("cast", addBtn)),
        el("div", { class: "w-material-grid", role: "group", "aria-label": "Choose a material" }, ...tiles),
        el("div", { class: "w-material-tray-footer" }, option("Saved materials", () => setEditor("materials", addBtn)))),
      { className: "w-material-popover", trigger: addBtn, onClose: () => {
        clearMaterialPreview();
        addBtn.setAttribute("aria-expanded", "false");
        returnTo.focus({ preventScroll: true });
      } });
    if (!point && getComputedStyle(tools).flexDirection === "column") {
      positionPopover(pop, rect.right + pop.offsetWidth / 2 + 10, rect.top - 12);
    }
    pop.setAttribute("aria-label", "Materials");
    addBtn.setAttribute("aria-expanded", "true");
    focusContextMenu(pop);
  }
  function stepScene(d) {
    const list = scenesByTime(api.project);
    const i = list.findIndex((x) => x.id === sid());
    const next = list[i + d];
    if (next) act.openStager({ sceneId: next.id });
  }
  root.addEventListener("keydown", (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    stepScene(e.key === "ArrowLeft" ? -1 : 1);
  });

  // ---------------------------------------------------------------- header
  title.addEventListener("blur", () => {
    const s = scene();
    if (!s) return;
    const next = title.value.trim() || s.title;
    title.value = next;
    if (next !== s.title) editScene(s.id, (sc) => { sc.title = next; }, "Rename scene");
  });
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") title.blur(); });
  menuBtn.addEventListener("click", () => act.sceneMenu(sid(), menuBtn));
  title.addEventListener("contextmenu", (e) => {
    if (e.shiftKey) return;
    e.preventDefault();
    act.sceneMenu(sid(), title, e);
  });

  // ---------------------------------------------------------------- tools
  /** The first empty patch of board in view (else below everything), in percent. */
  function visibleSpot(h = 130) {
    const W = board.clientWidth || 800, H = board.clientHeight || 700;
    const cw = cardWidth(W);
    const br = board.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
    const rects = [...cards.values()].map((c) => [c.offsetLeft - 8, c.offsetTop - 8, c.offsetWidth + 16, c.offsetHeight + 16]);
    if (!stage.hidden) {
      for (const item of stage.querySelectorAll("[data-token], .w-stage-start, .w-stage-caption")) {
        const r = item.getBoundingClientRect();
        const point = boardPoint(r.left, r.top, br, boardZoom());
        rects.push([point.x - 8, point.y - 8, r.width / boardZoom() + 16, r.height / boardZoom() + 16]);
      }
    }
    const free = (x, y) => !rects.some(([rx, ry, rw, rh]) => x < rx + rw && x + cw > rx && y < ry + rh && y + h > ry);
    const origin = boardPoint(sr.left + scroll.clientLeft, sr.top + scroll.clientTop, br, boardZoom());
    const x0 = origin.x + 8, y0 = origin.y + 8;
    const x1 = origin.x + scroll.clientWidth / boardZoom() - cw - 8;
    const y1 = origin.y + scroll.clientHeight / boardZoom() - h - 8;
    const pct = (x, y) => ({ x: round1(x / W * 100), y: round1(y / H * 100) });
    for (let y = y0; y <= y1; y += 24) for (let x = x0; x <= x1; x += 24) if (free(x, y)) return pct(x, y);
    for (let y = 0; y <= H - h; y += 24) for (let x = 8; x <= W - cw; x += 24) if (free(x, y)) return pct(x, y);
    const n = (scene()?.board?.notes.length || 0) % 6;
    return pct(x0 + 20 + n * 16, y0 + 20 + n * 16);
  }
  /** Add one thing of a kind at a spot (default: the first free place in view). */
  function addKind(kind, spot = null) {
    if (st.sketching || labelMode || eraseMode) {
      setCanvasTool("move");
      render();
    }
    if (kind === "image") { chooseImage({ spot, sceneId: sid() }); return; }
    const k = KINDS[kind] ? kind : "note";
    let id = null;
    const at = spot || visibleSpot();
    inScene((s) => {
      preserveSpace(s);
      const note = addBoardNote(s, { x: at.x, y: at.y, kind: k,
        color: k === "note" ? NOTE_COLORS[(s.board?.notes.length || 0) % NOTE_COLORS.length] : KINDS[k].color });
      attachMaterial(s, note, at);
      id = note.id;
    }, `Add ${KINDS[k].label.toLowerCase()}`);
    if (!id) return;
    requestAnimationFrame(() => editCard("note:" + id));
  }
  function addLibraryItem(itemId, spot = null) {
    let id = null;
    const at = spot || visibleSpot();
    inScene((s, p) => {
      preserveSpace(s);
      const note = addFromLibrary(p, s, itemId, { x: at.x, y: at.y });
      attachMaterial(s, note, at);
      id = note.id;
    }, "Add from library");
    if (id) requestAnimationFrame(() => editCard("note:" + id));
  }
  function attachMaterial(s, card, spot) {
    if (spot.persona && s.cast.includes(spot.persona)) {
      if (s.board?.images.includes(card)) assignImageUse(s, card, `persona:${spot.persona}`);
      else card.link = { kind: "persona", id: spot.persona };
    }
  }
  let pendingImage = null;
  function chooseImage(request) {
    pendingImage = { ...request, target: importTarget(request.sceneId, request.spot || visibleSpot(200)) };
    fileIn.click();
  }
  fileIn.addEventListener("change", async () => {
    const file = fileIn.files[0];
    fileIn.value = "";
    const request = pendingImage;
    pendingImage = null;
    if (!file || !request) return;
    try {
      const asset = await readArtwork(file);
      if (!request.target.available()) return;
      if (request.replaceKey) {
        if (!itemOf(api.project.scenes.find(sc => sc.id === request.sceneId), request.replaceKey)) return;
        const ok = request.target.apply((s, p) => {
          const image = itemOf(s, request.replaceKey);
          if (image) image.asset = addArtwork(p, asset);
        }, "Replace image");
        if (ok) api.notifyUndo("Image replaced.");
      } else {
        let id = null;
        const ok = request.target.apply((s, p, spot) => {
          const image = addBoardImage(s, addArtwork(p, asset), { x: spot.x, y: spot.y, caption: asset.name.replace(/\.\w+$/, "").slice(0, 300) });
          attachMaterial(s, image, spot);
          id = image.id;
        }, "Add image");
        if (ok && request.sceneId === sid()) selectCard("img:" + id, true);
      }
    } catch (err) { if (!destroyed) api.notify(err.message); }
  });
  let pendingDrawing = null, pendingSetting = null;
  function uploadDrawing(sceneId, personaId) {
    pendingDrawing = { sceneId, personaId, target: importTarget(sceneId, visibleSpot(200)) };
    drawingFileIn.click();
  }
  function uploadSetting(sceneId) {
    pendingSetting = { sceneId, target: importTarget(sceneId, visibleSpot(200)) };
    settingFileIn.click();
  }
  async function importReference(input, request, role) {
    const file = input.files[0];
    input.value = "";
    if (!file || !request) return;
    try {
      const asset = await readArtwork(file);
      if (!request.target.available()) return;
      const live = api.project.scenes.find(sc => sc.id === request.sceneId);
      if (role === "persona" && (!live.cast.includes(request.personaId) || !activeNet(api.project, live.start).personaIds.includes(request.personaId))) {
        api.notify("The character is no longer in this scene. Add them to the cast before uploading a drawing.");
        return;
      }
      const ok = request.target.apply((s, p, spot) => {
        const refs = resolveSceneReferences(p, s);
        const current = role === "persona" ? refs.characters.find(ref => ref.personaId === request.personaId) : refs.setting;
        let image = s.board?.images.find(item => item.id === current?.imageId);
        if (!image && (s.board?.images.length || 0) >= 20) throw new Error("This scene already has 20 images. Remove an unused image first.");
        const assetId = addArtwork(p, asset);
        const caption = role === "persona" ? p.personas.find(person => person.id === request.personaId)?.name || asset.name : asset.name.replace(/\.\w+$/, "");
        if (image) image.asset = assetId;
        else image = addBoardImage(s, assetId, { x: spot.x, y: spot.y, caption: caption.slice(0, 300) });
        assignImageUse(s, image, role === "persona" ? `persona:${request.personaId}` : "setting");
      }, role === "persona" ? "Upload character drawing" : "Upload setting image");
      if (ok) api.notifyUndo(role === "persona" ? "Character drawing updated." : "Setting image updated.");
    } catch (err) { if (!destroyed) api.notify(err.message); }
  }
  drawingFileIn.addEventListener("change", () => { const request = pendingDrawing; pendingDrawing = null; void importReference(drawingFileIn, request, "persona"); });
  settingFileIn.addEventListener("change", () => { const request = pendingSetting; pendingSetting = null; void importReference(settingFileIn, request, "setting"); });
  function removeDrawing(sceneId, personaId) {
    if (editScene(sceneId, (s, p) => {
      const refs = resolveSceneReferences(p, s);
      const ids = new Set(refs.assignments.filter(ref => ref.personaId === personaId).map(ref => ref.imageId));
      for (const image of s.board?.images || []) if (ids.has(image.id)) assignImageUse(s, image, "reference");
    }, "Remove character drawing")) api.notifyUndo("Drawing removed from the character; the image stays on the board.");
  }
  function removeSetting(sceneId) {
    if (editScene(sceneId, s => {
      const setting = references(s).setting;
      for (const image of s.board?.images || []) if (image.id === setting?.imageId || image.id === s.backgroundImage || image.link?.kind === "card" && image.link.id === "background") assignImageUse(s, image, "reference");
      delete s.backgroundImage;
      delete s.settingImage;
    }, "Remove setting image")) api.notifyUndo("Setting image removed; the image stays on the board.");
  }
  function setCanvasTool(tool) {
    st.sketching = tool === "sketch";
    labelMode = tool === "label";
    eraseMode = tool === "erase";
    erasure = null;
    if (tool !== "move") st.linkFrom = null;
  }
  function chooseCanvasTool(tool) {
    setCanvasTool(tool);
    render();
    scroll.focus({ preventScroll: true });
  }
  function clearSketch() {
    if (inScene((s) => { s.strokes = []; delete s.sketchLabels; }, "Clear sketch")) api.notifyUndo("Sketch cleared.");
  }
  function writeIntoDraft() {
    let n = 0;
    inScene((s) => { n = writeActionIntoDraft(s); }, "Write into draft");
    api.notify(n ? `Added ${n} sentence${n > 1 ? "s" : ""} to the draft. ${n > 1 ? "They stay" : "It stays"} highlighted until you Sync.` : "Everything in What happens is already in the draft.");
  }

  // ---------------------------------------------------------------- card builders
  function portraitHTML(persona, idx) {
    const drawing = scene() && drawingFor(scene(), persona.id);
    if (drawing?.data) return `<img class="w-portrait" src="${drawing.data}" alt="" draggable="false">`;
    const id = "pt" + persona.id.replace(/\W/g, "").slice(-12);
    return `<svg viewBox="20 6 200 236" class="w-portrait" aria-hidden="true"><defs>${toneDefs(id)}</defs>${bust(lookOf(persona, idx), palette(id), {})}</svg>`;
  }
  function castBody(s, net) {
    const p = api.project;
    const idx = (id) => p.personas.findIndex((x) => x.id === id);
    const chips = s.cast.map((id) => {
      const q = p.personas.find((x) => x.id === id);
      if (!q) return null;
      const drawing = drawingFor(s, id);
      return el("div", { class: "w-cast-person" }, el("div", { class: "w-pchip", "data-persona": id, title: q.description || q.name },
        el("div", { class: "w-pchip-face", html: portraitHTML(q, idx(id)) }),
        el("span", {}, q.name),
        el("button", { type: "button", class: "w-x", "aria-label": `Remove ${q.name} from this scene`, onclick: () => removePersona(id) }, "×")),
        el("div", { class: "w-drawing-actions" },
          el("button", { type: "button", class: "w-btn w-small", "aria-label": `${drawing ? "Replace" : "Upload"} drawing for ${q.name}`, onclick: () => uploadDrawing(s.id, id) }, drawing ? "Replace drawing" : "Upload drawing"),
          drawing && !drawing.inherited ? el("button", { type: "button", class: "w-btn w-small", "aria-label": `Remove drawing for ${q.name}`, onclick: () => removeDrawing(s.id, id) }, "Remove drawing") : null),
        drawing?.inherited ? el("p", { class: "w-hint" }, `Drawing from ${p.scenes.find(source => source.id === drawing.sceneId)?.title || "another scene"}. Replace it here to use a different drawing.`) : null);
    });
    const absent = net.personaIds.filter((id) => !s.cast.includes(id));
    const available = absent.map((id) => {
      const q = p.personas.find((x) => x.id === id);
      if (!q) return null;
      const add = (position) => {
        inScene((sc, project) => addToCast(project, sc, { id, position }), "Add character to scene");
        editorBody.querySelector(".w-cast-choice")?.focus();
        if (!editorBody.contains(document.activeElement)) tabButtons.get("cast").focus();
      };
      const button = el("button", { type: "button", class: "w-cast-choice", onclick: () => add() },
        el("span", { class: "w-pchip-face", html: portraitHTML(q, idx(id)) }), `Add ${q.name}`);
      draggable(button, q.name, add, (x, y) => {
        const target = document.elementFromPoint(x, y)?.closest(".w-playground");
        if (!target || !stage.contains(target)) return null;
        const r = target.getBoundingClientRect();
        return stageCoordinates(r, x, y);
      });
      return button;
    });
    const nm = (id) => p.personas.find((x) => x.id === id)?.name || "?";
    const rels = net.relations.filter((r) => s.cast.includes(r.from) && s.cast.includes(r.to)).map((r) => `${nm(r.from)}${isMutual(r.label) ? "–" : "→"}${nm(r.to)} ${r.label}`);
    const name = el("input", { type: "text", maxlength: 80, placeholder: "Character name", required: true,
      "aria-label": "Character name", oninput: () => name.setCustomValidity("") });
    const create = el("form", { class: "w-cast-add", onsubmit: (e) => {
      e.preventDefault();
      const value = name.value.trim();
      if (!value || s.cast.some((id) => nm(id).toLowerCase() === value.toLowerCase())) {
        name.setCustomValidity(value ? "Already in this scene." : "Enter a name.");
        name.reportValidity();
        return;
      }
      name.blur();
      inScene((sc, project) => addToCast(project, sc, { name: value }), "Add character to scene");
      editorBody.querySelector(".w-cast-add input")?.focus({ preventScroll: true });
    } }, name, el("button", { type: "submit", class: "w-btn w-primary w-small" }, "Add"));
    return [chips.length ? el("div", { class: "w-pchips" }, ...chips.filter(Boolean)) : null,
      rels.length ? el("p", { class: "w-hint" }, rels.join(" · ")) : null,
      available.length ? el("div", { class: "w-cast-choices" }, ...available) : null,
      create,
      el("button", { type: "button", class: "w-scene-link", onclick: () => act.showNet(s.start) }, `Open relationship graph · ${netName(p, net)}`)];
  }
  function stageCoordinates(rect, x, y) {
    const point = boardPercent(x, y, rect);
    return {
      x: Math.round(Math.min(95, Math.max(5, point.x))),
      y: Math.round(Math.min(90, Math.max(10, point.y))),
    };
  }
  function stageBody(s) {
    const p = api.project;
    const box = el("div", { class: "w-stage w-playground", role: "group", "aria-label": "Stage. Drag characters to place them." });
    const setting = references(s).setting;
    if (setting?.data) { box.classList.add("w-stage-setting"); box.style.backgroundImage = `url("${setting.data}")`; }
    const [a, b] = s.cast;
    const ahead = nearer(s, a, b);
    const spoken = dialogueRows(p, s).find((row) => row.text && s.cast.includes(row.speakerId || a));
    s.cast.forEach((id) => {
      const q = p.personas.find((x) => x.id === id);
      if (!q) return;
      const pl = stagePlace(s, id);
      const face = s.expressions?.[id];
      const where = ahead ? (ahead === id ? ", in front" : ", further back") : "";
      const tok = el("div", { class: "w-token faced" + (ahead === id ? " ahead" : ""), "data-token": id, "data-persona": id, role: "button", tabindex: "0", "aria-haspopup": "dialog", "aria-label": `${q.name} on stage${where}${face ? `, ${FACE_NAMES[face].toLowerCase()}` : ""}. Enter for expression and dialogue. Use arrow keys to move.`, style: { left: pl.x + "%", top: pl.y + "%", "--cast-color": q.color } },
        el("span", { class: "w-token-name" }, q.name),
        spoken && (spoken.speakerId || a) === id ? el("span", { class: "w-stage-bubble",
          "data-side": pl.x > 58 ? "left" : "right", "aria-hidden": "true" }, spoken.text) : null);
      const drawing = drawingFor(s, id);
      if (drawing?.data) tok.prepend(el("img", { class: "w-drawing-face", src: drawing.data, alt: "", draggable: "false" }));
      else tok.insertAdjacentHTML("afterbegin", faceHTML(q, id, face || "neutral"));
      tok.append(pinButton(`persona:${id}`, null, q.name));
      const baseSize = Math.max(ahead === id ? 49 : 43, Math.min(ahead === id ? 98 : 86, stageRectangle(s, spaceFor()).width * (ahead === id ? .09 : .08)));
      tok.style.setProperty("--token-size", `${baseSize * (pl.scale || 1)}px`);
      tok.dataset.baseSize = baseSize;
      tok.append(sizeHandle(`persona:${id}`, `Resize ${q.name}`));
      const place = (pos, sceneId = s.id, space = spaceFor(sceneId)) => editScene(sceneId, (sc) => {
        if (!sc.cast.includes(id)) return;
        preserveSpace(sc, space);
        const v = sc.placements.find((x) => x.id === id);
        if (v) { v.x = pos.x; v.y = pos.y; } else sc.placements.push({ id, x: pos.x, y: pos.y, scale: 1 });
      }, "Place persona");
      tok.addEventListener("keydown", (e) => {
        if (e.target !== tok || viewGestureActive()) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFaces(tok, id); return; }
        const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
        if (!d) return;
        e.preventDefault();
        place({ x: Math.min(95, Math.max(5, pl.x + d[0])), y: Math.min(90, Math.max(10, pl.y + d[1])) });
        requestAnimationFrame(() => stage.querySelector(`[data-token="${CSS.escape(id)}"]`)?.focus());
      });
      tok.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || st.linkFrom || viewGestureActive()) return;
        e.preventDefault();
        e.stopPropagation();
        stageDragging = true;
        let pos = { x: pl.x, y: pl.y };
        const offset = stageGrabOffset(box.getBoundingClientRect(), pos, e);
        const space = { ...spaceFor(s.id) };
        cancelStageDrag = captureCanvasDrag(e, { target: tok,
          isCurrent: () => !destroyed && sid() === s.id && tok.isConnected,
          onMove: ev => {
            tok.classList.add("is-moving");
            panAtEdge(ev);
            pos = stageDragPosition(box.getBoundingClientRect(), offset, ev);
            tok.style.left = pos.x + "%";
            tok.style.top = pos.y + "%";
            drawLinks();
          },
          onFinish: ({ moved, cancelled }) => {
            stageDragging = false; cancelStageDrag = null;
            tok.classList.remove("is-moving");
            if (cancelled) {
              tok.style.left = pl.x + "%"; tok.style.top = pl.y + "%";
              drawLinks(); return;
            }
            // A tap opens the face picker and records nothing.
            if (!moved) openFaces(tok, id);
            else if (pos.x !== pl.x || pos.y !== pl.y) place(pos, s.id, space);
          },
        });
      });
      box.appendChild(tok);
    });
    if (!s.cast.length) box.appendChild(el("button", { type: "button", class: "w-btn w-stage-start",
      onclick: (e) => setEditor("cast", e.currentTarget) }, "Choose characters"));
    // onion skin: where the people this scene shares with the one before stood there
    const prev = previousStage(api.project, s.id);
    if (!prev?.shared.length) return [box];
    const nm = (id) => api.project.personas.find((q) => q.id === id)?.name || "?";
    if (st.showPrevious) {
      for (const v of prev.places) {
        const ghost = el("div", { class: "w-token ghost", "aria-hidden": "true", style: { left: v.x + "%", top: v.y + "%" } }, nm(v.id).slice(0, 2));
        box.insertBefore(ghost, box.querySelector(".w-token"));
      }
    }
    const moves = prev.places.filter((v) => { const now = stagePlace(s, v.id); return now.x !== v.x || now.y !== v.y; }).length;
    const show = el("button", { type: "button", class: "w-btn w-small w-stage-prev-toggle", "aria-pressed": String(!!st.showPrevious), onclick: () => { st.showPrevious = !st.showPrevious; render(); } }, "Previous positions");
    const carry = el("button", { type: "button", class: "w-btn w-small", disabled: !moves, title: moves ? "" : "They already stand where they did", onclick: () => {
      let n = 0;
      inScene((sc, p) => { n = carryOverPositions(p, sc.id); }, "Carry over positions");
      api.notify(n ? `${n === 1 ? "1 person stands" : `${n} people stand`} where they did in “${prev.scene.title}”. Undo puts them back.` : "They already stand where they did.");
    } }, "Carry over positions");
    show.title = `Show positions from “${prev.scene.title}”`;
    return [box, el("div", { class: "w-stage-caption" }, show, st.showPrevious ? carry : null)];
  }
  function faceHTML(persona, id, emotion) {
    const pid = "fc" + id.replace(/\W/g, "").slice(-10) + emotion;
    const idx = Math.max(0, api.project.personas.indexOf(persona));
    return `<svg viewBox="62 34 150 160" class="w-mood" aria-hidden="true"><defs>${toneDefs(pid)}</defs>${bust(lookOf(persona, idx), palette(pid), { emotion, headOnly: true })}</svg>`;
  }
  /** The face picker for one persona on the stage: words decide (Auto), or one of eight faces. */
  function openFaces(tok, id) {
    const s = scene();
    const q = api.project.personas.find((x) => x.id === id);
    if (!s || !q) return;
    const now = s.expressions?.[id] || "";
    const choose = (v) => {
      closePopover();
      inScene((sc) => {
        if (v) (sc.expressions ??= {})[id] = v;
        else if (sc.expressions) { delete sc.expressions[id]; if (!Object.keys(sc.expressions).length) delete sc.expressions; }
      }, v ? `Set ${q.name}'s face: ${FACE_NAMES[v].toLowerCase()}` : `${q.name}'s face from the text`);
      requestAnimationFrame(() => stage.querySelector(`[data-token="${CSS.escape(id)}"]`)?.focus());
    };
    const btn = (v, label, art) => {
      const b = el("button", { type: "button", class: "w-face-btn", "aria-pressed": String(now === v), onclick: () => choose(v) }, label);
      if (art) b.insertAdjacentHTML("afterbegin", art);
      return b;
    };
    const r = tok.getBoundingClientRect();
    const pop = popover(r.left + r.width / 2, r.bottom, el("div", { class: "w-face-menu", role: "group", "aria-label": `${q.name}'s face in this scene` },
      el("p", { class: "w-h4" }, `${q.name}'s face in this scene`),
      btn("", "Auto (from the text)"),
      el("div", { class: "w-face-grid" }, ...EXPRESSIONS.map((v) => btn(v, FACE_NAMES[v], faceHTML(q, id, v)))),
      el("p", { class: "w-hint" }, "Sync → brings this expression into the writing."),
      el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); w.addDialogueLine(id, tok); } }, `Add a line for ${q.name}`),
      el("button", { type: "button", class: "w-scene-link", onclick: () => { closePopover(); removePersona(id); tabButtons.get("cast").focus(); } }, "Remove from scene")));
    (pop.querySelector('[aria-pressed="true"]') || pop.querySelector("button"))?.focus();
  }
  function textBody(key, s, hint, rows = 3) {
    const ta = el("textarea", { class: "w-card-text", rows, maxlength: 4000, "data-field": key, placeholder: hint, "aria-label": TITLES[key] });
    ta.value = s[key] || "";
    ta.addEventListener("blur", () => {
      const v = ta.value;
      if (v === (api.project.scenes.find((sc) => sc.id === s.id)?.[key] || "")) return;
      editScene(s.id, (sc, p) => {
        sc[key] = v.slice(0, 4000);
        if (editorBody.contains(ta)) editor.dataset.sig = editorSignature(sc, activeNet(p, sc.start));
      }, `Edit ${TITLES[key].toLowerCase()}`);
      // Sync compares What happens with scene.sync.action, including after reload.
    });
    const out = [ta];
    if (key === "notes") out.push(...shotHelp(ta));
    if (key === "action") out.push(el("button", { type: "button", class: "w-btn w-small w-card-btn", onclick: () => { ta.blur(); writeIntoDraft(); } }, "Write into draft ↘"));
    return out;
  }
  function settingBody(s) {
    const setting = references(s).setting;
    return el("section", { class: "w-setting-image", "aria-label": "Scene setting image" },
      el("h4", {}, "Setting"),
      setting?.data ? el("img", { src: setting.data, alt: "Setting reference", draggable: "false" }) : null,
      el("div", { class: "w-drawing-actions" },
        el("button", { type: "button", class: "w-btn w-small", onclick: () => uploadSetting(s.id) }, setting ? "Replace setting image" : "Upload setting image"),
        setting ? el("button", { type: "button", class: "w-btn w-small", onclick: () => removeSetting(s.id) }, "Remove setting image") : null),
      el("p", { class: "w-hint" }, "The setting image guides this scene’s background. Add details in Visual notes."));
  }
  /** Under the Visual note: what the renderer understood (live), and one-tap shots. */
  function shotHelp(ta) {
    const p = api.project;
    const name = (id) => p.personas.find((x) => x.id === id)?.name || "?";
    const seen = el("div", { class: "w-shots", "aria-live": "polite", "aria-label": "How the panels read this note" });
    const show = () => {
      const parts = explainShots(ta.value, p), intent = visualIntent(ta.value);
      seen.replaceChildren(...parts.filter(x => x.understood).map(x =>
        el("span", { class: "w-shot" }, `${x.text} → ${[x.kind ? SHOT_LABELS[x.kind] : "Shadow", x.kind && x.shadow ? "in shadow" : "", ...x.who.map(name)].filter(Boolean).join(" · ")}`)),
        ...(intent ? [el("span", { class: "w-shot", title: "Panel borders update now; rebuild to apply the style inside the artwork." }, `Style → ${intent.label}`)] : []),
        ...(ta.value.trim() ? [el("span", { class: "w-hint" }, "All visual notes guide the generated manga.")] : []));
    };
    let timer = null;
    ta.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(show, 250); });
    show();
    const chips = el("div", { class: "w-chips w-shot-chips", role: "group", "aria-label": "Add a shot to the Visual note" },
      ...SHOT_CHIPS.map(([label, phrase]) => el("button", { type: "button", class: "w-chip", title: `Add “${phrase}”`, onclick: () => {
        const now = ta.value.trim();
        const next = (now ? `${now.replace(/[\s,;.]+$/, "")}, then ${phrase}` : phrase[0].toUpperCase() + phrase.slice(1)).slice(0, 4000);
        ta.value = next;
        show();
        inScene((sc) => (sc.notes = next), `Add ${label.toLowerCase()} to visual note`);
      } }, label)));
    return [seen, chips];
  }
  // ---------------------------------------------------------------- dialogue rows
  // scene.dialogue stays "Name: line" text; the card shows it as rows with a
  // speaker picker, and flags a name that matches no persona.
  const dialogueToggle = () => el("button", { type: "button", class: "w-scene-link w-dlg-toggle", "aria-pressed": String(!!st.dialogueAsText), onclick: () => {
    st.dialogueAsText = !st.dialogueAsText;
    render();
    editorBody.querySelector(".w-dlg-toggle")?.focus();
  } }, st.dialogueAsText ? "Edit as rows" : "Edit as text");
  /** Open an empty row (saved once it has words) and focus it. */
  w.addDialogueLine = (speakerId, trigger = editorReturn) => {
    const s = scene();
    if (!s) return;
    st.dialogueAsText = false;
    st.newDialogue = { sceneId: s.id, speakerId: speakerId || "" };
    setEditor("dialogue", trigger);
    requestAnimationFrame(() => editorBody.querySelector(".w-dlg-row.new .w-dlg-text")?.focus());
  };
  function dialogueBody(s) {
    const p = api.project;
    const name = (id) => p.personas.find((x) => x.id === id)?.name || "?";
    const rows = dialogueRows(p, s);
    const list = el("div", { class: "w-dlg", role: "list", "aria-label": "Dialogue lines" });
    rows.forEach((r, i) => {
      const ids = [...new Set([...s.cast, r.speakerId].filter(Boolean))];
      const pick = el("select", { class: "w-dlg-who", "aria-label": `Speaker of line ${i + 1}` },
        el("option", { value: "", selected: !r.speakerId && !r.unknown }, "Auto (first on stage)"),
        r.unknown ? el("option", { value: "?", selected: true, disabled: true }, `“${r.name}” (unknown)`) : null,
        ...ids.map((id) => el("option", { value: id, selected: id === r.speakerId }, name(id) + (s.cast.includes(id) ? "" : " (not in scene)"))));
      const text = el("input", { class: "w-dlg-text", value: r.text, maxlength: 1000, "aria-label": `Line ${i + 1}`, placeholder: "What is said" });
      pick.addEventListener("change", () => inScene((sc, pp) => setDialogueRow(pp, sc.id, i, { speakerId: pick.value, text: text.value }), "Change speaker"));
      text.addEventListener("blur", () => {
        const current = api.project.scenes.find((item) => item.id === s.id);
        const existing = current && dialogueRows(api.project, current)[i];
        if (!existing) return;
        const next = text.value.trim() || existing.text;
        text.value = next;
        if (next === existing.text) return;
        editScene(s.id, (sc, pp) => {
          setDialogueRow(pp, sc.id, i, { text: next });
          const updated = dialogueRows(pp, sc);
          if (editorKey === "dialogue" && updated.length === rows.length && updated[i].text === next) {
            editor.dataset.sig = editorSignature(sc, activeNet(pp, sc.start));
          }
        }, "Edit dialogue line");
      });
      text.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); text.blur(); } });
      const del = el("button", { type: "button", class: "w-btn w-small w-card-delete", "aria-label": `Delete line ${i + 1}`, onclick: () => {
        if (inScene((sc, pp) => setDialogueRow(pp, sc.id, i, { text: "" }), "Delete dialogue line")) {
          tabButtons.get("dialogue").focus();
          api.notifyUndo("Dialogue line deleted.");
        }
      } }, "Delete");
      list.append(el("div", { class: "w-dlg-row" + (r.unknown ? " warn" : ""), role: "listitem" }, pick, text, del,
        r.unknown ? el("p", { class: "w-dlg-flag", role: "note" }, `Unknown speaker “${r.name}”: the manga gives this line to the first person on stage. Pick who says it.`) : null));
    });
    const fresh = st.newDialogue?.sceneId === s.id ? st.newDialogue : null;
    if (fresh) {
      const pick = el("select", { class: "w-dlg-who", "aria-label": "Speaker of the new line" },
        el("option", { value: "", selected: !fresh.speakerId }, "Auto (first on stage)"),
        ...s.cast.map((id) => el("option", { value: id, selected: id === fresh.speakerId }, name(id))));
      const text = el("input", { class: "w-dlg-text", maxlength: 1000, "aria-label": "New line", placeholder: `What ${fresh.speakerId ? name(fresh.speakerId) : "someone"} says` });
      pick.addEventListener("change", () => { fresh.speakerId = pick.value; });
      let saved = false;
      const save = () => {
        if (saved) return;
        saved = true;
        if (st.newDialogue === fresh) st.newDialogue = null;
        if (text.value.trim()) editScene(s.id, (sc, pp) => {
          setDialogueRow(pp, sc.id, dialogueRows(pp, sc).length, { speakerId: pick.value, text: text.value });
        }, "Add dialogue line");
        else render();
      };
      text.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); text.blur(); } if (e.key === "Escape") { text.value = ""; text.blur(); } });
      text.addEventListener("blur", () => setTimeout(() => { if (!list.contains(document.activeElement)) save(); }, 0));
      pick.addEventListener("blur", () => setTimeout(() => { if (!list.contains(document.activeElement)) save(); }, 0));
      list.append(el("div", { class: "w-dlg-row new", role: "listitem" }, pick, text));
    }
    if (!rows.length && !fresh) list.append(el("p", { class: "w-hint" }, "No lines yet."));
    const add = el("button", { type: "button", class: "w-btn w-small", onclick: () => w.addDialogueLine(s.cast[0] || "") }, "+ Line");
    return [list, el("div", { class: "w-row w-dlg-foot" }, add, dialogueToggle())];
  }
  // A pin adds a target to material that already belongs to the scene.
  let beatsMemo = null;
  const sceneBeats = (s) => (beatsMemo ??= chapterBeats(api.project)).filter((b) => b.sceneId === s.id);
  function pinUse(s, item, isImage) {
    if (isImage) return imageUse(s, item);
    const link = item?.link;
    const kind = isImage ? "image" : kindOf(item);
    const use = isImage ? "persona" : CARD_USE[kind];
    const count = (fn) => sceneBeats(s).filter(fn).length;
    const panels = (n) => `${n} panel${n === 1 ? "" : "s"}`;
    if (isImage && s.backgroundImage === item.id) {
      const n = sceneBeats(s).length;
      return n ? `Background photo: sent to OpenAI with this scene’s ${panels(n)} when drawn with AI` : "Background photo: this scene has no panels yet";
    }
    if (use === "private") return "Board only; not sent to Build manga.";
    if (use === "sfx") {
      if (!String(item.text || "").trim()) return "Write the sound to letter it in action panels";
      const n = count((b) => b.kind === "action");
      return n ? `Used in ${panels(n)}, lettered as the sound effect` : "No action panel in this scene yet";
    }
    if (use === "setting") {
      if (!String(item.text || "").trim()) return "Write the detail to use it in panels";
      const n = sceneBeats(s).length;
      return n ? `Included as context for ${panels(n)} when drawing with AI` : "This scene has no panels yet";
    }
    if (!link) return "Included as scene context when drawing with AI";
    if (link.kind !== "persona") return "Pinned to a card · included as scene context";
    const who = api.project.personas.find((q) => q.id === link.id)?.name || "?";
    if (!isImage && !String(item.text || "").trim()) return `Pinned to ${who}; write something to use it in panels`;
    const n = sceneBeats(s).filter((b) => (isImage ? b.cast[0] === link.id : b.cast.includes(link.id))).length;
    const what = isImage ? `as ${who}'s reference picture` : `with ${who}'s description`;
    return n ? `Used in ${n} panel${n === 1 ? "" : "s"}, ${what} when drawn with AI` : `Pinned to ${who}, who is in no panel of this scene yet`;
  }
  // Keep card controls mounted when a field saves on blur. Replacing the card
  // between pointerdown and click drops the click on Edit, Delete, or More.
  function bindCardField(field, sceneId, key, property, label, parse) {
    field.dataset.cardField = property;
    field.addEventListener("blur", () => {
      const originalScene = api.project.scenes.find((sc) => sc.id === sceneId);
      const item = originalScene && itemOf(originalScene, key);
      if (!item) return;
      const next = parse(field.value);
      if (property === "url" && next && !okUrl(next)) {
        field.value = item.url || "";
        api.notify("Use a web address that starts with http:// or https://.");
        return;
      }
      field.value = next;
      if (next === (item[property] || "")) return;
      editScene(sceneId, (sc) => {
        const target = itemOf(sc, key);
        if (!target) return;
        if (property === "url" && !next) delete target.url;
        else target[property] = next;
      }, label);
    });
  }
  function noteBody(n, s) {
    const kind = kindOf(n), m = KINDS[kind];
    const ta = el("textarea", { class: "w-card-text", rows: kind === "sfx" || kind === "link" ? 2 : 3, maxlength: 2000, placeholder: m.placeholder, "aria-label": m.label });
    bindCardField(ta, s.id, "note:" + n.id, "text", `Edit ${m.label.toLowerCase()}`, (value) => value.slice(0, 2000));
    if (kind !== "link") return [ta];
    const url = el("input", { type: "url", class: "w-card-caption", maxlength: 2000, placeholder: "https://…", "aria-label": "Link address" });
    bindCardField(url, s.id, "note:" + n.id, "url", "Edit link", (value) => value.trim().slice(0, 2000));
    return [url, ta, el("a", { class: "w-scene-link w-card-open-link", target: "_blank", rel: "noopener noreferrer" }, "Open link ↗")];
  }
  function selectCard(key, focus = false) {
    if (selectedCard && selectedCard !== key) cards.get(selectedCard)?.classList.remove("selected");
    selectedCard = key;
    if (!key) return;
    const card = cards.get(key);
    card?.classList.add("selected");
    if (focus) card?.focus({ preventScroll: true });
  }
  function editCard(key) {
    selectCard(key);
    cards.get(key)?.querySelector("[data-card-field]")?.focus();
  }
  function cardMenu(btn, key, point) {
    const s = scene();
    const item = s && itemOf(s, key);
    if (!item) return;
    const r = btn.getBoundingClientRect();
    const image = key.startsWith("img:");
    const isBg = image && s.backgroundImage === item.id;
    const option = (label, run, danger = false) => el("button", { type: "button", class: danger ? "w-btn w-small w-card-delete" : "w-btn w-small",
      onclick: () => { closePopover(); run(); } }, label);
    const actions = image ? [
      option("Replace image", () => chooseImage({ sceneId: s.id, replaceKey: key })),
      isBg ? option("Use as ordinary reference", () => {
        editScene(s.id, (sc) => { const image = itemOf(sc, key); if (image) assignImageUse(sc, image, "reference"); }, "Use as board reference");
      }) : null,
    ] : [
      el("div", { class: "w-card-colours", role: "group", "aria-label": "Note colour" }, ...NOTE_COLORS.map((color) =>
        el("button", { type: "button", class: "w-color-choice", style: { background: NOTE_FILL[color] },
          "aria-pressed": String(item.color === color), onclick: () => {
            closePopover();
            editScene(s.id, (sc) => { const target = itemOf(sc, key); if (target) target.color = color; }, "Change note colour");
            cards.get(key)?.querySelector(".w-card-menu")?.focus({ preventScroll: true });
          } }, color[0].toUpperCase() + color.slice(1)))),
      option("Save a copy to library", () => {
        if (api.commit(() => saveToLibrary(api.project, item), null, "Save to library")) {
          api.notify("Saved to the library. Find it under Materials.");
        }
      }),
    ];
    const pop = popover(point?.x ?? r.left + r.width / 2, point?.y ?? r.bottom,
      el("div", { class: "w-ghost-menu w-context-actions" },
        option(image ? "Edit caption" : "Edit text", () => editCard(key)),
        ...actions,
        option(item.link ? "Unpin" : "Pin to…", () => cards.get(key)?.querySelector("[data-pin]")?.click()),
        option(image ? "Delete image" : "Delete " + KINDS[kindOf(item)].label.toLowerCase(), () => deleteCard(key), true)),
      { onClose: () => (btn.isConnected ? btn : cards.get(key))?.focus({ preventScroll: true }) });
    focusContextMenu(pop);
  }
  function imageBody(img, s) {
    const asset = api.project.assets?.[img.asset];
    const cap = el("input", { class: "w-card-caption", maxlength: 300, placeholder: "Add a caption", "aria-label": "Image caption" });
    bindCardField(cap, s.id, "img:" + img.id, "caption", "Edit caption", (value) => value.slice(0, 300));
    const choice = imageUseValue(s, img);
    const use = el("select", { "aria-label": `Use image for${img.caption ? `: ${img.caption}` : ""}` },
      el("option", { value: "auto", selected: choice === "auto" }, "Auto (from name)"),
      el("option", { value: "setting", selected: choice === "setting" }, "Setting"),
      ...s.cast.map(id => el("option", { value: `persona:${id}`, selected: choice === `persona:${id}` }, api.project.personas.find(person => person.id === id)?.name || id)),
      choice.startsWith("persona:") && !s.cast.includes(choice.slice(8)) ? el("option", { value: choice, selected: true, disabled: true }, "Character not in this scene") : null,
      el("option", { value: "reference", selected: choice === "reference" }, "Board only"));
    use.addEventListener("change", () => {
      editScene(s.id, sc => { const image = sc.board?.images.find(item => item.id === img.id); if (image) assignImageUse(sc, image, use.value); }, "Choose image use");
      const live = api.project.scenes.find(sc => sc.id === s.id);
      const image = live?.board?.images.find(item => item.id === img.id);
      const status = use.closest(".w-card")?.querySelector(".w-pin-use");
      if (status && live && image) status.textContent = imageUse(live, image);
    });
    return [asset ? el("img", { src: asset.data, alt: "Reference image", draggable: "false" }) : el("p", { class: "w-hint" }, "Image missing"), cap,
      el("label", { class: "w-image-use" }, el("span", {}, "Use for"), use)];
  }
  function imageUse(s, image) {
    const assignment = references(s).assignments.find(ref => ref.imageId === image.id);
    if (!assignment) return "Choose how to use this image.";
    if (assignment.kind === "persona") {
      const name = api.project.personas.find(person => person.id === assignment.personaId)?.name || "this character";
      return `${assignment.source === "auto" ? "Auto: drawing" : "Drawing"} for ${name}.`;
    }
    if (assignment.kind === "setting" || references(s).setting?.imageId === image.id) return "Setting for this scene.";
    if (assignment.kind === "ambiguous") return `${assignment.reason} Use the selector above.`;
    return assignment.reason;
  }

  function deleteCard(key) {
    const s = scene();
    const item = s && itemOf(s, key);
    if (!item) return;
    const isNote = key.startsWith("note:");
    const label = isNote ? KINDS[kindOf(item)].label : "Image";
    const ok = editScene(s.id, (sc) => {
      if (isNote) sc.board.notes = sc.board.notes.filter((q) => q.id !== item.id);
      else {
        sc.board.images = sc.board.images.filter((q) => q.id !== item.id);
        if (sc.backgroundImage === item.id) delete sc.backgroundImage;
      }
      for (const other of [...sc.board.notes, ...sc.board.images]) {
        if (isNote ? other.link?.kind === "note" && other.link.id === item.id
          : other.link?.kind === "card" && other.link.id === key) other.link = null;
      }
    }, `Delete ${label.toLowerCase()}`);
    if (ok) {
      scroll.focus({ preventScroll: true });
      api.notifyUndo(`${label} deleted.`);
    }
  }

  // ---------------------------------------------------------------- render
  function specs(s) {
    const b = s.board || { notes: [], images: [], pos: {} };
    const out = [
      ...b.images.map((i) => ({ key: "img:" + i.id, pos: [i.x, i.y], item: i })),
      ...b.notes.map((n) => ({ key: "note:" + n.id, pos: [n.x, n.y], item: n })),
    ];
    return out;
  }
  function signature(spec, s, net) {
    const p = api.project;
    const k = spec.key;
    if (k === "cast") return JSON.stringify([s.cast, net.id, net.personaIds, net.relations.map((r) => [r.from, r.to, r.label]), s.cast.map((id) => { const q = p.personas.find((x) => x.id === id); return q && [q.name, q.hair, q.color, q.description]; }), referenceSignature(s)]);
    if (k === "stage") {
      const prev = previousStage(p, s.id);
      return JSON.stringify([s.id, s.cast, s.placements, p.personas.filter((q) => s.cast.includes(q.id)),
        s.expressions, s.dialogue, st.showPrevious, prev?.scene.title, prev?.places, referenceSignature(s)]);
    }
    if (k === "dialogue") return JSON.stringify([s.dialogue || "", !!st.dialogueAsText, st.newDialogue?.sceneId === s.id, s.cast, p.personas.map((q) => [q.id, q.name])]);
    if (k === "action") return JSON.stringify([s.action, s.notes, p.personas.map((q) => q.name), referenceSignature(s)]);
    const item = spec.item;
    if (k.startsWith("note:")) return JSON.stringify([item.kind, item.color, item.link, item.fromLibrary]);
    return JSON.stringify([item.asset, !!p.assets?.[item.asset], item.link, item.referenceOnly, imageUseValue(s, item), s.cast, p.personas.map(person => [person.id, person.name])]);
  }
  function buildCard(spec, s) {
    const k = spec.key;
    const item = spec.item;
    const kind = k.startsWith("note:") ? "note" : "image";
    const label = kind === "note" ? KINDS[kindOf(item)].label : "Image";
    const head = el("div", { class: "w-card-head", "data-handle": k, title: "Drag to move" },
      el("span", { class: "w-card-title" }, label), pinButton(k, item.link));
    const body = kind === "note" ? noteBody(item, s) : imageBody(item, s);
    const actions = el("div", { class: "w-card-actions", role: "group", "aria-label": `${label} actions` },
      el("button", { type: "button", "aria-label": kind === "image" ? "Edit image caption" : `Edit ${label.toLowerCase()}`,
        onclick: () => editCard(k) }, "Edit"),
      el("button", { type: "button", class: "w-card-menu", "aria-label": `${label} options`, onclick: (e) => cardMenu(e.currentTarget, k) }, "More"),
      el("button", { type: "button", class: "w-card-delete", "aria-label": `Delete ${label.toLowerCase()}`, onclick: () => deleteCard(k) }, "Delete"));
    const card = el("div", { class: `w-card k-${kind}${kind === "note" ? " nk-" + kindOf(item) : ""}`,
      "data-ckey": k, tabindex: "0", role: "group", "aria-label": label }, head,
      el("div", { class: "w-card-body" }, ...body, el("p", { class: "w-hint w-pin-use", hidden: true })), actions, sizeHandle(k, `Resize ${label.toLowerCase()}`));
    if (kind === "note") { card.style.background = NOTE_FILL[spec.item.color] || NOTE_FILL.yellow; card.style.transform = `rotate(${tilt(spec.item.id)}deg)`; }
    if (kind === "image") card.style.transform = `rotate(${tilt(spec.item.id) * 1.5}deg)`;
    return card;
  }
  function refreshCardFields(card, spec, s) {
    const item = spec.item;
    const image = spec.key.startsWith("img:");
    for (const field of card.querySelectorAll("[data-card-field]")) {
      const value = item[field.dataset.cardField] || "";
      if (document.activeElement !== field && field.value !== value) field.value = value;
    }
    const link = card.querySelector(".w-card-open-link");
    if (link) {
      link.hidden = !okUrl(item.url || "");
      if (link.hidden) link.removeAttribute("href");
      else link.href = item.url;
    }
    const picture = card.querySelector("img");
    if (picture) picture.alt = item.caption || "Reference image";
    const status = card.querySelector(".w-pin-use");
    status.hidden = image ? false : !item.link && kindOf(item) === "note";
    if (!status.hidden) status.textContent = pinUse(s, item, image);
  }
  const editorSignature = (s, net) => JSON.stringify([s.id, editorKey, signature({ key: editorKey }, s, net)]);
  const PANEL_TITLES = { cast: "Who is in this scene", background: "Where it happens", dialogue: "What they say", action: "What happens", materials: "Library" };
  function renderEditor(s, net) {
    const visible = panelVisible();
    editor.hidden = !visible;
    editor.classList.toggle("overlay", overlayMode());
    root.classList.toggle("w-panel-open", visible);
    panelBtn.setAttribute("aria-expanded", String(visible));
    panelBtn.setAttribute("aria-pressed", String(visible));
    for (const [key, button] of tabButtons) {
      button.setAttribute("aria-selected", String(key === editorKey));
      button.tabIndex = key === editorKey ? 0 : -1;
    }
    if (!visible) return;
    editorTitle.textContent = PANEL_TITLES[editorKey];
    editorTitle.hidden = editorKey === "action" || editorKey === "materials";
    const materials = editorKey === "materials";
    drawer.hidden = !materials;
    editorBody.hidden = materials;
    if (materials) { editor.dataset.sig = ""; return; }
    const sig = editorSignature(s, net);
    if (editor.dataset.sig === sig || editorBody.contains(document.activeElement) &&
      document.activeElement.matches("input, textarea, select") && editor.dataset.key === editorKey) return;
    editor.dataset.sig = sig;
    editor.dataset.key = editorKey;
    let content;
    if (editorKey === "cast") content = castBody(s, net);
    else if (editorKey === "dialogue") {
      content = st.dialogueAsText
        ? [...textBody("dialogue", s, "One line per speech bubble", 4), dialogueToggle()]
        : dialogueBody(s);
    } else {
      const pacing = scenePacingSummary(api.project, s.id);
      content = [settingBody(s), el("h4", {}, "What happens"), ...textBody("action", s, "Describe the action in this scene", 5),
        el("h4", {}, "Visual notes"), ...textBody("notes", s, "Close-up of hands. Mood: quiet.", 3),
        el("p", { class: "w-hint w-scene-time" }, `Story time ${s.start}–${round1(sceneEnd(s))} · ${pacing.panels} panel${pacing.panels === 1 ? "" : "s"}${pacing.extra ? ` (${pacing.extra} added for text)` : ""} · reads ${netName(api.project, net)}`)];
    }
    editorBody.replaceChildren(...content.filter(Boolean));
  }
  function render() {
    // A focused toolbar control must not scroll the clipped workspace ancestor.
    const parentPane = root.closest(".w-left");
    if (parentPane?.scrollTop) parentPane.scrollTop = 0;
    beatsMemo = null;
    const p = api.project;
    const s = scene();
    empty.hidden = !!s;
    scroll.hidden = !s;
    area.hidden = !s;
    title.hidden = menuBtn.hidden = sceneNav.hidden = timeChip.hidden = panelBtn.hidden = !s;
    if (!s) { cards.forEach((c) => c.remove()); cards.clear(); return; }
    const net = activeNet(p, s.start);
    if (document.activeElement !== title) title.value = s.title;
    const order = scenesByTime(p);
    const at = order.findIndex((x) => x.id === s.id);
    sceneCount.textContent = `Scene ${at + 1} / ${order.length}`;
    prevScene.disabled = at <= 0;
    nextScene.disabled = at >= order.length - 1;
    timeChip.replaceChildren(el("span", { class: "w-stager-chip-t" }, `t ${s.start}–${round1(sceneEnd(s))}`), el("span", {}, `◆ ${netName(p, net)}`));
    sketchBtn.setAttribute("aria-pressed", String(!!st.sketching));
    if (st.linkFrom && (pinSceneId !== s.id || !(st.linkFrom.startsWith("persona:") ? s.cast.includes(st.linkFrom.slice(8)) : itemOf(s, st.linkFrom)))) st.linkFrom = null;
    banner.hidden = !st.linkFrom || !pinPickerVisible;
    if (st.linkFrom) banner.replaceChildren(...linkBanner(s));
    const sceneKey = s.id;
    const newScene = board.dataset.scene !== sceneKey;
    if (newScene) {
      viewBounds = null;
      cards.forEach((c) => c.remove());
      cards.clear();
      selectedCard = null;
      setCanvasTool("move");
      recentSketch = null;
      highlightedStrokes = [];
      if (!s.cast.length && editorKey !== "materials") editorKey = "cast";
      else if (editorKey === "cast" && s.cast.length) editorKey = "action";
      if (overlayMode()) panelPref = false;
      st.showPrevious = false;
      stageOpen = true;
      board.dataset.scene = sceneKey;
      scroll.scrollTo(0, 0);
    }
    stage.hidden = !stageOpen;
    // Preserve the coordinate space of saved cards and sketches.
    const { width: W, height: H } = spaceFor();
    Object.assign(board.style, { width: W + "px", height: H + "px" });
    const stageRect = stageRectangle(s, { width: W, height: H });
    Object.assign(stage.style, { left: `${stageRect.x}px`, top: `${stageRect.y}px`, width: `${stageRect.width}px`, height: `${stageRect.height}px` });
    const cw = cardWidth(W);
    const stageSig = stageOpen && signature({ key: "stage" }, s, net);
    if (stageOpen && stage.dataset.sig !== stageSig) {
      const trigger = document.activeElement;
      const tokenId = trigger?.dataset.token;
      stage.replaceChildren(...stageBody(s).filter(Boolean), stageMoveHandle(), sizeHandle("stage", "Resize stage"));
      stage.dataset.sig = stageSig;
      if (tokenId) stage.querySelector(`[data-token="${CSS.escape(tokenId)}"]`)?.focus({ preventScroll: true });
      if (trigger?.classList.contains("w-stage-prev-toggle")) stage.querySelector(".w-stage-prev-toggle")?.focus();
    }
    renderEditor(s, net);
    const want = specs(s);
    const keep = new Set(want.map((x) => x.key));
    if (selectedCard && !keep.has(selectedCard)) selectedCard = null;
    for (const [k, c] of cards) if (!keep.has(k)) { c.remove(); cards.delete(k); }
    for (const spec of want) {
      let c = cards.get(spec.key);
      const sig = signature(spec, s, net);
      // rebuild a card only when what it shows changed, and never under the caret
      const typing = c && c.contains(document.activeElement) && document.activeElement.matches("textarea, input, select");
      if (!c || (c.dataset.sig !== sig && !typing)) {
        const fresh = buildCard(spec, s);
        fresh.dataset.sig = sig;
        if (c) c.replaceWith(fresh); else board.appendChild(fresh);
        c = fresh;
        cards.set(spec.key, c);
      }
      const width = spec.item.width || (spec.key.startsWith("img:") ? cw * 0.95 : cw);
      Object.assign(c.style, { left: spec.pos[0] / 100 * W + "px", top: spec.pos[1] / 100 * H + "px",
        width: width + "px", height: spec.item.height ? spec.item.height + "px" : "" });
      c.classList.toggle("w-sized-card", !!spec.item.height);
      c.classList.toggle("link-source", !!st.linkFrom && spec.key === st.linkFrom);
      c.classList.toggle("selected", spec.key === selectedCard);
      refreshCardFields(c, spec, s);
    }
    if (sketch.parentNode !== board) board.appendChild(sketch);
    const hasInk = s.strokes.length > 0;
    if (eraseMode && !hasInk) setCanvasTool("move");
    eraseBtn.hidden = !hasInk;
    eraseBtn.setAttribute("aria-pressed", String(eraseMode));
    labelBtn.hidden = !labelMode && !looseStrokeIndices(s).length;
    labelBtn.setAttribute("aria-pressed", String(labelMode));
    moveBtn.setAttribute("aria-pressed", String(!st.sketching && !labelMode && !eraseMode && !st.linkFrom));
    sketchHint.hidden = !labelMode && !eraseMode;
    const hint = eraseMode ? "Drag across strokes to erase." : "Drag around the ink.";
    if (sketchHint.textContent !== hint) sketchHint.textContent = hint;
    const occupied = want.length > 0 || hasInk || s.cast.length > 0;
    board.classList.toggle("has-content", occupied);
    scrapHint.hidden = occupied || st.sketching || labelMode;
    board.classList.toggle("sketching", !!st.sketching);
    board.classList.toggle("labeling", labelMode);
    board.classList.toggle("erasing", eraseMode);
    board.classList.toggle("linking", !!st.linkFrom);
    updatePinTargets(st.linkFrom);
    drawSketch(s);
    applyBoardZoom(!newScene);
    if (newScene) {
      scroll.scrollTo(Math.max(0, parseFloat(board.style.left) - 24), Math.max(0, parseFloat(board.style.top) - 24));
    }
    requestAnimationFrame(drawLinks);
    renderDrawer();
  }

  function cardWidth(W) { return Math.round(Math.max(160, Math.min(240, W * 0.3))); }

  // Resize in world pixels; commit once on release, so Undo restores the whole gesture.
  function sizeTarget(key) {
    return key === "stage" ? stage : key.startsWith("persona:")
      ? stage.querySelector(`[data-token="${CSS.escape(key.slice(8))}"]`) : cards.get(key);
  }
  function panAtEdge(event) {
    const r = scroll.getBoundingClientRect(), edge = 28;
    const dx = event.clientX < r.left + edge ? -24 : event.clientX > r.right - edge ? 24 : 0;
    const dy = event.clientY < r.top + edge ? -24 : event.clientY > r.bottom - edge ? 24 : 0;
    if (dx || dy) panCanvasBy(dx, dy);
  }
  function saveCanvasBox(key, rect, space, sceneId, move = false) {
    return editScene(sceneId, sc => {
      preserveSpace(sc, space);
      if (key === "stage") sc.board.stage = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      else if (key.startsWith("persona:")) {
        const placement = sc.placements.find(item => item.id === key.slice(8));
        if (placement) placement.scale = rect.scale;
      } else {
        const item = itemOf(sc, key);
        if (item) { item.width = rect.width; item.height = rect.height; }
      }
    }, move ? "Move stage" : key === "stage" ? "Resize stage" : key.startsWith("persona:") ? "Resize character" : "Resize card");
  }
  function sizeHandle(key, label, move = false) {
    const button = el("button", { type: "button", class: move ? "w-stage-move" : "w-canvas-resize",
      "aria-label": label, title: `${label} · drag or use arrow keys` }, move ? "Stage · drag to move" : "◢");
    const read = () => {
      const node = sizeTarget(key);
      if (!node) return null;
      return { node, x: node.offsetLeft, y: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight,
        ...(key === "stage" ? stageRectangle(scene(), spaceFor()) : {}),
        ...(key.startsWith("persona:") ? { scale: scene().placements.find(item => item.id === key.slice(8))?.scale || 1, baseSize: Number(node.dataset.baseSize) } : {}) };
    };
    const change = (original, dx, dy) => {
      if (move) return { ...original, x: Math.max(-1e6, Math.min(1e6, original.x + dx)), y: Math.max(-1e6, Math.min(1e6, original.y + dy)) };
      if (key.startsWith("persona:")) {
        const scale = Math.max(.3, Math.min(3, original.scale + (dx + dy) / 2 / original.baseSize));
        return { ...original, scale, width: original.baseSize * scale, height: original.baseSize * scale };
      }
      return resizeCanvasBox(original, dx, dy, 1, key === "stage" ? { minWidth: 200, minHeight: 200, maxWidth: 10000, maxHeight: 10000 }
        : { minHeight: key.startsWith("img:") ? 140 : 100 });
    };
    const preview = rect => {
      if (key.startsWith("persona:")) rect.node.style.setProperty("--token-size", `${rect.width}px`);
      else Object.assign(rect.node.style, { width: `${rect.width}px`, height: `${rect.height}px`, ...(move ? { left: `${rect.x}px`, top: `${rect.y}px` } : {}) });
      if (key !== "stage" && !key.startsWith("persona:")) rect.node.classList.add("w-sized-card");
      applyBoardZoom(true); drawLinks();
    };
    button.addEventListener("pointerdown", event => {
      if (event.button !== 0 || st.linkFrom || viewGestureActive()) return;
      event.preventDefault(); event.stopPropagation();
      const original = read(); if (!original) return;
      const pending = { key, original, next: original, sceneId: sid(), space: { ...spaceFor() },
        point: boardPoint(event.clientX, event.clientY, board.getBoundingClientRect(), boardZoom()), pointerId: event.pointerId, moved: false };
      resizeGesture = pending;
      pending.cancel = captureCanvasDrag(event, { target: button,
        isCurrent: () => !destroyed && pending.sceneId === sid() && button.isConnected,
        onMove: ev => {
          panAtEdge(ev);
          const point = boardPoint(ev.clientX, ev.clientY, board.getBoundingClientRect(), boardZoom());
          pending.next = change(original, point.x - pending.point.x, point.y - pending.point.y);
          preview(pending.next);
        },
        onFinish: ({ moved, cancelled }) => {
          resizeGesture = null;
          if (moved && !cancelled && saveCanvasBox(key, pending.next, pending.space, pending.sceneId, move)) return;
          if (key.startsWith("persona:")) original.node.style.setProperty("--token-size", `${original.width}px`);
          if (!destroyed) render();
        },
      });
    });
    button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
    button.addEventListener("keydown", event => {
      if (viewGestureActive()) return;
      const delta = { ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20] }[event.key];
      if (!delta) return;
      event.preventDefault(); event.stopPropagation();
      const original = read(); if (!original) return;
      saveCanvasBox(key, change(original, ...delta), spaceFor(), sid(), move);
      requestAnimationFrame(() => sizeTarget(key)?.querySelector(`[aria-label="${CSS.escape(label)}"]`)?.focus());
    });
    return button;
  }
  const stageMoveHandle = () => sizeHandle("stage", "Move stage", true);

  // ---------------------------------------------------------------- pins
  function centerOf(node) {
    const b = board.getBoundingClientRect();
    const handle = node.matches("[data-pin]") ? node : node.querySelector("[data-pin]");
    const r = (handle || node).getBoundingClientRect();
    return boardPoint(r.left + r.width / 2, r.top + (handle ? r.height / 2 : Math.min(14 * boardZoom(), r.height / 2)), b, boardZoom());
  }
  function drawLinks() {
    const s = scene();
    links.replaceChildren();
    if (!s?.board) return;
    links.setAttribute("width", board.clientWidth);
    links.setAttribute("height", board.clientHeight);
    for (const [key, n] of [...s.board.notes.map((x) => ["note:" + x.id, x]), ...s.board.images.map((x) => ["img:" + x.id, x])]) {
      if (!n.link) continue;
      const from = cards.get(key);
      const to = n.link.kind === "persona"
        ? (!stage.hidden && stage.querySelector(`[data-persona="${CSS.escape(n.link.id)}"]`))
        : cards.get((n.link.kind === "note" ? "note:" : "") + n.link.id);
      if (!from || !to) continue;
      const a = centerOf(from), b = centerOf(to);
      const sag = Math.min(80, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
      links.append(svg("path", { d: `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + sag} ${b.x} ${b.y}`, class: "w-string" }));
    }
    if (pinDrag?.moved) {
      // The thread starts at the same visible handle in either direction.
      const a = centerOf(pinDrag.card), b = pinDrag.at;
      links.append(svg("path", { d: `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + 20} ${b.x} ${b.y}`, class: "w-string pulling" }),
        svg("circle", { cx: a.x, cy: a.y, r: 5, class: "w-pinhead" }), svg("circle", { cx: b.x, cy: b.y, r: 6, class: "w-pinhead" }));
    }
  }

  // ---------------------------------------------------------------- pinning without a mode
  // Drag from a note or character handle to connect; let go elsewhere to cancel.
  // A tap on a handle (or Enter) starts tap-then-tap pinning,
  // with a list of targets for the keyboard; Escape or a tap elsewhere cancels.
  const itemOf = boardMaterial;
  const targetLink = (fromKey, node) => {
    const persona = node?.closest?.("[data-persona]");
    if (persona && !persona.classList.contains("ghost")) return { kind: "persona", id: persona.dataset.persona };
    const k = node?.closest?.("[data-ckey]")?.dataset.ckey || (stage.contains(node) ? "stage" : null);
    if (!k || k === fromKey) return null;
    return k.startsWith("note:") ? { kind: "note", id: k.slice(5) } : { kind: "card", id: k };
  };
  function pin(fromKey, link) {
    const connection = boardConnection(scene(), fromKey, link);
    if (!connection) return false;
    const changed = inScene(sc => connectBoardMaterial(sc, fromKey, link), "Connect scene material");
    if (changed) api.notifyUndo("Connection added.");
    return changed;
  }
  function updatePinTargets(from, hovered = null) {
    board.querySelectorAll(".w-token:not(.ghost), [data-ckey]").forEach(node => {
      const target = targetLink(from, node);
      const valid = !!from && !!boardConnection(scene(), from, target);
      node.classList.toggle("w-connect-target", valid);
      node.classList.toggle("w-connect-hover", valid && !!hovered && node.contains(hovered));
      node.classList.toggle("w-connect-source", !!from && (node.dataset.ckey === from || `persona:${node.dataset.token}` === from));
    });
  }
  function cancelPin() {
    if (!st.linkFrom) return;
    st.linkFrom = null;
    render();
    api.notify("Pin cancelled.");
  }
  let pinDrag = null, pinDragged = false, pinSceneId = null, pinPickerVisible = false;
  function pinButton(key, linked, name = "") {
    const isPersona = key.startsWith("persona:");
    const what = key.startsWith("img:") ? "image" : "note";
    const label = isPersona ? `Connect a note to ${name}` : linked ? `Unpin ${what}` : `Connect ${what}`;
    const b = el("button", { type: "button", class: "w-icon-btn w-pin w-connect-handle" + (isPersona ? " w-persona-connector" : "") + (linked ? " on" : ""), "data-pin": key,
      title: linked ? "Click to disconnect · drag to reconnect" : isPersona ? "Drag to a note, or click then select a note" : "Drag to a character, or click then select a target",
      "aria-label": label }, icon(ICONS.connect, 16));
    b.addEventListener("click", (event) => {
      event.stopPropagation();
      if (pinDragged && event.detail !== 0) { pinDragged = false; return; }
      if (st.linkFrom && st.linkFrom !== key) {
        const from = st.linkFrom, target = targetLink(from, b);
        if (boardConnection(scene(), from, target)) { st.linkFrom = null; if (!pin(from, target)) render(); }
        else cancelPin();
        return;
      }
      if (linked) {
        const changed = inScene((sc) => { const x = itemOf(sc, key); if (x) { if (key.startsWith("img:")) assignImageUse(sc, x, "auto"); else x.link = null; } }, `Unpin ${what}`);
        if (changed) api.notifyUndo("Connection removed.");
        return;
      }
      setCanvasTool("move");
      st.linkFrom = st.linkFrom === key ? null : key;
      pinSceneId = sid();
      pinPickerVisible = event.detail === 0;
      render();
      if (st.linkFrom && event.detail === 0) requestAnimationFrame(() => banner.querySelector("select")?.focus());
    });
    b.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" || st.linkFrom !== key) return;
      event.preventDefault(); event.stopPropagation(); pinPickerVisible = true; render();
      banner.querySelector("select")?.focus();
    });
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      pinDragged = false;
      if (st.linkFrom && st.linkFrom !== key) return; // the canvas completes a two-tap connection
      e.stopPropagation();
      b.setPointerCapture(e.pointerId);
      pinDrag = { key, card: b, sceneId: sid(), sx: e.clientX, sy: e.clientY, moved: false, at: null };
    });
    b.addEventListener("pointermove", (e) => {
      if (!pinDrag || pinDrag.cancelled) return;
      if (!pinDrag.moved && Math.hypot(e.clientX - pinDrag.sx, e.clientY - pinDrag.sy) < 6) return;
      pinDrag.moved = true;
      const r = board.getBoundingClientRect();
      pinDrag.at = boardPoint(e.clientX, e.clientY, r, boardZoom());
      board.classList.add("pin-pulling");
      updatePinTargets(pinDrag.key, document.elementFromPoint(e.clientX, e.clientY));
      drawLinks();
    });
    const end = (e) => {
      const d = pinDrag;
      pinDrag = null;
      board.classList.remove("pin-pulling");
      updatePinTargets(st.linkFrom);
      if (!d?.moved) return;
      pinDragged = true; // the click that follows is not a tap
      const link = !d.cancelled && e.type === "pointerup" && d.sceneId === sid() ? targetLink(d.key, document.elementFromPoint(e.clientX, e.clientY)) : null;
      st.linkFrom = null;
      if (!link || !pin(d.key, link)) render();
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    b.addEventListener("lostpointercapture", end);
    return b;
  }
  function linkBanner(s) {
    const p = api.project;
    const from = st.linkFrom;
    const fromPersona = from.startsWith("persona:");
    const options = [
      ...(!fromPersona ? s.cast.map((id) => [`persona:${id}`, `Character · ${p.personas.find((x) => x.id === id)?.name || "?"}`]) : []),
      ...(!fromPersona ? [["card:stage", "Scene"]] : []),
      ...(s.board?.notes || []).map((n, i) => [n, i]).filter(([n]) => "note:" + n.id !== from).map(([n, i]) => [`note:${n.id}`, `${KINDS[kindOf(n)].label} ${i + 1}: ${(n.text || n.url || "").slice(0, 24) || "(empty)"}`]),
      ...(s.board?.images || []).filter((n) => "img:" + n.id !== from).map((n, i) => [`card:img:${n.id}`, `Image ${i + 1}: ${n.caption.slice(0, 24) || "(no caption)"}`]),
    ];
    const sel = el("select", { "aria-label": "Pin to" }, ...options.map(([v, t]) => el("option", { value: v }, t)));
    const go = () => {
      if (!sel.value) return;
      const [kind, ...rest] = sel.value.split(":");
      st.linkFrom = null;
      if (!pin(from, { kind, id: rest.join(":") })) render();
    };
    sel.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") cancelPin(); });
    return [el("span", {}, fromPersona ? "Select a note or image to connect to this character." : "Select a character or card to connect. Esc cancels."),
      el("span", { class: "w-row" }, sel,
        el("button", { type: "button", class: "w-btn w-small w-primary", onclick: go, disabled: !options.length }, "Connect"),
        el("button", { type: "button", class: "w-btn w-small", onclick: cancelPin }, "Cancel"))];
  }

  // ---------------------------------------------------------------- the + Add drawer
  // Materials and saved cards can be placed with a mouse, touch or pen.
  editor.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlayMode() && !e.target.closest("input,textarea,select")) { e.stopPropagation(); setEditor(null); } });
  /** Board percent for a point on screen, so the card's corner lands a little up-left of it. */
  function spotAt(clientX, clientY) {
    const r = board.getBoundingClientRect();
    const point = boardPoint(clientX, clientY, r, boardZoom());
    const at = canvasPercent({ x: point.x - 24, y: point.y - 14 }, spaceFor());
    return { x: round1(at.x), y: round1(at.y) };
  }
  const boardDropPoint = (x, y) => board.contains(document.elementFromPoint(x, y)) ? spotAt(x, y) : null;
  const materialPreview = el("div", { class: "w-material-placement", "aria-hidden": "true", hidden: true });
  board.append(materialPreview);
  let highlightedCharacter = null;
  function clearMaterialPreview() {
    highlightedCharacter?.classList.remove("w-material-target");
    highlightedCharacter = null;
    materialPreview.hidden = true;
  }
  function materialDropPoint(kind, x, y, movingCard = null) {
    const element = movingCard
      ? document.elementsFromPoint(x, y).find((node) => !movingCard.contains(node))
      : document.elementFromPoint(x, y);
    if (!element || !board.contains(element)) return null;
    const spot = spotAt(x, y);
    const target = CHARACTER_MATERIALS.has(kind) ? element.closest("[data-token]") : null;
    const width = cardWidth(board.clientWidth) * (kind === "image" ? 0.95 : 1);
    if (target) {
      const r = target.getBoundingClientRect();
      const br = board.getBoundingClientRect();
      const adjoiningX = (r.right - br.left) / boardZoom() + 10;
      const left = (r.left - br.left) / boardZoom() - width - 10;
      spot.x = round1(adjoiningX / board.clientWidth * 100);
      spot.persona = target.dataset.token;
      spot.target = target;
    }
    return spot;
  }
  function showMaterialPlacement(kind, spot, moving = false) {
    clearMaterialPreview();
    if (!spot) return;
    highlightedCharacter = spot.target || null;
    highlightedCharacter?.classList.add("w-material-target");
    const name = spot.persona && api.project.personas.find((p) => p.id === spot.persona)?.name;
    const { label, color } = KINDS[kind] || KINDS.note;
    const width = cardWidth(board.clientWidth) * (kind === "image" ? 0.95 : 1);
    const left = board.clientWidth * spot.x / 100;
    materialPreview.textContent = name ? `${label} for ${name}` : label;
    materialPreview.classList.toggle("w-material-moving", moving);
    Object.assign(materialPreview.style, { width: moving ? "auto" : width + "px", left: left + "px",
      top: moving ? `max(0px, calc(${spot.y}% - 32px))` : spot.y + "%",
      backgroundColor: NOTE_FILL[color] || "#f1f4ee" });
    materialPreview.hidden = false;
  }
  function makeMaterialDraggable(button, kind, drop) {
    const { label } = KINDS[kind] || KINDS.note;
    draggable(button, label, drop, (x, y) => materialDropPoint(kind, x, y), (spot) => showMaterialPlacement(kind, spot),
      (dragging) => button.closest(".w-material-popover")?.classList.toggle("w-placing", dragging));
  }
  makeMaterialDraggable(noteButton, "note", (spot) => addKind("note", spot));
  function draggable(btn, label, drop, dropPoint = boardDropPoint, preview = null, onDrag = null) {
    let start = null, ghost = null, dragged = false;
    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY, sceneId: sid() };
      dragged = false;
      btn.setPointerCapture(e.pointerId);
    });
    btn.addEventListener("pointermove", (e) => {
      if (!start) return;
      if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      if (!dragged) onDrag?.(true);
      dragged = true;
      const point = start.sceneId === sid() ? dropPoint(e.clientX, e.clientY) : null;
      preview?.(point);
      if (preview && point) { ghost?.remove(); ghost = null; return; }
      if (!ghost) { ghost = el("div", { class: "w-drag-ghost", "aria-hidden": "true" }, label); document.body.appendChild(ghost); }
      Object.assign(ghost.style, { left: e.clientX + "px", top: e.clientY + "px" });
      ghost.classList.toggle("ok", !!point);
    });
    const end = (e) => {
      if (!start) return;
      const sceneId = start.sceneId;
      start = null;
      ghost?.remove();
      ghost = null;
      preview?.(null);
      const point = dragged && e.type === "pointerup" && sceneId === sid() && dropPoint(e.clientX, e.clientY);
      if (dragged) onDrag?.(false);
      if (point) drop(point);
    };
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointercancel", end);
    btn.addEventListener("lostpointercapture", end);
    // a drag is not also a tap
    btn.addEventListener("click", (e) => { if (dragged) { e.preventDefault(); e.stopImmediatePropagation(); dragged = false; } }, true);
  }
  function renderDrawer() {
    if (drawer.hidden) return;
    const lib = api.project.library || [];
    const sig = JSON.stringify(lib);
    if (drawer.dataset.sig === sig) return;
    drawer.dataset.sig = sig;
    const libItems = lib.map((x) => {
      const m = KINDS[x.kind] || KINDS.note;
      const what = (x.kind === "link" && x.url) || x.text || "(empty)";
      const b = el("button", { type: "button", class: "w-drawer-item w-lib-item", "aria-label": `Add a copy of ${m.label.toLowerCase()} “${what.slice(0, 60)}”`, onclick: () => addLibraryItem(x.id) },
        el("span", { class: "w-drawer-icon", "aria-hidden": "true" }, m.icon),
        el("span", { class: "w-drawer-text" }, el("strong", {}, m.label), el("small", {}, what.slice(0, 80))));
      makeMaterialDraggable(b, x.kind || "note", (spot) => addLibraryItem(x.id, spot));
      const rm = el("button", { type: "button", class: "w-x", "aria-label": `Remove “${what.slice(0, 40)}” from the library`, onclick: () => {
        api.commit(() => { api.project.library = (api.project.library || []).filter((q) => q.id !== x.id); if (!api.project.library.length) delete api.project.library; }, null, "Remove from library");
        renderDrawer();
      } }, "×");
      return el("div", { class: "w-lib-row" }, b, rm);
    });
    drawer.replaceChildren(
      lib.length ? el("p", { class: "w-hint" }, "Tap a saved card or drag it onto the board.") : "",
      lib.length ? el("div", { class: "w-drawer-list", role: "group", "aria-label": "Library" }, ...libItems)
        : el("p", { class: "w-hint" }, "Save a card to the library from its ⋯ menu to reuse it in any scene."));
  }

  // ---------------------------------------------------------------- paste and drop
  // With the board focused (tap its empty space), Ctrl/Cmd+V puts the clipboard on
  // it; files or text dropped on it land where they're let go. One undo step each.
  // Never while typing in a field. Uses the paste event, so no permission prompt.
  const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
  const typing = () => document.activeElement?.matches?.("input, textarea, select, [contenteditable], [contenteditable] *");
  async function putOnBoard({ files = [], texts = [] }, spot, label) {
    const s = scene();
    if (!s) return;
    const target = importTarget(s.id, spot || visibleSpot());
    const assets = [];
    let unreadable = 0, notImages = 0;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) { notImages++; continue; }
      try { assets.push(await readArtwork(file)); } catch { unreadable++; }
    }
    let res = { added: 0, skipped: 0 };
    if (assets.length || texts.length) target.apply((sc, p, at) => {
      res = addDropped(p, sc, { texts, assets }, at);
    }, label);
    const parts = [];
    if (res.added) parts.push(`Added ${res.added} to the board.`);
    if (res.skipped) parts.push(`${res.skipped} skipped: the board is full (up to 20 images and 60 cards; the story keeps up to 120 pictures).`);
    if (unreadable) parts.push(`${unreadable} image${unreadable === 1 ? "" : "s"} could not be read (PNG, JPEG or WebP under 15 MB).`);
    if (notImages) parts.push("Only images and text can be added.");
    if (parts.length && !destroyed) api.notify(parts.join(" "));
  }
  // tapping empty board focuses it, so paste has somewhere to go
  scroll.addEventListener("pointerdown", (e) => {
    if (!e.target.closest("[data-ckey], [data-token], button, input, textarea, select, a")) scroll.focus({ preventScroll: true });
  });
  scroll.addEventListener("dblclick", (e) => {
    if (!st.sketching && !labelMode && !eraseMode && !st.linkFrom &&
      (e.target === scroll || e.target === surface || e.target === board || e.target === stage || scrapHint.contains(e.target) || e.target.matches(".w-playground"))) {
      addKind("note", spotAt(e.clientX, e.clientY));
    }
    const card = e.target.closest("[data-ckey]");
    if (!st.sketching && !st.linkFrom && card && !e.target.closest("button,input,textarea,a")) editCard(card.dataset.ckey);
  });
  function canvasMenu(target, point) {
    const quickLabel = target.closest("[data-recent-sketch]");
    if (quickLabel) {
      editSketchLabel(recentStrokeIndices(scene()), null, quickLabel);
      return;
    }
    const tag = target.closest("[data-sketch-label]");
    if (tag) {
      const s = scene();
      const item = sketchLabels(s).find((entry) => entry.id === tag.dataset.sketchLabel);
      if (!item) return;
      const pop = popover(point.x, point.y, el("div", { class: "w-ghost-menu w-context-actions" },
        el("button", { type: "button", class: "w-btn w-small", onclick: () => {
          closePopover();
          editSketchLabel(item.strokes, item, tag);
        } }, "Edit label"),
        el("button", { type: "button", class: "w-btn w-small w-card-delete", onclick: () => {
          closePopover();
          deleteDrawing(s.id, item);
        } }, "Delete drawing")), { onClose: () => tag.focus({ preventScroll: true }) });
      focusContextMenu(pop);
      return;
    }
    const card = target.closest("[data-ckey]");
    if (card) {
      selectCard(card.dataset.ckey);
      cardMenu(card, card.dataset.ckey, point);
      return;
    }
    const token = target.closest("[data-token]");
    if (token) { openFaces(token, token.dataset.token); return; }
    const onBoard = board.contains(target);
    const spot = onBoard ? spotAt(point.x, point.y) : null;
    const option = (label, run, danger = false) => el("button", { type: "button", class: danger ? "w-btn w-small w-card-delete" : "w-btn w-small",
      onclick: () => { closePopover(); run(); } }, label);
    const pop = popover(point.x, point.y, el("div", { class: "w-ghost-menu w-context-actions" },
      stage.contains(target) ? option("Choose characters", () => setEditor("cast")) : null,
      option(onBoard ? "Add sticky note here" : "Add sticky note", () => addKind("note", spot)),
      option(onBoard ? "Add image here" : "Add image", () => addKind("image", spot)),
      option("Choose material…", () => openAddMenu(onBoard ? point : null)),
      option(st.sketching ? "Stop sketching" : "Sketch", () => sketchBtn.click()),
      looseStrokeIndices(scene()).length ? option("Label by area", () => chooseCanvasTool("label")) : null,
      option("Delete scene", () => act.deleteScene(sid()), true)),
    { onClose: () => scroll.focus({ preventScroll: true }) });
    focusContextMenu(pop);
  }
  function focusContextMenu(pop) {
    const buttons = [...pop.querySelectorAll("button:not([disabled])")];
    buttons[0]?.focus();
    pop.addEventListener("keydown", (e) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const current = buttons.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1
        : (current + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    });
  }
  board.addEventListener("contextmenu", (e) => {
    if (e.shiftKey) return; // Preserve access to the browser menu with Shift.
    e.preventDefault();
    // The drawing surface captures strokes above cards. Right-click still targets the object underneath.
    const target = sketch.contains(e.target)
      ? document.elementsFromPoint(e.clientX, e.clientY).find((node) =>
        board.contains(node) && node.closest("[data-ckey],[data-token],[data-sketch-label]"))
      : null;
    canvasMenu(target || e.target, { x: e.clientX, y: e.clientY });
  });
  scroll.addEventListener("focusin", (e) => {
    const card = e.target.closest("[data-ckey]");
    if (card) selectCard(card.dataset.ckey);
  });
  root.addEventListener("keydown", (e) => {
    if (!scene() || editor.contains(e.target) || e.target.closest("input,select,[contenteditable]")) return;
    const card = e.target.closest("[data-ckey]");
    const key = card?.dataset.ckey;
    if (scroll.contains(e.target) && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) {
      e.preventDefault();
      const r = e.target.getBoundingClientRect();
      canvasMenu(e.target, { x: r.left + Math.min(24, r.width / 2), y: r.top + Math.min(24, r.height / 2) });
      return;
    }
    if (labelMode && e.target === scroll && e.key === "Enter") {
      e.preventDefault();
      const last = looseStrokeIndices(scene()).at(-1);
      if (last !== undefined) editSketchLabel([last]);
      return;
    }
    const sketchTag = e.target.closest("[data-sketch-label]");
    if (sketchTag && e.key === "Delete" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const s = scene();
      const item = sketchLabels(s).find((entry) => entry.id === sketchTag.dataset.sketchLabel);
      if (item) {
        e.preventDefault();
        deleteDrawing(s.id, item);
      }
      return;
    }
    if (key?.startsWith("note:") && typing() && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      if (e.repeat) return;
      e.preventDefault();
      document.activeElement.blur();
      addKind("note");
      return;
    }
    if (typing() || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (e.target === scroll) {
      const pan = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60],
        PageUp: [0, -scroll.clientHeight * .8], PageDown: [0, scroll.clientHeight * .8] }[e.key];
      if (pan) { e.preventDefault(); panCanvasBy(...pan); return; }
    }
    if (e.shiftKey) return;
    const shortcut = { n: noteButton, i: imageButton, p: sketchBtn, v: moveBtn, e: eraseBtn, l: labelBtn }[e.key.toLowerCase()];
    if (shortcut && !shortcut.hidden && !e.repeat) {
      e.preventDefault();
      shortcut.click();
      return;
    }
    if (!key) return;
    if (e.key === "Delete" || e.key === "F2") {
      e.preventDefault();
      if (e.key === "Delete") deleteCard(key);
      else editCard(key);
    }
  });
  const onPaste = (e) => {
    if (!root.isConnected || st.documentFocus || st.leftMode !== "stager" || !scene()) return;
    if (!scroll.contains(document.activeElement) || typing()) return;
    const data = e.clipboardData;
    if (!data) return;
    const files = [...(data.files || [])];
    const text = files.length ? "" : data.getData("text/plain");
    if (!files.length && !text.trim()) return;
    e.preventDefault();
    putOnBoard({ files, texts: text ? [text] : [] }, null, "Paste on board");
  };
  document.addEventListener("paste", onPaste);
  const carries = (dt) => dt && [...dt.types].some((t) => t === "Files" || t === "text/plain" || t === "text/uri-list");
  scroll.addEventListener("dragover", (e) => {
    if (!carries(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    scroll.classList.add("w-drop-ok");
  });
  scroll.addEventListener("dragleave", (e) => { if (!scroll.contains(e.relatedTarget)) scroll.classList.remove("w-drop-ok"); });
  scroll.addEventListener("drop", (e) => {
    scroll.classList.remove("w-drop-ok");
    if (!carries(e.dataTransfer) || !scene()) return;
    e.preventDefault();
    const files = [...(e.dataTransfer.files || [])];
    let texts = [];
    if (!files.length) {
      const uris = (e.dataTransfer.getData("text/uri-list") || "").split(/\r?\n/).filter((l) => l && !l.startsWith("#"));
      texts = uris.length ? uris : [e.dataTransfer.getData("text/plain")].filter((t) => t && t.trim());
    }
    const onScrapbook = board.contains(e.target);
    putOnBoard({ files, texts }, onScrapbook ? spotAt(e.clientX, e.clientY) : null, "Drop on board");
  });

  // ---------------------------------------------------------------- sketch and labels
  let stroke = null;
  let selection = null;
  let highlightedStrokes = [];
  let recentSketch = null;

  function recentStrokeIndices(s) {
    if (!recentSketch || recentSketch.scene !== s) return [];
    const recent = new Set(recentSketch.strokes);
    return looseStrokeIndices(s).filter((index) => recent.has(s.strokes[index]));
  }

  function rememberStroke(s, index) {
    const now = performance.now();
    const recent = recentStrokeIndices(s);
    const previous = recent.at(-1);
    const priorBounds = previous === undefined ? null : strokeBounds(s, [previous]);
    const next = strokeBounds(s, [index]);
    // Join nearby, consecutive pen strokes. The area tool can select a different group.
    const join = priorBounds && now - recentSketch.time < 1600 &&
      Math.max(0, next.left - priorBounds.right, priorBounds.left - next.right) * board.clientWidth / 100 < 24 &&
      Math.max(0, next.top - priorBounds.bottom, priorBounds.top - next.bottom) * board.clientHeight / 100 < 24;
    const strokes = join ? [...recent, index] : [index];
    recentSketch = { scene: s, time: now, strokes: strokes.map((i) => s.strokes[i]) };
  }

  function deleteDrawing(sceneId, item) {
    if (editScene(sceneId, (s) => deleteSketchDrawing(s, item.id), "Delete labelled drawing")) {
      scroll.focus({ preventScroll: true });
      api.notifyUndo(`Deleted “${item.label}”.`);
    }
  }

  function drawSketch(s) {
    const marked = new Set(highlightedStrokes);
    const drawing = s.strokes.map((line, index) => {
      const path = svg("polyline", { points: line.map((pt) => pt.join(",")).join(" "), class: "w-stroke" });
      path.classList.toggle("w-stroke-marked", marked.has(index));
      path.classList.toggle("w-stroke-erased", erasure?.indices.has(index) ?? false);
      return path;
    });
    sketch.replaceChildren(...drawing);
    if (eraseMode) sketch.append(svg("g", { "aria-hidden": "true" }, ...drawing.map((path, index) => svg("polyline", {
      points: path.getAttribute("points"), "data-erase-stroke": index,
      class: erasure?.indices.has(index) ? "w-erase-hit w-stroke-erased" : "w-erase-hit",
    }))));
    if (stroke?.sceneId === s.id) sketch.append(stroke.el);
    if (selection?.sceneId === s.id) sketch.append(selection.el);
    const labels = sketchLabels(s);
    const indices = labelMode || eraseMode || labels.length >= MAX_SKETCH_LABELS ? [] : recentStrokeIndices(s);
    const recent = strokeBounds(s, indices);
    const sig = JSON.stringify([s.id, labels, s.strokes.length, indices, recent]);
    if (sketchTags.dataset.sig === sig) return;
    sketchTags.dataset.sig = sig;
    sketchTags.replaceChildren(...labels.map((item, index) => {
      const bounds = strokeBounds(s, item.strokes);
      if (!bounds) return null;
      return el("button", { type: "button", class: "w-sketch-tag", "data-sketch-label": item.id,
        "aria-label": `Edit sketch label ${item.label}`, "aria-haspopup": "dialog", title: item.label,
        style: { left: bounds.left + "%", top: bounds.top + "%" },
        onclick: (e) => editSketchLabel(item.strokes, item, e.currentTarget) },
      el("span", { class: "w-sketch-tag-number", "aria-hidden": "true" }, index + 1), el("span", {}, item.label));
    }).filter(Boolean));
    if (recent) sketchTags.append(el("button", {
      type: "button", class: "w-sketch-tag w-sketch-tag-new", "data-recent-sketch": "",
      "aria-label": "Label recent drawing", "aria-haspopup": "dialog",
      style: {
        left: `calc(${recent.right}% + 9px)`,
        top: `calc(${recent.bottom}% + 14px)`,
      },
      onclick: (e) => editSketchLabel(indices, null, e.currentTarget),
    }, el("span", {}, "+ Label")));
  }
  function editSketchLabel(indices, item = null, returnTo = scroll) {
    const s = scene();
    if (!s || !indices.length) return;
    if (!item && sketchLabels(s).length >= MAX_SKETCH_LABELS) {
      api.notify(`A scene can have up to ${MAX_SKETCH_LABELS} sketch labels.`);
      return;
    }
    const bounds = strokeBounds(s, indices);
    if (!bounds) return;
    closePopover();
    labelMode = false;
    const name = el("input", { type: "text", maxlength: MAX_SKETCH_LABEL, required: true,
      value: item?.label || "", placeholder: "e.g. Lantern over the door" });
    const direction = el("textarea", { rows: 3, maxlength: MAX_SKETCH_PROMPT,
      placeholder: "e.g. Cast a soft pool of light across the doorstep." }, item?.prompt || "");
    const directions = el("details", { open: !!item?.prompt },
      el("summary", {}, "Direction for AI"), el("label", {},
        el("span", { class: "sr-only" }, "Direction for AI (optional)"), direction));
    const id = item?.id || uid("sketch");
    const form = el("form", { class: "w-sketch-label-form" },
      el("label", {}, "Sketch label", name), directions);
    const inkRect = () => {
      const rect = board.getBoundingClientRect();
      return {
        left: rect.left + rect.width * bounds.left / 100,
        right: rect.left + rect.width * bounds.right / 100,
        top: rect.top + rect.height * bounds.top / 100,
        bottom: rect.top + rect.height * bounds.bottom / 100,
      };
    };
    const updatePosition = () => {
      const ink = inkRect();
      const view = scroll.getBoundingClientRect();
      const width = pop.offsetWidth;
      const right = ink.right + 12;
      const left = ink.left - width - 12;
      const fitsRight = right + width + 8 <= Math.min(window.innerWidth, view.right);
      const fitsLeft = left >= Math.max(8, view.left);
      if (fitsRight || fitsLeft) {
        const top = Math.max(view.top, ink.top);
        pop.style.left = (fitsRight ? right : left) + "px";
        pop.style.top = Math.max(8, Math.min(top, window.innerHeight - pop.offsetHeight - 8)) + "px";
      } else {
        positionPopover(pop, (ink.left + ink.right) / 2, Math.min(view.bottom, Math.max(view.top, ink.bottom)));
      }
    };
    const ink = inkRect();
    const pop = popover((ink.left + ink.right) / 2, ink.bottom, form, { className: "w-sketch-label-popover", onClose: () => {
      scroll.removeEventListener("scroll", updatePosition);
      window.removeEventListener("resize", updatePosition);
      scroll.removeEventListener("boardzoom", updatePosition);
      highlightedStrokes = [];
      render();
      const trigger = [...sketchTags.children].find((button) => button.dataset.sketchLabel === id);
      (trigger || (returnTo.isConnected ? returnTo : scroll)).focus({ preventScroll: true });
    } });
    pop.setAttribute("aria-label", item ? "Edit sketch label" : "Label drawing");
    form.append(el("div", { class: "w-row w-sketch-label-actions" },
      el("button", { type: "button", class: "w-btn w-small", onclick: closePopover }, "Cancel"),
      el("button", { type: "submit", class: "w-btn w-primary w-small" }, "Save")));
    if (item) form.append(el("div", { class: "w-row w-sketch-label-actions w-sketch-label-secondary" },
      el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover();
        const changed = editScene(s.id, (sc) => {
          sc.sketchLabels = sketchLabels(sc).filter((label) => label.id !== id);
          if (!sc.sketchLabels.length) delete sc.sketchLabels;
        }, "Remove sketch label");
        if (changed) api.notifyUndo("Label removed. The drawing stays on the board.");
      } }, "Remove label"),
      el("button", { type: "button", class: "w-btn w-small w-card-delete", onclick: () => {
        closePopover();
        deleteDrawing(s.id, item);
      } }, "Delete drawing")));
    directions.addEventListener("toggle", updatePosition);
    scroll.addEventListener("scroll", updatePosition);
    window.addEventListener("resize", updatePosition);
    scroll.addEventListener("boardzoom", updatePosition);
    name.addEventListener("input", () => name.setCustomValidity(""));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const label = name.value.trim();
      if (!label) { name.setCustomValidity("Enter a name for this drawing."); name.reportValidity(); return; }
      if (scene() !== s) { closePopover(); return; }
      editScene(s.id, (sc) => {
        const prompt = direction.value.trim();
        const existing = sketchLabels(sc).find((entry) => entry.id === id);
        if (existing) { existing.label = label; existing.prompt = prompt; }
        else if (!item) {
          const loose = new Set(looseStrokeIndices(sc));
          const strokes = indices.filter((index) => loose.has(index));
          if (strokes.length) (sc.sketchLabels ??= []).push({ id, label, prompt, strokes });
        }
      }, item ? "Edit sketch label" : "Label sketch");
      closePopover();
    });
    highlightedStrokes = indices;
    render();
    updatePosition();
    name.focus();
  }
  const sketchPoint = (e) => {
    const r = board.getBoundingClientRect();
    const point = canvasPercent(boardPoint(e.clientX, e.clientY, r, boardZoom()), spaceFor());
    return [round1(point.x), round1(point.y)];
  };
  function startStroke(e) {
    if (stroke || selection) return;
    e.preventDefault();
    sketch.setPointerCapture(e.pointerId);
    stroke = { pts: [], sceneId: sid(), pointerId: e.pointerId, el: svg("polyline", { class: "w-stroke" }) };
    sketch.appendChild(stroke.el);
    addPoint(e);
  }
  // A tap edits the label. A drag continues the drawing through it.
  sketchTags.addEventListener("pointerdown", (down) => {
    const tag = down.target.closest("button");
    if (!tag || down.button !== 0 || !st.sketching || stroke || selection) return;
    tag.setPointerCapture(down.pointerId);
    const move = (e) => {
      if (e.pointerId !== down.pointerId || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      tag.removeEventListener("pointermove", move);
      startStroke(down);
      addPoint(e);
    };
    tag.addEventListener("pointermove", move);
    tag.addEventListener("lostpointercapture", () => tag.removeEventListener("pointermove", move), { once: true });
  });
  sketch.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || stroke || selection || erasure) return;
    if (eraseMode) {
      e.preventDefault();
      sketch.setPointerCapture(e.pointerId);
      erasure = { scene: scene(), pointerId: e.pointerId, x: e.clientX, y: e.clientY, indices: new Set() };
      traceEraser(e);
    } else if (labelMode) {
      e.preventDefault();
      sketch.setPointerCapture(e.pointerId);
      selection = { sceneId: sid(), pointerId: e.pointerId, start: sketchPoint(e),
        el: svg("rect", { class: "w-sketch-selection" }) };
      sketch.append(selection.el);
    } else if (st.sketching) startStroke(e);
  });
  function traceEraser(e) {
    const dx = e.clientX - erasure.x, dy = e.clientY - erasure.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8));
    for (let step = 1; step <= steps; step++) {
      const hit = document.elementFromPoint(erasure.x + dx * step / steps, erasure.y + dy * step / steps);
      if (!hit?.hasAttribute("data-erase-stroke") || !sketch.contains(hit)) continue;
      const index = Number(hit.getAttribute("data-erase-stroke"));
      erasure.indices.add(index);
      hit.classList.add("w-stroke-erased");
      sketch.children[index]?.classList.add("w-stroke-erased");
    }
    erasure.x = e.clientX;
    erasure.y = e.clientY;
  }
  function addPoint(e) {
    const pt = sketchPoint(e);
    const last = stroke.pts.at(-1);
    if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 0.25) stroke.pts.push(pt);
    stroke.el.setAttribute("points", stroke.pts.map((q) => q.join(",")).join(" "));
  }
  const selectionBox = (a, b) => ({ left: Math.min(a[0], b[0]), top: Math.min(a[1], b[1]),
    right: Math.max(a[0], b[0]), bottom: Math.max(a[1], b[1]) });
  sketch.addEventListener("pointermove", (e) => {
    if (erasure?.pointerId === e.pointerId || stroke?.pointerId === e.pointerId || selection?.pointerId === e.pointerId) panAtEdge(e);
    if (erasure?.pointerId === e.pointerId) traceEraser(e);
    if (stroke?.pointerId === e.pointerId && stroke.pts.length < 3000) addPoint(e);
    if (selection?.pointerId !== e.pointerId) return;
    const box = selectionBox(selection.start, sketchPoint(e));
    selection.el.setAttribute("x", box.left);
    selection.el.setAttribute("y", box.top);
    selection.el.setAttribute("width", box.right - box.left);
    selection.el.setAttribute("height", box.bottom - box.top);
  });
  const cancelSketchGesture = (e) => {
    if (erasure?.pointerId === e.pointerId) {
      erasure = null;
      render();
    }
    if (stroke?.pointerId === e.pointerId) { stroke.el.remove(); stroke = null; }
    if (selection?.pointerId === e.pointerId) { selection.el.remove(); selection = null; }
  };
  sketch.addEventListener("pointercancel", cancelSketchGesture);
  sketch.addEventListener("lostpointercapture", cancelSketchGesture);
  sketch.addEventListener("pointerup", (e) => {
    if (erasure?.pointerId === e.pointerId) {
      if (e.clientX !== erasure.x || e.clientY !== erasure.y) traceEraser(e);
      const { scene: drawnScene, indices } = erasure;
      erasure = null;
      if (drawnScene === scene() && indices.size &&
        inScene((s) => eraseSketchStrokes(s, indices), "Erase strokes")) api.notifyUndo("Strokes erased.");
      else render();
      return;
    }
    if (selection?.pointerId === e.pointerId) {
      const pending = selection;
      selection = null;
      pending.el.remove();
      const s = scene();
      if (s?.id !== pending.sceneId || !labelMode) return;
      const box = selectionBox(pending.start, sketchPoint(e));
      box.left -= 1;
      box.top -= 1;
      box.right += 1;
      box.bottom += 1;
      const indices = selectSketchStrokes(s, box);
      if (indices.length) editSketchLabel(indices);
      else api.notify("No unlabelled strokes here. Drag across the lines you drew.");
      return;
    }
    if (stroke?.pointerId !== e.pointerId) return;
    const pending = stroke;
    stroke = null;
    pending.el.remove();
    if (pending.pts.length > 1 && pending.sceneId === sid()) {
      inScene((s) => {
        preserveSpace(s);
        if (s.strokes.length >= 300) return;
        const index = s.strokes.push(pending.pts) - 1;
        rememberStroke(s, index);
      }, "Sketch");
    }
  });

  // ---------------------------------------------------------------- dragging cards, pinning
  let drag = null;
  let consumeConnectionClick = false;
  scroll.addEventListener("pointerdown", (e) => {
    consumeConnectionClick = false;
    if (e.button !== 0) return;
    if (st.linkFrom) {
      if (e.target.closest(`[data-pin="${CSS.escape(st.linkFrom)}"]`)) return;
      const from = st.linkFrom;
      const link = targetLink(from, e.target);
      e.preventDefault();
      e.stopPropagation();
      consumeConnectionClick = true;
      if (boardConnection(scene(), from, link)) { st.linkFrom = null; if (!pin(from, link)) render(); } else cancelPin();
    }
  }, true);
  scroll.addEventListener("click", (e) => {
    if (!consumeConnectionClick) return;
    consumeConnectionClick = false;
    e.preventDefault(); e.stopPropagation();
  }, true);
  scroll.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (st.sketching || labelMode || eraseMode || !board.contains(e.target)) return;
    if (viewGestureActive()) return;
    const selected = e.target.closest("[data-ckey]");
    selectCard(selected?.dataset.ckey || null,
      !!selected && !e.target.closest("button,input,select,textarea,a"));
    // A stylus draws on empty board without switching to Sketch; fingers and the
    // mouse keep scrolling and dragging. Never on a card, button or field.
    if (e.pointerType === "pen" && !e.target.closest("[data-ckey],button,input,select,textarea,a")) { startStroke(e); return; }
    const handle = e.target.closest("[data-handle]");
    if (!handle || e.target.closest("button,input,select,textarea")) return;
    const card = handle.closest("[data-ckey]");
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const W = board.clientWidth, H = board.clientHeight;
    const key = card.dataset.ckey;
    const kind = key.startsWith("img:") ? "image" : kindOf(itemOf(scene(), key));
    drag = { key, kind, card, handle, pointerId: e.pointerId, sceneId: sid(), sx: e.clientX, sy: e.clientY,
      x0: card.offsetLeft / W * 100, y0: card.offsetTop / H * 100, W, H, scale: boardZoom(),
      space: { ...spaceFor() }, point: boardPoint(e.clientX, e.clientY, board.getBoundingClientRect(), boardZoom()), moved: false, target: null };
    card.classList.add("dragging");
  });
  board.addEventListener("pointermove", (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    panAtEdge(e);
    const point = boardPoint(e.clientX, e.clientY, board.getBoundingClientRect(), boardZoom());
    const dx = (point.x - drag.point.x) / drag.W * 100, dy = (point.y - drag.point.y) / drag.H * 100;
    if (Math.abs(dx) + Math.abs(dy) > 0.3) drag.moved = true;
    if (!drag.moved) return;
    const spot = materialDropPoint(drag.kind, e.clientX, e.clientY, drag.card);
    drag.target = spot?.persona ? spot : null;
    showMaterialPlacement(drag.kind, drag.target, true);
    drag.x = round1(Math.max(-100000, Math.min(100000, drag.target?.x ?? drag.x0 + dx)));
    drag.y = round1(Math.max(-100000, Math.min(100000, drag.target?.y ?? drag.y0 + dy)));
    drag.card.style.left = drag.x + "%";
    drag.card.style.top = drag.y + "%";
    applyBoardZoom(true);
    drawLinks();
  });
  const endDrag = (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const d = drag;
    drag = null;
    if (d.handle.hasPointerCapture(d.pointerId)) d.handle.releasePointerCapture(d.pointerId);
    d.card.classList.remove("dragging");
    clearMaterialPreview();
    if (!d.moved) return;
    if (e.type !== "pointerup" || d.sceneId !== sid()) { render(); return; }
    const previousOwner = itemOf(scene(), d.key)?.link;
    const changed = editScene(d.sceneId, (s) => {
      const item = itemOf(s, d.key);
      if (!item) return;
      preserveSpace(s, d.space);
      item.x = d.x;
      item.y = d.y;
      if (d.target) attachMaterial(s, item, d.target);
    }, d.target ? "Attach card to character" : "Move card");
    if (changed) selectCard(d.key, true);
    if (changed && d.target && (previousOwner?.kind !== "persona" || previousOwner.id !== d.target.persona)) {
      const character = api.project.personas.find((p) => p.id === d.target.persona);
      if (character) api.notifyUndo(`Pinned to ${character.name}.`);
    }
  };
  board.addEventListener("pointerup", endDrag);
  board.addEventListener("pointercancel", endDrag);
  board.addEventListener("lostpointercapture", endDrag);

  // ---------------------------------------------------------------- personas
  function removePersona(id) {
    const changed = inScene((s) => {
      s.cast = s.cast.filter((x) => x !== id);
      s.placements = s.placements.filter((v) => v.id !== id);
      if (s.expressions) { delete s.expressions[id]; if (!Object.keys(s.expressions).length) delete s.expressions; }
      for (const panel of s.panels) { if (panel.cast) panel.cast = panel.cast.filter((x) => x !== id); if (panel.focus === id) panel.focus = s.cast[0] || ""; }
      for (const n of [...(s.board?.notes || []), ...(s.board?.images || [])]) if (n.link?.kind === "persona" && n.link.id === id) n.link = null;
    }, "Remove persona from scene");
    if (changed) api.notifyUndo("Character removed from the scene.");
  }

  const resize = new ResizeObserver(() => { if (st.leftMode === "stager") render(); });
  resize.observe(scroll);
  const cancelGesture = () => {
    const active = !!(resizeGesture || stageDragging || drag || panDrag);
    resizeGesture?.cancel?.();
    cancelStageDrag?.();
    if (drag) endDrag({ type: "pointercancel", pointerId: drag.pointerId });
    if (panDrag) endPan({ pointerId: panDrag.id });
    return active;
  };
  const onEscape = (e) => {
    if (e.key !== "Escape" || !root.isConnected) return;
    if (cancelGesture()) e.preventDefault();
    if (pinDrag?.moved) {
      pinDrag.cancelled = true;
      pinDrag.moved = false;
      board.classList.remove("pin-pulling");
      updatePinTargets(null);
      drawLinks();
      pinDragged = true;
    }
    if (st.linkFrom) cancelPin();
  };
  document.addEventListener("keydown", onEscape);
  return { el: root, render, cancelGesture,
    /** Esc: hide the scene panel when it covers the canvas. */
    closeOverlay() {
      if (st.leftMode !== "stager" || !overlayMode() || !panelVisible()) return false;
      setEditor(null);
      return true;
    },
    clearCanvasMode() {
      if (labelMode || eraseMode || st.sketching) { chooseCanvasTool("move"); return true; }
      if (selectedCard && scroll.contains(document.activeElement)) { selectCard(null); scroll.focus(); return true; }
      return false;
    },
    flushEdits() {
      const active = document.activeElement;
      if (root.contains(active) && active.matches("input, textarea, select")) active.blur();
    },
    closeTools() { setCanvasTool("move"); if (overlayMode()) panelPref = false; },
    sceneActions(id) {
      const s = scene();
      if (st.leftMode !== "stager" || s?.id !== id) return [];
      const options = [[stageOpen ? "Hide stage" : "Show stage", () => toggleStage(!stageOpen)]];
      if (s.strokes.length) options.push(["Clear sketch", clearSketch, true]);
      return options;
    },
    destroy: () => { destroyed = true; cancelStageDrag?.(); resizeGesture?.cancel?.(); pendingImage = pendingDrawing = pendingSetting = null; resize.disconnect(); document.removeEventListener("gestureend", endNativeGesture); document.removeEventListener("keydown", onEscape); document.removeEventListener("paste", onPaste); } };
}
