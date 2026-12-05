// The stager (proposal §3, Fig. 1c): a collage board for one scene, shown in place
// of the relation net. Stick whatever belongs to the scene on it: its personas
// (only those of the net in force), their staging, the setting, what happens,
// dialogue, visual notes, sticky notes, reference images and a sketch, and pin
// notes to a persona or another card. Personas and relations come from the net,
// not from a prompt.

import { el, svg, icon, ICONS, popover, closePopover } from "./writing-dom.js";
import { activeNet, EXPRESSIONS, okUrl } from "../model.js";
import { scenery } from "../art.js";
import { readArtwork, addArtwork } from "../media.js";
import { lookOf, palette, toneDefs, bust, setting as drawSetting } from "./manga-art.js";
import { explainShots, SHOT_LABELS, settingReason, chapterBeats, nearer, CARD_USE, placeDetails } from "./manga-render.js";
import {
  isMutual, netName, round1, sceneEnd, ensureBoard, addBoardNote, addBoardImage, writeActionIntoDraft,
  NOTE_COLORS, nodeLabel, pruneWriting, BOARD_CARDS, cardPos, dialogueRows, setDialogueRow, stagePlace, previousStage, carryOverPositions,
  saveToLibrary, addFromLibrary, addDropped,
} from "./writing-model.js";

const NOTE_FILL = { yellow: "#fff3a6", pink: "#ffd9e3", blue: "#d8ecff", green: "#dcf5d3" };
const BACKGROUNDS = ["village", "forest", "station", "rooftop", "city", "blank"];
const TITLES = { cast: "Personas", stage: "Stage", background: "Setting", action: "What happens", dialogue: "Dialogue", notes: "Visual note" };
// One-tap shots for the Visual note: only shots the renderer can draw.
const SHOT_CHIPS = [["Establishing", "establishing shot"], ["Wide", "wide shot"], ["Two-shot", "two-shot"], ["Over-the-shoulder", "over the shoulder"], ["Close-up", "close-up"], ["Hands", "close-up of hands"], ["Shadow", "in shadow"]];
// The kinds of thing the + Add drawer offers. Everything but Image is a sticky card (note.kind).
const KINDS = {
  note: { label: "Note", icon: "📝", color: "yellow", hint: "Pin to a persona: joins their AI prompt", placeholder: "A detail that belongs to this scene…" },
  image: { label: "Image", icon: "🖼️", hint: "A reference picture; pin to a persona for their AI panels" },
  prop: { label: "Prop", icon: "🧰", color: "blue", hint: "Pin to who has it: joins their AI prompt", placeholder: "An object in the scene, e.g. a red umbrella" },
  place: { label: "Place detail", icon: "📍", color: "green", hint: "Joins the setting in the AI prompts", placeholder: "A detail of the place, e.g. paper lanterns over the gate" },
  outfit: { label: "Outfit", icon: "👕", color: "pink", hint: "Pin to who wears it: joins their AI prompt", placeholder: "What someone wears here, e.g. a torn school blazer" },
  sfx: { label: "Sound effect", icon: "💥", color: "yellow", hint: "Lettered in this scene’s action panels", placeholder: "The sound, e.g. KRAK!" },
  mood: { label: "Mood", icon: "🌙", color: "blue", hint: "Private: just for you", placeholder: "How the scene should feel" },
  quote: { label: "Quote", icon: "❝", color: "yellow", hint: "Private: just for you", placeholder: "A line to keep in mind" },
  link: { label: "Link", icon: "🔗", color: "blue", hint: "Private: a web page to come back to", placeholder: "What this link is for" },
};
const kindOf = (n) => (KINDS[n?.kind] && n.kind !== "image" ? n.kind : "note");
const FACE_NAMES = { neutral: "Calm", smile: "Smiling", grin: "Grinning", determined: "Determined", sad: "Sad", shock: "Shocked", angry: "Angry", menace: "Menacing" };
const SETTING_NAMES = { gate: "village gate", road: "road", forest: "forest", interior: "indoors", plain: "blank" };
const settingName = (k) => SETTING_NAMES[k] || k.replace(/^scenery:/, "");
const tilt = (id) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) | 0; return ((h % 5) - 2) * 0.7; };

export function createBoard(w) {
  const { api, st, act } = w;
  const tabNet = el("button", { type: "button", role: "tab", class: "w-ptab", "aria-selected": "false", onclick: () => act.setLeftMode("net") }, "Relation net");
  const tabStage = el("button", { type: "button", role: "tab", class: "w-ptab on", "aria-selected": "true" }, "Stager");
  const title = el("input", { class: "w-board-title", maxlength: 160, "aria-label": "Scene title", placeholder: "Untitled scene" });
  const badge = el("button", { type: "button", class: "w-net-badge", title: "Show the relation net this scene reads" });
  const menuBtn = el("button", { type: "button", class: "w-icon-btn", "aria-label": "Scene options", title: "Scene options" }, icon(ICONS.more, 18));
  // ⤢ Focus: the stager fills the Writing view (double-clicking the Stager tab does the same)
  const focusBtn = el("button", { type: "button", class: "w-icon-btn w-focus-btn", "aria-pressed": "false", "aria-label": "Focus on the stager", title: "Focus: the stager fills the window (Esc to go back)", onclick: () => act.toggleFocus() }, "⤢");
  tabStage.addEventListener("dblclick", () => act.toggleFocus());
  const fileIn = el("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true });
  const sketchBtn = el("button", { type: "button", class: "w-btn w-small", "aria-pressed": "false" }, "✎ Sketch");
  const clearBtn = el("button", { type: "button", class: "w-btn w-small" }, "Clear sketch");
  const drawer = el("aside", { class: "w-drawer", id: "w-add-drawer", hidden: true, "aria-label": "Things to add to the board" });
  const addBtn = el("button", { type: "button", class: "w-btn w-small", "aria-expanded": "false", "aria-controls": "w-add-drawer", onclick: () => toggleDrawer() }, "+ Add");
  const tools = el("div", { class: "w-board-tools", role: "group", "aria-label": "Scene board tools" },
    addBtn, sketchBtn, clearBtn, fileIn,
    el("button", { type: "button", class: "w-scene-link", title: "Find this scene in the writing or manga preview", onclick: () => act.showRight() }, "Show in writing"));
  const banner = el("div", { class: "w-board-banner", hidden: true });
  const board = el("div", { class: "w-board" });
  const links = svg("svg", { class: "w-board-links" });
  const sketch = svg("svg", { class: "w-board-sketch", viewBox: "0 0 100 100", preserveAspectRatio: "none" });
  const scroll = el("div", { class: "w-board-scroll", tabindex: "0", role: "region", "aria-label": "Scene board. Paste or drop images, text and links here." }, board);
  const area = el("div", { class: "w-board-area" }, scroll, drawer);
  const empty = el("div", { class: "w-board-empty", hidden: true },
    el("h3", {}, "No scene here yet"),
    el("p", {}, "Drag a range on the story timeline, or tap ", el("b", {}, "+ Scene"), ", to start a scene board."));
  const foot = el("div", { class: "w-net-foot w-board-foot" }, el("span", { class: "w-hint" }));
  const root = el("section", { class: "w-board-pane", "aria-label": "Stager" },
    el("div", { class: "w-pane-head" }, el("div", { class: "w-ptabs", role: "tablist", "aria-label": "Left pane" }, tabNet, tabStage), title, badge, focusBtn, menuBtn),
    tools, banner, area, empty, foot);

  const cards = new Map();
  const scene = () => w.currentScene();
  const sid = () => scene()?.id;
  const inScene = (fn, label) => {
    const id = sid();
    return api.commit(() => { const s = api.project.scenes.find((x) => x.id === id); if (s) fn(s, api.project); }, null, label);
  };

  // ---------------------------------------------------------------- header
  title.addEventListener("change", () => {
    const v = title.value.trim();
    if (v) { inScene((s) => (s.title = v.slice(0, 160)), "Rename scene"); }
  });
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") title.blur(); });
  badge.addEventListener("click", () => { const s = scene(); if (s) act.showNet(s.start); });
  menuBtn.addEventListener("click", (e) => {
    const s = scene();
    if (!s) return;
    popover(e.clientX, e.clientY, el("div", { class: "w-ghost-menu" },
      el("div", { class: "w-pop-title" }, s.title),
      el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => {
        closePopover();
        const id = s.id;
        api.commit(() => { const p = api.project; p.scenes = p.scenes.filter((x) => x.id !== id); pruneWriting(p); }, null, "Delete scene");
        st.sceneId = null;
        api.notify(`Deleted “${s.title}”. Undo brings it back.`);
        w.refresh();
      } }, "Delete scene")));
  });

  // ---------------------------------------------------------------- tools
  /** The first empty patch of board in view (else below everything), in percent. */
  function visibleSpot(h = 130) {
    const W = board.clientWidth || 800, H = board.clientHeight || 700;
    const cw = cardWidth(W);
    const rects = [...cards.values()].map((c) => [c.offsetLeft - 8, c.offsetTop - 8, c.offsetWidth + 16, c.offsetHeight + 16]);
    const free = (x, y) => !rects.some(([rx, ry, rw, rh]) => x < rx + rw && x + cw > rx && y < ry + rh && y + h > ry);
    const x0 = scroll.scrollLeft + 8, y0 = scroll.scrollTop + 8;
    const x1 = Math.min(W - cw - 4, scroll.scrollLeft + scroll.clientWidth - cw - 8);
    const y1 = Math.min(H - h - 4, scroll.scrollTop + scroll.clientHeight - h - 8);
    const pct = (x, y) => ({ x: round1(Math.min(95, (x / W) * 100)), y: round1(Math.min(95, (y / H) * 100)) });
    for (let y = y0; y <= y1; y += 24) for (let x = x0; x <= x1; x += 24) if (free(x, y)) return pct(x, y);
    for (let y = 0; y <= H - h; y += 24) for (let x = 8; x <= W - cw; x += 24) if (free(x, y)) return pct(x, y);
    const n = (scene()?.board?.notes.length || 0) % 6;
    return pct(x0 + 20 + n * 16, y0 + 20 + n * 16);
  }
  /** Add one thing of a kind at a spot (default: the first free place in view). */
  function addKind(kind, spot = null) {
    if (kind === "image") { pendingSpot = spot; fileIn.click(); return; }
    const k = KINDS[kind] ? kind : "note";
    let id = null;
    const at = spot || visibleSpot();
    try {
      inScene((s) => { id = addBoardNote(s, { ...at, kind: k, color: k === "note" ? NOTE_COLORS[(s.board?.notes.length || 0) % NOTE_COLORS.length] : KINDS[k].color }).id; }, `Add ${KINDS[k].label.toLowerCase()}`);
    } catch (err) { api.notify(err.message); return; }
    if (!id) return;
    requestAnimationFrame(() => cards.get("note:" + id)?.querySelector(k === "link" ? "input" : "textarea")?.focus());
  }
  function addLibraryItem(itemId, spot = null) {
    let id = null;
    const at = spot || visibleSpot();
    try { inScene((s, p) => { id = addFromLibrary(p, s, itemId, at).id; }, "Add from library"); } catch (err) { api.notify(err.message); return; }
    if (id) requestAnimationFrame(() => cards.get("note:" + id)?.querySelector("textarea, input")?.focus());
  }
  let pendingSpot = null;
  fileIn.addEventListener("change", async () => {
    const file = fileIn.files[0];
    fileIn.value = "";
    const spotWanted = pendingSpot;
    pendingSpot = null;
    if (!file) return;
    try {
      const asset = await readArtwork(file);
      const spot = spotWanted || visibleSpot(200);
      inScene((s, p) => addBoardImage(s, addArtwork(p, asset), { ...spot, caption: asset.name.replace(/\.\w+$/, "").slice(0, 300) }), "Add image");
    } catch (err) { api.notify(err.message); }
  });
  sketchBtn.addEventListener("click", () => { st.sketching = !st.sketching; render(); });
  clearBtn.addEventListener("click", () => { inScene((s) => (s.strokes = []), "Clear sketch"); });
  function writeIntoDraft() {
    let n = 0;
    inScene((s) => { n = writeActionIntoDraft(s); }, "Write into draft");
    api.notify(n ? `Added ${n} sentence${n > 1 ? "s" : ""} to the draft. ${n > 1 ? "They stay" : "It stays"} highlighted until you Sync.` : "Everything in What happens is already in the draft.");
  }

  // ---------------------------------------------------------------- card builders
  function portraitHTML(persona, idx) {
    const id = "pt" + persona.id.replace(/\W/g, "").slice(-12);
    return `<svg viewBox="20 6 200 236" class="w-portrait" aria-hidden="true"><defs>${toneDefs(id)}</defs>${bust(lookOf(persona, idx), palette(id), {})}</svg>`;
  }
  function castBody(s, net) {
    const p = api.project;
    const idx = (id) => p.personas.findIndex((x) => x.id === id);
    const chips = s.cast.map((id) => {
      const q = p.personas.find((x) => x.id === id);
      if (!q) return null;
      return el("div", { class: "w-pchip", "data-persona": id, title: q.description || q.name },
        el("div", { class: "w-pchip-face", html: portraitHTML(q, idx(id)) }),
        el("span", {}, q.name),
        el("button", { type: "button", class: "w-x", "aria-label": `Remove ${q.name} from this scene`, onclick: () => removePersona(id) }, "×"));
    });
    const absent = net.personaIds.filter((id) => !s.cast.includes(id));
    const add = el("button", { type: "button", class: "w-btn w-small w-add-persona", onclick: (e) => {
      if (!absent.length) { api.notify(`Everyone in ${netName(p, net)} is already in this scene.`); return; }
      popover(e.clientX, e.clientY, el("div", { class: "w-add-menu" },
        el("div", { class: "w-pop-sub" }, `Personas of ${netName(p, net)} (the net this scene reads):`),
        ...absent.map((id) => { const q = p.personas.find((x) => x.id === id); return el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); addPersona(id); } }, nodeLabel(q)); })));
    } }, "+ Add");
    const nm = (id) => p.personas.find((x) => x.id === id)?.name || "?";
    const rels = net.relations.filter((r) => s.cast.includes(r.from) && s.cast.includes(r.to)).map((r) => `${nm(r.from)}${isMutual(r.label) ? "–" : "→"}${nm(r.to)} ${r.label}`);
    return [el("div", { class: "w-pchips" }, ...chips.filter(Boolean), add),
      el("p", { class: "w-hint" }, rels.join(" · ") || (s.cast.length ? "No relation between them in this net." : `Only personas of ${netName(p, net)} can join.`))];
  }
  function stageBody(s) {
    const p = api.project;
    const box = el("div", { class: "w-stage mini", "aria-label": "Stage. Drag personas to place them: left and right is their order in panels, lower down is nearer the camera." },
      el("div", { class: "w-stage-art", "aria-hidden": "true", html: settingArtHTML(s) }),
      el("span", { class: "w-stage-depth back", "aria-hidden": "true" }, "back ↑"),
      el("span", { class: "w-stage-depth front", "aria-hidden": "true" }, "front ↓"),
      s.cast.length ? null : el("span", { class: "w-stage-hint" }, "drag to place"));
    const [a, b] = s.cast;
    const ahead = nearer(s, a, b);
    s.cast.forEach((id, i) => {
      const q = p.personas.find((x) => x.id === id);
      if (!q) return;
      const pl = stagePlace(s, id);
      const face = s.expressions?.[id];
      const where = ahead ? (ahead === id ? ", in front" : ", further back") : "";
      const tok = el("div", { class: "w-token faced" + (ahead === id ? " ahead" : ""), "data-token": id, role: "button", tabindex: "0", "aria-haspopup": "dialog", "aria-label": `${q.name} on stage${where}${face ? `, ${FACE_NAMES[face].toLowerCase()}` : ""}. Enter for face and lines; arrows move.`, style: { left: pl.x + "%", top: pl.y + "%", borderColor: q.color, background: q.color + "26" } },
        el("span", { class: "w-token-name" }, q.name.slice(0, 8)));
      tok.insertAdjacentHTML("afterbegin", faceHTML(q, id, face || "neutral"));
      const place = (pos) => inScene((sc) => {
        const v = sc.placements.find((x) => x.id === id);
        if (v) { v.x = pos.x; v.y = pos.y; } else sc.placements.push({ id, x: pos.x, y: pos.y, scale: 1 });
      }, "Place persona");
      tok.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFaces(tok, id); return; }
        const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[e.key];
        if (!d) return;
        e.preventDefault();
        place({ x: Math.min(95, Math.max(5, pl.x + d[0])), y: Math.min(90, Math.max(10, pl.y + d[1])) });
        requestAnimationFrame(() => cards.get("stage")?.querySelector(`[data-token="${id}"]`)?.focus());
      });
      tok.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        tok.setPointerCapture(e.pointerId);
        const r = box.getBoundingClientRect();
        let pos = { x: pl.x, y: pl.y };
        const start = [e.clientX, e.clientY];
        let moved = false;
        const move = (ev) => {
          if (!moved && Math.hypot(ev.clientX - start[0], ev.clientY - start[1]) < 6) return;
          moved = true;
          pos = { x: Math.round(Math.min(95, Math.max(5, ((ev.clientX - r.left) / r.width) * 100))), y: Math.round(Math.min(90, Math.max(10, ((ev.clientY - r.top) / r.height) * 100))) };
          tok.style.left = pos.x + "%";
          tok.style.top = pos.y + "%";
        };
        const up = () => {
          tok.removeEventListener("pointermove", move);
          tok.removeEventListener("pointerup", up);
          // a tap (no move) opens the face picker and records nothing
          if (!moved) openFaces(tok, id);
          else if (pos.x !== pl.x || pos.y !== pl.y) place(pos);
        };
        tok.addEventListener("pointermove", move);
        tok.addEventListener("pointerup", up);
      });
      box.appendChild(tok);
    });
    if (!s.cast.length) box.appendChild(el("span", { class: "w-stage-label" }, "Add personas to stage them"));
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
    const show = el("button", { type: "button", class: "w-btn w-small", "aria-pressed": String(!!st.showPrevious), onclick: () => { st.showPrevious = !st.showPrevious; cards.get("stage")?.removeAttribute("data-sig"); render(); } }, "Show previous scene");
    const carry = el("button", { type: "button", class: "w-btn w-small", disabled: !moves, title: moves ? "" : "They already stand where they did", onclick: () => {
      let n = 0;
      inScene((sc, p) => { n = carryOverPositions(p, sc.id); }, "Carry over positions");
      api.notify(n ? `${n === 1 ? "1 person stands" : `${n} people stand`} where they did in “${prev.scene.title}”. Undo puts them back.` : "They already stand where they did.");
    } }, "Carry over positions");
    return [box, el("div", { class: "w-row w-stage-prev" }, show, carry),
      st.showPrevious ? el("p", { class: "w-hint" }, `Dashed: where ${prev.shared.map(nm).join(" and ")} stood in “${prev.scene.title}”.`) : null];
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
      requestAnimationFrame(() => cards.get("stage")?.querySelector(`[data-token="${id}"]`)?.focus());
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
      el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); w.addDialogueLine(id); } }, `Add a line for ${q.name}`)));
    (pop.querySelector('[aria-pressed="true"]') || pop.querySelector("button"))?.focus();
  }
  /** The scene's background photo (chosen with "Use as background"), or null. */
  const backgroundPhoto = (s) => {
    const img = s.backgroundImage && s.board?.images.find((i) => i.id === s.backgroundImage);
    const a = img && api.project.assets?.[img.asset];
    return a ? { img, data: a.data } : null;
  };
  function settingArtHTML(s) {
    const photo = backgroundPhoto(s);
    if (photo) return `<img class="w-setting-photo" src="${photo.data}" alt="">`;
    const f = palette("bg" + s.id.replace(/\W/g, "").slice(-8));
    const kind = { village: "gate", forest: "forest", blank: "plain" }[s.background];
    const art = kind === "plain" ? `<rect width="200" height="110" fill="#fff"/>` : kind ? drawSetting(kind, 200, 110, f, s.id) : `<svg width="200" height="110" viewBox="0 0 800 480" preserveAspectRatio="xMidYMid slice"><g filter="url(#${f.id}-gray)">${scenery(s.background)}</g></svg>`;
    return `<svg viewBox="0 0 200 110" preserveAspectRatio="xMidYMid slice"><defs>${toneDefs(f.id)}</defs>${art}</svg>`;
  }
  function settingBody(s) {
    const sel = el("select", { "aria-label": "Setting" }, ...BACKGROUNDS.map((b) => el("option", { value: b, selected: b === s.background }, b)));
    sel.addEventListener("change", () => inScene((sc) => (sc.background = sel.value), "Change setting"));
    const lock = el("input", { type: "checkbox", checked: s.settingLocked === true });
    const use = el("p", { class: "w-hint w-setting-use", "aria-live": "polite" }, settingUse(s));
    // (a focused control keeps its card from rebuilding, so refresh the line here)
    lock.addEventListener("change", () => {
      inScene((sc) => { if (lock.checked) sc.settingLocked = true; else delete sc.settingLocked; }, lock.checked ? "Always use this setting" : "Let words pick the setting");
      if (scene()) use.textContent = settingUse(scene());
    });
    const photo = backgroundPhoto(s);
    const photoLine = photo ? el("p", { class: "w-hint w-setting-photo-use" },
      `Background photo: sent to OpenAI with this scene’s panels when drawn with AI. The built-in manga uses the ${s.background} drawing. `,
      el("button", { type: "button", class: "w-scene-link", onclick: () => inScene((sc) => { delete sc.backgroundImage; }, "Stop using the background photo") }, "Stop using the photo")) : null;
    return [el("div", { class: "w-setting-art" + (photo ? " photo" : ""), html: settingArtHTML(s), role: photo ? "img" : null, "aria-label": photo ? `Background photo: ${photo.img.caption || "uploaded image"}` : null }), photoLine, sel, use,
      el("label", { class: "w-check w-small-check" }, lock, " Always use this setting")];
  }
  /** What this scene's panels will really use as backdrop, and why (from the renderer). */
  function settingUse(s) {
    const p = api.project;
    const beats = chapterBeats(p).filter((b) => b.sceneId === s.id);
    if (!beats.length) return `Panels use: ${settingName(settingReason(s, "").setting)} (the Setting card).`;
    // per backdrop: how many panels, and each reason once
    const groups = new Map();
    const why = (r) => r.from === "setting" ? (s.settingLocked ? "always" : "the Setting card") : `“${r.context}” in the ${r.from === "text" ? "draft" : "Visual note"}`;
    for (const b of beats) {
      const r = settingReason(s, b.text || "");
      const g = groups.get(r.setting) || { n: 0, why: new Set() };
      g.n++;
      g.why.add(why(r));
      groups.set(r.setting, g);
    }
    const parts = [...groups].sort((a, b) => b[1].n - a[1].n).map(([k, g]) =>
      `${settingName(k)}${groups.size > 1 ? ` in ${g.n} panel${g.n > 1 ? "s" : ""}` : ""} (${[...g.why].join("; ")})`);
    return `Panels use: ${parts.join(", ")}.`;
  }
  function textBody(key, s, hint, rows = 3) {
    const ta = el("textarea", { class: "w-card-text", rows, maxlength: 4000, "data-field": key, placeholder: hint });
    ta.value = s[key] || "";
    ta.addEventListener("change", () => {
      const v = ta.value;
      inScene((sc) => (sc[key] = v.slice(0, 4000)), `Edit ${TITLES[key].toLowerCase()}`);
    });
    const out = [ta];
    if (key === "notes") out.push(...shotHelp(ta));
    if (key === "action") out.push(el("button", { type: "button", class: "w-btn w-small w-card-btn", onclick: () => { ta.blur(); writeIntoDraft(); } }, "Write into draft ↘"));
    return out;
  }
  /** Under the Visual note: what the renderer understood (live), and one-tap shots. */
  function shotHelp(ta) {
    const p = api.project;
    const name = (id) => p.personas.find((x) => x.id === id)?.name || "?";
    const seen = el("div", { class: "w-shots", "aria-live": "polite", "aria-label": "How the panels read this note" });
    const show = () => {
      const parts = explainShots(ta.value, p);
      seen.replaceChildren(...parts.map((x) => x.understood
        ? el("span", { class: "w-shot" }, `${x.text} → ${[x.kind ? SHOT_LABELS[x.kind] : "Shadow", x.kind && x.shadow ? "in shadow" : "", ...x.who.map(name)].filter(Boolean).join(" · ")}`)
        : el("span", { class: "w-shot off", title: "The panels ignore this. Try one of the shots below." }, `${x.text} — not understood`)));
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
  const dialogueToggle = () => el("button", { type: "button", class: "w-scene-link w-dlg-toggle", "aria-pressed": String(!!st.dialogueAsText), onclick: () => { st.dialogueAsText = !st.dialogueAsText; cards.get("dialogue")?.removeAttribute("data-sig"); render(); } }, st.dialogueAsText ? "Edit as rows" : "Edit as text");
  /** Open an empty row (saved once it has words) and focus it. */
  w.addDialogueLine = (speakerId) => {
    const s = scene();
    if (!s) return;
    st.dialogueAsText = false;
    st.newDialogue = { sceneId: s.id, speakerId: speakerId || "" };
    cards.get("dialogue")?.removeAttribute("data-sig");
    render();
    requestAnimationFrame(() => cards.get("dialogue")?.querySelector(".w-dlg-row.new .w-dlg-text")?.focus());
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
      text.addEventListener("change", () => inScene((sc, pp) => setDialogueRow(pp, sc.id, i, { text: text.value }), text.value.trim() ? "Edit dialogue line" : "Delete dialogue line"));
      text.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); text.blur(); } });
      const del = el("button", { type: "button", class: "w-x", "aria-label": `Delete line ${i + 1}`, onclick: () => inScene((sc, pp) => setDialogueRow(pp, sc.id, i, { text: "" }), "Delete dialogue line") }, "×");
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
      const save = () => {
        if (st.newDialogue !== fresh) return;
        st.newDialogue = null;
        if (text.value.trim()) inScene((sc, pp) => setDialogueRow(pp, sc.id, rows.length, { speakerId: pick.value, text: text.value }), "Add dialogue line");
        else { cards.get("dialogue")?.removeAttribute("data-sig"); render(); }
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
  // What a note or image does for the manga: only one pinned to a persona reaches the
  // panels (the AI prompts and reference picture); say so on the card.
  let beatsMemo = null;
  const sceneBeats = (s) => (beatsMemo ??= chapterBeats(api.project)).filter((b) => b.sceneId === s.id);
  function pinUse(s, item, isImage) {
    const link = item?.link;
    const kind = isImage ? "image" : kindOf(item);
    const use = isImage ? "persona" : CARD_USE[kind];
    const count = (fn) => sceneBeats(s).filter(fn).length;
    const panels = (n) => `${n} panel${n === 1 ? "" : "s"}`;
    if (isImage && s.backgroundImage === item.id) {
      const n = sceneBeats(s).length;
      return n ? `Background photo: sent to OpenAI with this scene’s ${panels(n)} when drawn with AI` : "Background photo: this scene has no panels yet";
    }
    if (use === "private") return "Private, not used in panels";
    if (use === "sfx") {
      if (!String(item.text || "").trim()) return "Write the sound to letter it in action panels";
      const n = count((b) => b.kind === "action");
      return n ? `Used in ${panels(n)}, lettered as the sound effect` : "No action panel in this scene yet";
    }
    if (use === "setting") {
      if (link && !(link.kind === "card" && link.id === "background")) return "Not used in panels: leave it unpinned or pin it to Setting";
      if (!String(item.text || "").trim()) return "Write the detail to use it in panels";
      const n = sceneBeats(s).length;
      return n ? `Used in ${panels(n)}, with the setting when drawn with AI` : "This scene has no panels yet";
    }
    if (!link) return "Private, not used in panels";
    if (link.kind !== "persona") return "Pinned to a card, not used in panels";
    const who = api.project.personas.find((q) => q.id === link.id)?.name || "?";
    if (!isImage && !String(item.text || "").trim()) return `Pinned to ${who}; write something to use it in panels`;
    const n = sceneBeats(s).filter((b) => (isImage ? b.cast[0] === link.id : b.cast.includes(link.id))).length;
    const what = isImage ? `as ${who}'s reference picture` : `with ${who}'s description`;
    return n ? `Used in ${n} panel${n === 1 ? "" : "s"}, ${what} when drawn with AI` : `Pinned to ${who}, who is in no panel of this scene yet`;
  }
  const useLine = (s, item, isImage) => el("p", { class: "w-hint w-pin-use" }, pinUse(s, item, isImage));
  function noteBody(n, s) {
    const kind = kindOf(n), m = KINDS[kind];
    const ta = el("textarea", { class: "w-card-text", rows: kind === "sfx" || kind === "link" ? 2 : 3, maxlength: 2000, placeholder: m.placeholder, "aria-label": m.label });
    ta.value = n.text;
    ta.addEventListener("change", () => inScene((s) => { const x = s.board?.notes.find((q) => q.id === n.id); if (x) x.text = ta.value.slice(0, 2000); }, `Edit ${m.label.toLowerCase()}`));
    if (kind !== "link") return [ta, useLine(s, n, false)];
    const url = el("input", { type: "url", class: "w-card-caption", value: n.url || "", maxlength: 2000, placeholder: "https://…", "aria-label": "Link address" });
    url.addEventListener("change", () => {
      const v = url.value.trim();
      if (v && !okUrl(v)) { api.notify("Use a web address that starts with http:// or https://."); return; }
      inScene((s) => { const x = s.board?.notes.find((q) => q.id === n.id); if (!x) return; if (v) x.url = v; else delete x.url; }, "Edit link");
    });
    const go = okUrl(n.url || "") ? el("a", { class: "w-scene-link", href: n.url, target: "_blank", rel: "noopener noreferrer" }, "Open ↗") : null;
    return [url, ta, el("div", { class: "w-row" }, go, useLine(s, n, false))];
  }
  /** A sticky card's ⋯ menu: keep a copy in the library. */
  function noteMenu(btn, n) {
    const r = btn.getBoundingClientRect();
    const next = NOTE_COLORS[(NOTE_COLORS.indexOf(n.color) + 1) % NOTE_COLORS.length];
    popover(r.left + r.width / 2, r.bottom, el("div", { class: "w-ghost-menu" },
      el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover();
        inScene((sc) => { const x = sc.board.notes.find((q) => q.id === n.id); if (x) x.color = NOTE_COLORS[(NOTE_COLORS.indexOf(x.color) + 1) % NOTE_COLORS.length]; }, "Recolour note");
      } }, el("span", { class: "w-note-color", "aria-hidden": "true", style: { background: NOTE_FILL[next], display: "inline-block", verticalAlign: "middle", marginRight: "6px" } }), "Change colour"),
      el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover();
        let ok = true;
        api.commit(() => { try { saveToLibrary(api.project, n); } catch (err) { ok = false; api.notify(err.message); } }, null, "Save to library");
        if (ok) api.notify(`Saved to the library. Add a copy to any scene from + Add.`);
        renderDrawer();
      } }, "Save to library")));
    popoverFocus();
  }
  const popoverFocus = () => requestAnimationFrame(() => document.querySelector(".w-popover button")?.focus());
  function imageBody(img, s) {
    const asset = api.project.assets?.[img.asset];
    const cap = el("input", { class: "w-card-caption", value: img.caption || "", maxlength: 300, placeholder: "Caption", "aria-label": "Image caption" });
    cap.addEventListener("change", () => inScene((s) => { const x = s.board?.images.find((q) => q.id === img.id); if (x) x.caption = cap.value.slice(0, 300); }, "Edit caption"));
    // the only way a photo becomes the setting sent to OpenAI: an explicit choice
    const isBg = s.backgroundImage === img.id;
    const bg = asset ? el("button", { type: "button", class: "w-btn w-small w-bg-toggle" + (isBg ? " on" : ""), "aria-pressed": String(isBg),
      title: isBg ? "Stop sending this photo as the scene’s background" : "Send this photo to OpenAI as the place where this scene happens, redrawn as manga",
      onclick: () => inScene((sc) => { if (sc.backgroundImage === img.id) delete sc.backgroundImage; else sc.backgroundImage = img.id; }, isBg ? "Stop using the background photo" : "Use as background") },
      isBg ? "✓ Background photo" : "Use as background") : null;
    return [asset ? el("img", { src: asset.data, alt: img.caption || "Reference image", draggable: "false" }) : el("p", { class: "w-hint" }, "Image missing"), cap, bg, useLine(s, img, true)];
  }

  function headActions(key, s) {
    if (key.startsWith("note:")) {
      const n = s.board.notes.find((x) => "note:" + x.id === key);
      return [
        pinButton(key, n.link),
        el("button", { type: "button", class: "w-icon-btn w-card-menu", "aria-label": `${KINDS[kindOf(n)].label} options`, title: "Options", onclick: (e) => noteMenu(e.currentTarget, n) }, "⋯"),
        el("button", { type: "button", class: "w-x", "aria-label": `Delete ${KINDS[kindOf(n)].label.toLowerCase()}`, onclick: () => inScene((sc) => { sc.board.notes = sc.board.notes.filter((q) => q.id !== n.id); for (const q of [...sc.board.notes, ...sc.board.images]) if (q.link?.kind === "note" && q.link.id === n.id) q.link = null; }, "Delete note") }, "×"),
      ];
    }
    if (key.startsWith("img:")) {
      const id = key.slice(4);
      const img = s.board.images.find((x) => x.id === id);
      return [pinButton(key, img?.link),
        el("button", { type: "button", class: "w-x", "aria-label": "Remove image", onclick: () => inScene((sc) => {
          sc.board.images = sc.board.images.filter((q) => q.id !== id);
          if (sc.backgroundImage === id) delete sc.backgroundImage;
          for (const q of [...sc.board.notes, ...sc.board.images]) if (q.link?.kind === "card" && q.link.id === key) q.link = null;
        }, "Remove image") }, "×")];
    }
    return [];
  }

  // ---------------------------------------------------------------- render
  function specs(s) {
    const b = s.board || { notes: [], images: [], pos: {} };
    const out = [
      ...BOARD_CARDS.map((k) => ({ key: k, pos: cardPos(s, k) })),
      ...b.images.map((i) => ({ key: "img:" + i.id, pos: [i.x, i.y], item: i })),
      ...b.notes.map((n) => ({ key: "note:" + n.id, pos: [n.x, n.y], item: n })),
    ];
    return out;
  }
  function signature(spec, s, net) {
    const p = api.project;
    const k = spec.key;
    if (k === "cast") return JSON.stringify([s.cast, net.id, net.personaIds, net.relations.map((r) => [r.from, r.to, r.label]), s.cast.map((id) => { const q = p.personas.find((x) => x.id === id); return q && [q.name, q.hair, q.color, q.description]; })]);
    if (k === "stage") { const prev = previousStage(p, s.id); return JSON.stringify([s.cast, s.placements, s.cast.map((id) => p.personas.find((x) => x.id === id)?.name), s.expressions || null, s.background, s.backgroundImage || null, !!st.showPrevious, prev && [prev.scene.title, prev.places]]); }
    if (k === "background") return JSON.stringify([s.background, s.settingLocked === true, s.notes, s.draft, s.backgroundImage || null, !!backgroundPhoto(s)]);
    if (k === "notes") return JSON.stringify([s.notes || "", p.personas.map((q) => q.name)]);
    if (k === "dialogue") return JSON.stringify([s.dialogue || "", !!st.dialogueAsText, st.newDialogue?.sceneId === s.id, s.cast, p.personas.map((q) => [q.id, q.name])]);
    if (k === "action") return s[k] || "";
    if (k.startsWith("note:")) { const { x, y, ...rest } = spec.item; return JSON.stringify([rest, pinUse(s, spec.item, false)]); }
    return JSON.stringify([spec.item.asset, spec.item.caption, !!p.assets?.[spec.item.asset], spec.item.link || null, s.backgroundImage === spec.item.id, pinUse(s, spec.item, true)]);
  }
  function buildCard(spec, s, net) {
    const k = spec.key;
    const kind = k.startsWith("note:") ? "note" : k.startsWith("img:") ? "image" : k;
    const head = el("div", { class: "w-card-head", "data-handle": k },
      kind === "note"
        ? el("span", { class: "w-card-title", title: KINDS[kindOf(spec.item)].label }, el("span", { "aria-hidden": "true" }, KINDS[kindOf(spec.item)].icon + " "), KINDS[kindOf(spec.item)].label)
        : el("span", { class: "w-card-title" }, kind === "image" ? "Image" : TITLES[k]),
      ...headActions(k, s));
    let body;
    if (k === "cast") body = castBody(s, net);
    else if (k === "stage") body = stageBody(s);
    else if (k === "background") body = settingBody(s);
    else if (k === "action") body = textBody("action", s, "What happens in this scene?", 4);
    else if (k === "dialogue") body = st.dialogueAsText ? [...textBody("dialogue", s, "One line per balloon, e.g. B: Let’s go.", 3), dialogueToggle()] : dialogueBody(s);
    else if (k === "notes") body = textBody("notes", s, "A shot or a detail for the panels, e.g. close-up of hands", 2);
    else if (kind === "note") body = [spec.item.fromLibrary ? el("span", { class: "w-lib-tag" }, "From library") : null, ...noteBody(spec.item, s)];
    else body = imageBody(spec.item, s);
    const card = el("div", { class: `w-card k-${kind}${kind === "note" ? " nk-" + kindOf(spec.item) : ""}`, "data-ckey": k }, head, el("div", { class: "w-card-body" }, ...body));
    if (kind === "note") { card.style.background = NOTE_FILL[spec.item.color] || NOTE_FILL.yellow; card.style.transform = `rotate(${tilt(spec.item.id)}deg)`; }
    if (kind === "image") card.style.transform = `rotate(${tilt(spec.item.id) * 1.5}deg)`;
    return card;
  }
  function render() {
    beatsMemo = null;
    const p = api.project;
    const s = scene();
    empty.hidden = !!s;
    scroll.hidden = !s;
    area.hidden = !s;
    tools.hidden = !s;
    title.hidden = badge.hidden = menuBtn.hidden = !s;
    if (!s) { cards.forEach((c) => c.remove()); cards.clear(); foot.firstChild.textContent = ""; return; }
    const net = activeNet(p, s.start);
    if (document.activeElement !== title) title.value = s.title;
    badge.replaceChildren(el("span", { class: "w-diamond-mini" }, "◆"), el("strong", {}, netName(p, net)), el("span", {}, ` · t ${s.start}–${round1(sceneEnd(s))}`));
    foot.firstChild.textContent = `Stick anything that belongs to this scene on the board. Personas and relations come from ${netName(p, net)}, not from a prompt; What happens, Dialogue and Visual note feed the draft and the manga.`;
    focusBtn.setAttribute("aria-pressed", String(!!st.focus));
    focusBtn.setAttribute("aria-label", st.focus ? "Leave focus: show the draft and timeline again" : "Focus on the stager");
    focusBtn.textContent = st.focus ? "⤡" : "⤢";
    sketchBtn.classList.toggle("w-primary", !!st.sketching);
    sketchBtn.setAttribute("aria-pressed", String(!!st.sketching));
    clearBtn.disabled = !s.strokes.length;
    clearBtn.hidden = !st.sketching;
    if (st.linkFrom && !itemOf(s, st.linkFrom)) st.linkFrom = null;
    banner.hidden = !st.linkFrom;
    if (st.linkFrom) banner.replaceChildren(...linkBanner(s));
    // board size: at least a sheet the six cards fit on; scroll for the rest
    const W = Math.max(560, scroll.clientWidth);
    const H = Math.max(760, scroll.clientHeight);
    Object.assign(board.style, { width: W + "px", height: H + "px" });
    const cw = cardWidth(W);
    const sceneKey = s.id;
    if (board.dataset.scene !== sceneKey) { cards.forEach((c) => c.remove()); cards.clear(); board.dataset.scene = sceneKey; scroll.scrollTo(0, 0); }
    const want = specs(s);
    const keep = new Set(want.map((x) => x.key));
    for (const [k, c] of cards) if (!keep.has(k)) { c.remove(); cards.delete(k); }
    for (const spec of want) {
      let c = cards.get(spec.key);
      const sig = signature(spec, s, net);
      // rebuild a card only when what it shows changed, and never under the caret
      const typing = c && c.contains(document.activeElement) && document.activeElement.matches("textarea, input, select");
      if (!c || (c.dataset.sig !== sig && !typing)) {
        const fresh = buildCard(spec, s, net);
        fresh.dataset.sig = sig;
        if (c) c.replaceWith(fresh); else board.appendChild(fresh);
        c = fresh;
        cards.set(spec.key, c);
      }
      Object.assign(c.style, { left: spec.pos[0] + "%", top: spec.pos[1] + "%", width: (spec.key.startsWith("img:") ? cw * 0.95 : cw) + "px" });
      c.classList.toggle("link-source", !!st.linkFrom && spec.key === st.linkFrom);
    }
    board.prepend(links);
    board.appendChild(sketch);
    board.classList.toggle("sketching", !!st.sketching);
    board.classList.toggle("linking", !!st.linkFrom);
    drawSketch(s);
    requestAnimationFrame(drawLinks);
    renderDrawer();
  }

  function cardWidth(W) { return Math.round(Math.max(160, Math.min(240, W * 0.3))); }

  // ---------------------------------------------------------------- pins
  function centerOf(node) {
    const b = board.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    return { x: r.left - b.left + r.width / 2, y: r.top - b.top + Math.min(14, r.height / 2) };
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
      const to = n.link.kind === "persona" ? board.querySelector(`[data-persona="${CSS.escape(n.link.id)}"]`) : cards.get((n.link.kind === "note" ? "note:" : "") + n.link.id);
      if (!from || !to) continue;
      const a = centerOf(from), b = centerOf(to);
      const sag = Math.min(80, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
      links.append(
        svg("path", { d: `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + sag} ${b.x} ${b.y}`, class: "w-string" }),
        svg("circle", { cx: a.x, cy: a.y, r: 5, class: "w-pinhead" }),
        svg("circle", { cx: b.x, cy: b.y, r: 5, class: "w-pinhead" }));
    }
    // the background photo hangs from the Setting card, like a pin
    const bgCard = s.backgroundImage && cards.get("img:" + s.backgroundImage), setCard = cards.get("background");
    const bgItem = s.backgroundImage && s.board.images.find((i) => i.id === s.backgroundImage);
    if (bgCard && setCard && !(bgItem?.link?.kind === "card" && bgItem.link.id === "background")) {
      const a = centerOf(bgCard), b = centerOf(setCard);
      const sag = Math.min(80, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
      links.append(svg("path", { d: `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + sag} ${b.x} ${b.y}`, class: "w-string bg" }),
        svg("circle", { cx: a.x, cy: a.y, r: 5, class: "w-pinhead" }), svg("circle", { cx: b.x, cy: b.y, r: 5, class: "w-pinhead" }));
    }
    if (pinDrag?.moved) {
      // the string being pulled from a 📌 to the pointer
      const a = centerOf(pinDrag.card), b = pinDrag.at;
      links.append(svg("path", { d: `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 + 20} ${b.x} ${b.y}`, class: "w-string pulling" }),
        svg("circle", { cx: a.x, cy: a.y, r: 5, class: "w-pinhead" }), svg("circle", { cx: b.x, cy: b.y, r: 6, class: "w-pinhead" }));
    }
  }

  // ---------------------------------------------------------------- pinning without a mode
  // Drag from 📌 to a persona or card and let go to pin there; let go anywhere
  // else and nothing happens. A tap on 📌 (or Enter) starts tap-then-tap pinning,
  // with a list of targets for the keyboard; Escape or a tap elsewhere cancels.
  const itemOf = (s, key) => key.startsWith("note:") ? s.board?.notes.find((q) => "note:" + q.id === key) : s.board?.images.find((q) => "img:" + q.id === key);
  const targetLink = (fromKey, node) => {
    const persona = node?.closest?.("[data-persona]");
    if (persona) return { kind: "persona", id: persona.dataset.persona };
    const k = node?.closest?.("[data-ckey]")?.dataset.ckey;
    if (!k || k === fromKey) return null;
    return k.startsWith("note:") ? { kind: "note", id: k.slice(5) } : { kind: "card", id: k };
  };
  function pin(fromKey, link) {
    inScene((sc) => { const x = itemOf(sc, fromKey); if (x) x.link = link; }, fromKey.startsWith("img:") ? "Pin image" : "Pin note");
  }
  function cancelPin() {
    if (!st.linkFrom) return;
    st.linkFrom = null;
    render();
    api.notify("Pin cancelled.");
  }
  let pinDrag = null, pinDragged = false;
  function pinButton(key, linked) {
    const what = key.startsWith("img:") ? "image" : "note";
    const b = el("button", { type: "button", class: "w-icon-btn w-pin" + (linked ? " on" : ""), "data-pin": key,
      title: linked ? "Unpin" : "Drag to a persona or card to pin it there, or tap, then tap the target",
      "aria-label": linked ? `Unpin ${what}` : `Pin ${what}` }, "📌");
    b.addEventListener("click", () => {
      if (pinDragged) { pinDragged = false; return; }
      if (linked) { inScene((sc) => { const x = itemOf(sc, key); if (x) x.link = null; }, `Unpin ${what}`); return; }
      st.linkFrom = st.linkFrom === key ? null : key;
      render();
      if (st.linkFrom) requestAnimationFrame(() => banner.querySelector("select")?.focus());
    });
    if (linked) return b;
    b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      b.setPointerCapture(e.pointerId);
      pinDrag = { key, card: b.closest("[data-ckey]"), sx: e.clientX, sy: e.clientY, moved: false, at: null };
    });
    b.addEventListener("pointermove", (e) => {
      if (!pinDrag) return;
      if (!pinDrag.moved && Math.hypot(e.clientX - pinDrag.sx, e.clientY - pinDrag.sy) < 6) return;
      pinDrag.moved = true;
      const r = board.getBoundingClientRect();
      pinDrag.at = { x: e.clientX - r.left, y: e.clientY - r.top };
      board.classList.add("pin-pulling");
      drawLinks();
    });
    const end = (e) => {
      const d = pinDrag;
      pinDrag = null;
      board.classList.remove("pin-pulling");
      if (!d?.moved) return;
      pinDragged = true; // the click that follows is not a tap
      setTimeout(() => { pinDragged = false; }, 0);
      const link = e.type === "pointerup" ? targetLink(d.key, document.elementFromPoint(e.clientX, e.clientY)) : null;
      if (link) pin(d.key, link); else drawLinks();
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", end);
    return b;
  }
  function linkBanner(s) {
    const p = api.project;
    const from = st.linkFrom;
    const options = [
      ...s.cast.map((id) => [`persona:${id}`, `Persona: ${p.personas.find((x) => x.id === id)?.name || "?"}`]),
      ...BOARD_CARDS.map((k) => [`card:${k}`, `Card: ${TITLES[k]}`]),
      ...(s.board?.notes || []).map((n, i) => [n, i]).filter(([n]) => "note:" + n.id !== from).map(([n, i]) => [`note:${n.id}`, `${KINDS[kindOf(n)].label} ${i + 1}: ${(n.text || n.url || "").slice(0, 24) || "(empty)"}`]),
      ...(s.board?.images || []).filter((n) => "img:" + n.id !== from).map((n, i) => [`card:img:${n.id}`, `Image ${i + 1}: ${n.caption.slice(0, 24) || "(no caption)"}`]),
    ];
    const sel = el("select", { "aria-label": "Pin to" }, ...options.map(([v, t]) => el("option", { value: v }, t)));
    const go = () => {
      const [kind, ...rest] = sel.value.split(":");
      st.linkFrom = null;
      pin(from, { kind, id: rest.join(":") });
    };
    sel.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } if (e.key === "Escape") cancelPin(); });
    return [el("span", {}, `Tap a persona or a card to pin this ${from.startsWith("img:") ? "image" : "note"} to it, or choose:`),
      el("span", { class: "w-row" }, sel,
        el("button", { type: "button", class: "w-btn w-small w-primary", onclick: go }, "Pin"),
        el("button", { type: "button", class: "w-btn w-small", onclick: cancelPin }, "Cancel"))];
  }

  // ---------------------------------------------------------------- the + Add drawer
  // Tap (or Enter) on a kind adds one in view; drag it onto the board to drop it
  // where you let go. Pointer events, so touch and pen work the same as a mouse.
  function toggleDrawer(open = drawer.hidden) {
    drawer.hidden = !open;
    st.drawerOpen = open;
    addBtn.setAttribute("aria-expanded", String(open));
    addBtn.classList.toggle("w-primary", open);
    if (open) { renderDrawer(); requestAnimationFrame(() => drawer.querySelector(".w-drawer-item")?.focus()); }
    else if (drawer.contains(document.activeElement)) addBtn.focus();
  }
  drawer.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); toggleDrawer(false); } });
  /** Board percent for a point on screen, so the card's corner lands a little up-left of it. */
  function spotAt(clientX, clientY) {
    const r = board.getBoundingClientRect();
    return { x: round1(Math.min(95, Math.max(0, ((clientX - r.left - 24) / r.width) * 100))), y: round1(Math.min(95, Math.max(0, ((clientY - r.top - 14) / r.height) * 100))) };
  }
  const overBoard = (x, y) => { const r = scroll.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
  function draggable(btn, label, drop) {
    let start = null, ghost = null, dragged = false;
    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      start = [e.clientX, e.clientY];
      dragged = false;
      btn.setPointerCapture(e.pointerId);
    });
    btn.addEventListener("pointermove", (e) => {
      if (!start) return;
      if (!ghost && Math.hypot(e.clientX - start[0], e.clientY - start[1]) < 6) return;
      if (!ghost) { ghost = el("div", { class: "w-drag-ghost", "aria-hidden": "true" }, label); document.body.appendChild(ghost); dragged = true; }
      Object.assign(ghost.style, { left: e.clientX + "px", top: e.clientY + "px" });
      ghost.classList.toggle("ok", overBoard(e.clientX, e.clientY));
    });
    const end = (e) => {
      if (!start) return;
      start = null;
      if (!ghost) return;
      ghost.remove(); ghost = null;
      if (e.type === "pointerup" && overBoard(e.clientX, e.clientY)) drop(spotAt(e.clientX, e.clientY));
    };
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointercancel", end);
    // a drag is not also a tap
    btn.addEventListener("click", (e) => { if (dragged) { e.preventDefault(); e.stopImmediatePropagation(); dragged = false; } }, true);
  }
  function renderDrawer() {
    if (drawer.hidden) return;
    const p = api.project;
    const items = Object.entries(KINDS).map(([k, m]) => {
      const b = el("button", { type: "button", class: "w-drawer-item", "aria-label": `Add ${m.label.toLowerCase()}: ${m.hint}`, onclick: () => addKind(k) },
        el("span", { class: "w-drawer-icon", "aria-hidden": "true" }, m.icon),
        el("span", { class: "w-drawer-text" }, el("strong", {}, m.label), el("small", {}, m.hint)));
      draggable(b, `${m.icon} ${m.label}`, (spot) => addKind(k, spot));
      return b;
    });
    const lib = p.library || [];
    const libItems = lib.map((x) => {
      const m = KINDS[x.kind] || KINDS.note;
      const what = (x.kind === "link" && x.url) || x.text || "(empty)";
      const b = el("button", { type: "button", class: "w-drawer-item w-lib-item", "aria-label": `Add a copy of ${m.label.toLowerCase()} “${what.slice(0, 60)}”`, onclick: () => addLibraryItem(x.id) },
        el("span", { class: "w-drawer-icon", "aria-hidden": "true" }, m.icon),
        el("span", { class: "w-drawer-text" }, el("strong", {}, m.label), el("small", {}, what.slice(0, 80))));
      draggable(b, `${m.icon} ${what.slice(0, 24)}`, (spot) => addLibraryItem(x.id, spot));
      const rm = el("button", { type: "button", class: "w-x", "aria-label": `Remove “${what.slice(0, 40)}” from the library`, onclick: () => {
        api.commit(() => { api.project.library = (api.project.library || []).filter((q) => q.id !== x.id); if (!api.project.library.length) delete api.project.library; }, null, "Remove from library");
        renderDrawer();
      } }, "×");
      return el("div", { class: "w-lib-row" }, b, rm);
    });
    drawer.replaceChildren(
      el("div", { class: "w-drawer-head" }, el("span", { class: "w-h4" }, "Add to the board"),
        el("button", { type: "button", class: "w-x", "aria-label": "Close the add drawer", onclick: () => toggleDrawer(false) }, "×")),
      el("p", { class: "w-hint" }, "Tap to add in view, or drag onto the board."),
      el("div", { class: "w-drawer-list", role: "group", "aria-label": "Kinds" }, ...items),
      el("div", { class: "w-drawer-head" }, el("span", { class: "w-h4" }, `Library (${lib.length})`)),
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
    const assets = [];
    let unreadable = 0, notImages = 0;
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) { notImages++; continue; }
      try { assets.push(await readArtwork(file)); } catch { unreadable++; }
    }
    let res = { added: 0, skipped: 0 };
    if (assets.length || texts.length) inScene((sc, p) => { res = addDropped(p, sc, { texts, assets }, spot || visibleSpot()); }, label);
    const parts = [];
    if (res.added) parts.push(`Added ${res.added} to the board.`);
    if (res.skipped) parts.push(`${res.skipped} skipped: the board is full (up to 20 images and 60 cards; the story keeps up to 120 pictures).`);
    if (unreadable) parts.push(`${unreadable} image${unreadable === 1 ? "" : "s"} could not be read (PNG, JPEG or WebP under 15 MB).`);
    if (notImages) parts.push("Only images and text can be added.");
    if (parts.length) api.notify(parts.join(" "));
  }
  // tapping empty board focuses it, so paste has somewhere to go
  scroll.addEventListener("pointerdown", (e) => { if (!e.target.closest("[data-ckey], button, input, textarea, select, a")) scroll.focus({ preventScroll: true }); });
  const onPaste = (e) => {
    if (!root.isConnected || st.leftMode !== "stager" || !scene()) return;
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
    putOnBoard({ files, texts }, spotAt(e.clientX, e.clientY), "Drop on board");
  });

  // ---------------------------------------------------------------- sketch
  function drawSketch(s) {
    sketch.replaceChildren(...s.strokes.map((st2) => svg("polyline", { points: st2.map((pt) => pt.join(",")).join(" "), class: "w-stroke" })));
  }
  let stroke = null;
  function startStroke(e) {
    e.preventDefault();
    sketch.setPointerCapture(e.pointerId);
    stroke = { pts: [], el: svg("polyline", { class: "w-stroke" }) };
    sketch.appendChild(stroke.el);
    addPoint(e);
  }
  sketch.addEventListener("pointerdown", (e) => { if (st.sketching) startStroke(e); });
  function addPoint(e) {
    const r = board.getBoundingClientRect();
    const pt = [round1(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))), round1(Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)))];
    const last = stroke.pts.at(-1);
    if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 0.25) stroke.pts.push(pt);
    stroke.el.setAttribute("points", stroke.pts.map((q) => q.join(",")).join(" "));
  }
  sketch.addEventListener("pointermove", (e) => { if (stroke && stroke.pts.length < 3000) addPoint(e); });
  sketch.addEventListener("pointercancel", () => { stroke?.el.remove(); stroke = null; });
  sketch.addEventListener("pointerup", () => {
    if (!stroke) return;
    const pts = stroke.pts;
    stroke = null;
    if (pts.length > 1) inScene((s) => { if (s.strokes.length < 300) s.strokes.push(pts); }, "Sketch");
  });

  // ---------------------------------------------------------------- dragging cards, pinning
  let drag = null;
  board.addEventListener("pointerdown", (e) => {
    if (st.sketching) return;
    if (st.linkFrom) {
      if (e.target.closest(`[data-pin="${CSS.escape(st.linkFrom)}"]`)) return; // its own 📌 toggles
      const from = st.linkFrom;
      const link = targetLink(from, e.target);
      e.preventDefault();
      if (link) { st.linkFrom = null; pin(from, link); } else cancelPin();
      return;
    }
    // A stylus draws on empty board without switching to Sketch; fingers and the
    // mouse keep scrolling and dragging. Never on a card, button or field.
    if (e.pointerType === "pen" && !e.target.closest("[data-ckey],button,input,select,textarea,a")) { startStroke(e); return; }
    const handle = e.target.closest("[data-handle]");
    if (!handle || e.target.closest("button,input,select,textarea")) return;
    const card = handle.closest("[data-ckey]");
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const W = board.clientWidth, H = board.clientHeight;
    drag = { key: card.dataset.ckey, card, handle, sx: e.clientX, sy: e.clientY, x0: parseFloat(card.style.left), y0: parseFloat(card.style.top), W, H, moved: false };
    card.classList.add("dragging");
  });
  board.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = ((e.clientX - drag.sx) / drag.W) * 100, dy = ((e.clientY - drag.sy) / drag.H) * 100;
    if (Math.abs(dx) + Math.abs(dy) > 0.3) drag.moved = true;
    drag.x = round1(Math.min(95, Math.max(0, drag.x0 + dx)));
    drag.y = round1(Math.min(95, Math.max(0, drag.y0 + dy)));
    drag.card.style.left = drag.x + "%";
    drag.card.style.top = drag.y + "%";
    drawLinks();
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.card.classList.remove("dragging");
    if (!d.moved) return;
    inScene((s) => {
      const b = ensureBoard(s);
      if (BOARD_CARDS.includes(d.key)) b.pos[d.key] = [d.x, d.y];
      else if (d.key.startsWith("note:")) { const n = b.notes.find((q) => "note:" + q.id === d.key); if (n) { n.x = d.x; n.y = d.y; } }
      else if (d.key.startsWith("img:")) { const n = b.images.find((q) => "img:" + q.id === d.key); if (n) { n.x = d.x; n.y = d.y; } }
    }, "Move card");
  };
  board.addEventListener("pointerup", endDrag);
  board.addEventListener("pointercancel", endDrag);

  // ---------------------------------------------------------------- personas
  function addPersona(id) {
    inScene((s, p) => {
      if (!activeNet(p, s.start).personaIds.includes(id) || s.cast.includes(id)) return;
      s.cast.push(id);
      if (!s.placements.some((v) => v.id === id)) s.placements.push({ id, x: Math.min(90, 20 + s.cast.length * 22), y: 50, scale: 1 });
    }, "Add persona to scene");
  }
  function removePersona(id) {
    inScene((s) => {
      s.cast = s.cast.filter((x) => x !== id);
      s.placements = s.placements.filter((v) => v.id !== id);
      if (s.expressions) { delete s.expressions[id]; if (!Object.keys(s.expressions).length) delete s.expressions; }
      for (const panel of s.panels) { if (panel.cast) panel.cast = panel.cast.filter((x) => x !== id); if (panel.focus === id) panel.focus = s.cast[0] || ""; }
      for (const n of [...(s.board?.notes || []), ...(s.board?.images || [])]) if (n.link?.kind === "persona" && n.link.id === id) n.link = null;
    }, "Remove persona from scene");
  }

  const resize = new ResizeObserver(() => { if (st.leftMode === "stager" && !root.contains(document.activeElement)) render(); });
  resize.observe(scroll);
  const onEscape = (e) => { if (e.key === "Escape" && st.linkFrom && root.isConnected) cancelPin(); };
  document.addEventListener("keydown", onEscape);
  return { el: root, render, destroy: () => { resize.disconnect(); document.removeEventListener("keydown", onEscape); document.removeEventListener("paste", onPaste); } };
}
