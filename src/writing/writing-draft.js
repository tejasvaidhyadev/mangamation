// The chapter draft (Figure 1, right): every scene's text in story order, with
// suggested sentences (teal, Accept / Reject) and author text that is not yet in
// the graph (yellow), Notes for the current scene, and Update graph from text.
// The Manga tab draws the chapter draft as manga pages, always up to date: there is
// no build step, and a status line says what Sync has not reconciled yet.

import { el, icon, ICONS, caretOffset, setCaret, popover, closePopover } from "./writing-dom.js";
import { activeNet } from "../model.js";
import { renderPages, renderCover } from "./manga-render.js";
import { fitMangaPages } from "./manga-fit.js";
import { createBook } from "./manga-book.js";
import { openMangaDownload } from "./manga-download.js";
import { mangaArtworkStatus, mangaRenderKey } from "./manga-status.js";
import { restoreMangaPanels } from "./manga-panels.js";
import { dialogueLines, sentences } from "./writing-model.js";
import { mangaStatus } from "./writing-sync.js";
import { paragraphs, joinParagraphs, paragraphStatus, paragraphKey, scenesByTime, sceneEnd, netName, round1 } from "./writing-model.js";

export function createDraft(w) {
  const { api, st, act } = w;
  const { tabs, select: selectWorkspace } = w.workspaceTabs("writing");
  const focusButton = el("button", { type: "button", class: "w-btn w-small w-doc-focus",
    title: "Hide the graph and timeline", onclick: () => act.toggleDocumentFocus() }, "Focus");
  const header = el("div", { class: "w-doc-header" }, tabs, focusButton);
  const title = el("h2", { class: "w-doc-title" });
  const list = el("div", { class: "w-draft", "aria-label": "Chapter draft" });
  const notesHead = el("button", { type: "button", class: "w-notes-head", "aria-expanded": "false",
    "aria-controls": "scene-notes", onclick: () => {
      fields.hidden = !fields.hidden;
      notesHead.setAttribute("aria-expanded", String(!fields.hidden));
      notesSplit.hidden = fields.hidden;
      foot.classList.toggle("collapsed", fields.hidden);
    } });
  const dialogue = el("textarea", { class: "w-note-input", rows: 1, maxlength: 4000, placeholder: "Who says what?", "aria-label": "Dialogue" });
  const visual = el("textarea", { class: "w-note-input", rows: 1, maxlength: 4000, placeholder: "Framing, details, mood — e.g. Mood: quiet.", "aria-label": "Visual note" });
  const fields = el("div", { id: "scene-notes", hidden: true },
    el("label", { class: "w-note" }, el("span", {}, "Dialogue:"), dialogue),
    el("label", { class: "w-note" }, el("span", {}, "Visual note:"), visual));
  const foot = el("div", { class: "w-doc-foot collapsed" },
    el("div", { class: "w-notes-heading" }, notesHead), fields);
  const notesSplit = el("div", { class: "w-nsplit", hidden: true }, el("span", { class: "w-grip" }));
  const scroller = el("div", { class: "w-doc-scroll" }, title, list);
  const writingPane = el("div", { class: "w-doc-pane", id: "workspace-writing" }, scroller, notesSplit, foot);
  const mangaPane = el("div", { class: "w-doc-pane w-manga", id: "workspace-manga", hidden: true });
  const root = el("section", { class: "w-doc" }, header, writingPane, mangaPane);

  // ---------------------------------------------------------------- notes
  const autosize = (t) => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
  function sizeNotes() {
    if (!fields.clientWidth) return;
    autosize(dialogue);
    autosize(visual);
  }
  const notesResize = new ResizeObserver(sizeNotes);
  notesResize.observe(fields);
  for (const [input, key, label] of [[dialogue, "dialogue", "Edit dialogue"], [visual, "notes", "Edit visual note"]]) {
    input.addEventListener("input", () => autosize(input));
    input.addEventListener("change", () => {
      const s = w.rightScene();
      if (!s || s[key] === input.value) return;
      const id = s.id;
      api.commit(() => { const q = api.project.scenes.find((x) => x.id === id); if (q) q[key] = input.value.slice(0, 4000); }, null, label);
    });
  }

  // ---------------------------------------------------------------- draft editing
  let gesture = null; // { before, sceneId }
  const sceneTexts = (sceneId) =>
    [...list.querySelectorAll(`[data-w-scene-para="${sceneId}"] > .w-para-text`)].map((n) => n.textContent.trim());
  function syncFromDom(sceneId) {
    const s = api.project.scenes.find((x) => x.id === sceneId);
    if (!s) return;
    s.draft = joinParagraphs(sceneTexts(sceneId));
    api.changed?.();
    const base = new Set(paragraphs(s.sync?.draft || "").map(paragraphKey));
    for (const node of list.querySelectorAll(`[data-w-scene-para="${sceneId}"]`)) {
      const t = node.querySelector(".w-para-text").textContent.trim();
      const unsynced = t && !base.has(paragraphKey(t));
      node.classList.toggle("unsynced", !!unsynced);
      node.classList.toggle("synced", !unsynced);
      node.querySelector(".w-para-meta")?.toggleAttribute("hidden", !unsynced);
    }
    w.refreshCounts();
  }
  list.addEventListener("focusin", (e) => {
    // Writing in a scene selects it for Notes and Open scene.
    const at = e.target.closest("[data-w-scene-para],[data-w-new]");
    if (at) w.setRightScene(at.dataset.wScenePara || at.dataset.wNew);
    const para = e.target.closest("[data-w-scene-para]");
    if (para && !gesture) gesture = { before: api.snapshot(), sceneId: para.dataset.wScenePara };
  });
  list.addEventListener("focusout", (e) => {
    const para = e.target.closest("[data-w-scene-para],[data-w-new]");
    if (!para || !gesture) return;
    const g = gesture;
    // defer so a click into the next paragraph keeps its focus
    setTimeout(() => {
      if (list.contains(document.activeElement) && document.activeElement.closest("[data-w-scene-para]")?.dataset.wScenePara === g.sceneId) return;
      if (gesture !== g) return;
      gesture = null;
      if (!api.record(g.before, "Edit draft")) w.refresh();
    }, 0);
  });
  list.addEventListener("input", (e) => {
    const para = e.target.closest("[data-w-scene-para]");
    if (para) { syncFromDom(para.dataset.wScenePara); return; }
    const fresh = e.target.closest("[data-w-new]");
    if (fresh && fresh.textContent.trim()) {
      const sceneId = fresh.dataset.wNew;
      const before = gesture?.before || api.snapshot();
      const text = fresh.textContent.trim();
      gesture = null;
      const s = api.project.scenes.find((x) => x.id === sceneId);
      if (!s) return;
      s.draft = joinParagraphs([...paragraphs(s.draft), text]);
      st.focusKey = { key: `p:${sceneId}:${paragraphs(s.draft).length - 1}`, offset: null };
      fresh.textContent = "";
      api.record(before, "Write in draft");
      gesture = { before: api.snapshot(), sceneId };
    }
  });
  list.addEventListener("focusin", (e) => {
    const fresh = e.target.closest("[data-w-new]");
    if (fresh && !gesture) gesture = { before: api.snapshot(), sceneId: fresh.dataset.wNew };
  });
  list.addEventListener("paste", (e) => {
    if (!e.target.closest("[contenteditable]")) return;
    e.preventDefault();
    document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " "));
  });
  list.addEventListener("keydown", (e) => {
    const para = e.target.closest("[data-w-scene-para]");
    const textEl = e.target.closest(".w-para-text");
    if (!para || !textEl) return;
    const sceneId = para.dataset.wScenePara;
    const idx = Number(para.dataset.index);
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const off = caretOffset(textEl) ?? textEl.textContent.length;
      const full = textEl.textContent;
      const before = gesture?.before || api.snapshot();
      gesture = null;
      const s = api.project.scenes.find((x) => x.id === sceneId);
      const texts = sceneTexts(sceneId);
      texts.splice(idx, 1, full.slice(0, off).trim(), full.slice(off).trim());
      s.draft = joinParagraphs(texts);
      const left = full.slice(0, off).trim();
      st.focusKey = { key: `p:${sceneId}:${left ? idx + 1 : idx}`, offset: 0 };
      api.record(before, "Split paragraph");
      gesture = { before: api.snapshot(), sceneId };
    } else if (e.key === "Backspace" && idx > 0 && caretOffset(textEl) === 0 && !window.getSelection().toString()) {
      e.preventDefault();
      const before = gesture?.before || api.snapshot();
      gesture = null;
      const s = api.project.scenes.find((x) => x.id === sceneId);
      const texts = sceneTexts(sceneId);
      const prevLen = texts[idx - 1].length;
      texts.splice(idx - 1, 2, `${texts[idx - 1]} ${texts[idx]}`.trim());
      s.draft = joinParagraphs(texts);
      st.focusKey = { key: `p:${sceneId}:${idx - 1}`, offset: prevLen + (texts[idx - 1].length > prevLen ? 1 : 0) };
      api.record(before, "Join paragraphs");
      gesture = { before: api.snapshot(), sceneId };
    } else if (e.key === "Escape") textEl.blur();
  });

  // ---------------------------------------------------------------- render
  function items() {
    const p = api.project;
    const out = [];
    const prop = p.writing?.proposal;
    const proposed = new Set((prop?.paras || []).map((x) => `${x.sceneId}\u0000${x.text}`));
    for (const s of scenesByTime(p)) {
      const n = activeNet(p, s.start);
      out.push({ key: "h:" + s.id, type: "head", scene: s, net: n });
      const paras = paragraphs(s.draft);
      const status = paragraphStatus(s);
      const sugs = (p.writing?.suggestions || []).filter((x) => x.sceneId === s.id);
      const placed = new Set();
      // Sync preview: teal markers where Sync will insert a sentence.
      const marks = st.preview?.marks.get(s.id) || [];
      const markAt = (before) => marks.forEach((m, j) => { if (m.before === before) out.push({ key: `m:${s.id}:${j}`, type: "mark", label: m.label }); });
      paras.forEach((text, i) => {
        for (const g of sugs) if (!placed.has(g.id) && g.anchor === text) { out.push({ key: "s:" + g.id, type: "sug", sug: g }); placed.add(g.id); }
        markAt(i);
        out.push({ key: `p:${s.id}:${i}`, type: "para", scene: s, index: i, text, status: status[i], proposed: proposed.has(`${s.id}\u0000${text}`) });
      });
      for (const g of sugs) if (!placed.has(g.id)) out.push({ key: "s:" + g.id, type: "sug", sug: g });
      markAt(null);
      out.push({ key: "n:" + s.id, type: "new", scene: s });
    }
    return out;
  }
  function build(it) {
    if (it.type === "head") {
      return el("button", { type: "button", class: "w-scene-mark", "data-key": it.key, title: "Select this scene and its notes",
        onclick: () => w.setRightScene(it.scene.id),
        oncontextmenu: (e) => { if (!e.shiftKey) { e.preventDefault(); act.sceneMenu(it.scene.id, e.currentTarget, e); } },
        onkeydown: (e) => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); act.sceneMenu(it.scene.id, e.currentTarget); } },
      });
    }
    if (it.type === "mark") {
      // Not editable and not part of the text; the Sync tooltip says the same in words.
      return el("div", { class: "w-insert-mark", "data-key": it.key, "aria-hidden": "true", contenteditable: "false" });
    }
    if (it.type === "new") {
      return el("div", { class: "w-para-new", "data-key": it.key, "data-w-new": it.scene.id, contenteditable: "true", spellcheck: "true", "data-placeholder": "Write here…", role: "textbox", "aria-label": `New paragraph in ${it.scene.title}` });
    }
    if (it.type === "sug") {
      const textEl = el("div", { class: "w-para-text", contenteditable: "true", spellcheck: "true", role: "textbox", "aria-label": "Suggested sentence (editable before accepting)" });
      return el("div", { class: "w-para suggested", "data-key": it.key, "data-w-sug": it.sug.id },
        textEl,
        el("div", { class: "w-para-meta" },
          el("span", { class: "w-from" }),
          el("span", { class: "w-actions" },
            el("button", { type: "button", class: "w-icon-btn", title: "Regenerate", "aria-label": "Regenerate suggestion", onclick: () => act.regenerate(it.sug.id) }, icon(ICONS.regen, 15)),
            el("button", { type: "button", class: "w-btn w-primary w-small", onclick: () => act.accept(it.sug.id, textEl.textContent) }, "Accept"),
            el("button", { type: "button", class: "w-btn w-small", onclick: () => act.reject(it.sug.id) }, "Reject"))));
    }
    return el("div", { class: "w-para", "data-key": it.key },
      el("div", { class: "w-para-text", contenteditable: "true", spellcheck: "true", role: "textbox", "aria-label": `Paragraph ${it.index + 1} of ${it.scene.title}` }),
      el("div", { class: "w-para-meta" }));
  }
  function patch(node, it) {
    const p = api.project;
    if (it.type === "head") {
      const s = it.scene;
      node.classList.toggle("on", w.rightScene()?.id === s.id);
      node.replaceChildren(el("span", {}, s.title), el("small", {}, ` · t ${s.start}–${round1(sceneEnd(s))} · ${netName(p, it.net)}`));
      return;
    }
    if (it.type === "new") {
      node.dataset.wNew = it.scene.id;
      node.setAttribute("aria-label", `New paragraph in ${it.scene.title}`);
      return;
    }
    if (it.type === "mark") { node.textContent = it.label; return; }
    const textEl = node.querySelector(".w-para-text");
    const focused = textEl === document.activeElement;
    if (it.type === "sug") {
      if (!focused && textEl.textContent !== it.sug.text) textEl.textContent = it.sug.text;
      node.querySelector(".w-from").textContent = `Suggested from graph: ${it.sug.from}`;
      node.classList.toggle("busy", st.busy.regen === it.sug.id);
      return;
    }
    node.dataset.wScenePara = it.scene.id;
    node.dataset.index = it.index;
    node.dataset.key = it.key;
    textEl.setAttribute("aria-label", `Paragraph ${it.index + 1} of ${it.scene.title}`);
    // Sync preview: outline the sentences Sync will rewrite and the paragraphs it will read.
    const pk = `${it.scene.id}:${it.index}`;
    const rewrites = (!focused && st.preview?.rewrites.get(pk)) || [];
    if (!focused && (textEl.textContent !== it.text || textEl.childElementCount)) textEl.textContent = it.text;
    if (rewrites.length) outlineSentences(textEl, it.text, rewrites);
    node.className = `w-para ${it.proposed ? "proposed" : it.status}${st.preview?.reads.has(pk) ? " preview-read" : ""}${rewrites.length ? " preview-rewrite" : ""}`;
    let tag = node.querySelector(":scope > .w-preview-tag");
    if (rewrites.length) {
      tag ??= node.insertBefore(el("div", { class: "w-preview-tag", "aria-hidden": "true", contenteditable: "false" }), node.firstChild);
      tag.textContent = [...new Set(rewrites.map((r) => r.kind === "remove" ? `${r.label} (sentence removed)` : r.label.replace(/^\S+/, "↻")))].join(" · ");
    } else tag?.remove();
    const meta = node.querySelector(".w-para-meta");
    meta.hidden = it.status === "synced" && !it.proposed;
    meta.textContent = it.proposed ? "Read into the graph · awaiting Confirm all or Discard" : "Typed by the author · not yet in the graph";
  }
  /** Wrap each sentence Sync will rewrite in an outline (display only; text is unchanged). */
  function outlineSentences(textEl, text, rewrites) {
    const parts = [];
    let from = 0;
    const spans = rewrites.map((r) => [text.indexOf(r.sentence), r]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]);
    for (const [at, r] of spans) {
      if (at < from) continue;
      parts.push(text.slice(from, at), el("span", { class: `w-preview-sentence ${r.kind}` }, r.sentence));
      from = at + r.sentence.length;
    }
    parts.push(text.slice(from));
    textEl.replaceChildren(...parts.filter((x) => x !== ""));
  }
  function renderWriting() {
    const p = api.project;
    title.textContent = `${p.subtitle?.split("·")[0].trim() || "Chapter"} — Draft`;
    const want = items();
    const existing = new Map([...list.children].map((n) => [n.dataset.key + "|" + n.className.split(" ")[0] + (n.dataset.wSug ? "s" : ""), n]));
    const used = new Set();
    want.forEach((it, i) => {
      const cls = it.type === "head" ? "w-scene-mark" : it.type === "new" ? "w-para-new" : it.type === "mark" ? "w-insert-mark" : "w-para";
      const k = it.key + "|" + cls + (it.type === "sug" ? "s" : "");
      let node = existing.get(k);
      if (!node || used.has(node)) node = build(it);
      used.add(node);
      patch(node, it);
      if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null);
    });
    for (const n of [...list.children]) if (!used.has(n)) n.remove();
    if (!want.length)
      list.replaceChildren(el("div", { class: "w-empty-doc" }, el("p", {}, "No scenes yet."), el("p", { class: "w-hint" }, "Drag a range on the story timeline, or click + Scene, to start the first scene. Its stager board opens on the left.")));
    if (st.focusKey) {
      const node = list.querySelector(`[data-key="${CSS.escape(st.focusKey.key)}"] .w-para-text`);
      if (node) setCaret(node, st.focusKey.offset);
      st.focusKey = null;
    }
    // notes: for the scene selected on the right
    const s = w.rightScene();
    foot.hidden = !s;
    notesSplit.hidden = !s || fields.hidden;
    if (s) {
      notesHead.replaceChildren("Notes", el("small", {}, ` — ${s.title}`));
      if (document.activeElement !== dialogue) dialogue.value = s.dialogue;
      if (document.activeElement !== visual) visual.value = s.notes;
      if (!fields.hidden) requestAnimationFrame(sizeNotes);
    }
  }

  // ---------------------------------------------------------------- manga preview
  let mangaCache = { key: "", cover: "", pages: [] };
  st.book ??= { page: 0, index: 0 };
  let paneBook = null;
  let reader = null;
  let readerTrigger = null;
  const mangaKey = p => mangaRenderKey(p, { rtl: false, art: st.showArt ?? true });
  function mangaData() {
    const p = api.project;
    const key = mangaKey(p);
    if (key !== mangaCache.key) {
      const any = p.scenes.length > 0;
      try {
        const art = st.showArt ?? true;
        mangaCache = { key, cover: renderCover(p, { art }), pages: any ? renderPages(p, { rtl: false, art }) : [] };
      } catch (err) {
        console.error(err);
        mangaCache = { key, cover: "", pages: [], error: String(err.message) };
      }
    }
    return mangaCache;
  }
  /** What an editable piece of lettering currently says, for the in-place editor. */
  function editInfo(data) {
    const p = api.project;
    if (data.edit === "storytitle") return { kind: "title", label: "Book title", text: p.title || "", removable: false, note: "Shown on the cover and in the project header" };
    if (data.edit === "booktitle") return { kind: "booktitle", label: "Chapter", text: (p.subtitle || "").split("·")[0].trim(), removable: false, note: "Shown on the cover and page 1" };
    const scene = p.scenes.find((s) => s.id === data.scene);
    if (!scene) return null;
    const bubble = (st.showArt ?? true) && data.bubble === "true" && data.panel && p.personas.some(person => person.id === data.speaker)
      ? { bubbleSide: scene.mangaBubbleSides?.[data.panel]?.[data.speaker] || "auto" } : {};
    const isThought = data.thought === "true" && data.panel && p.personas.some(person => person.id === data.speaker);
    if (isThought) {
      bubble.thoughtImage = scene.mangaThoughtImages?.[data.panel]?.[data.speaker] || null;
      bubble.thoughtImages = Object.entries(p.assets || {}).filter(([, image]) => /^data:image\/(?:png|jpeg|webp);base64,/.test(image.data || ""))
        .map(([id, image], index) => ({ id, data: image.data, label: image.name?.trim() || `Image ${index + 1}` }));
    }
    if (data.edit === "title") return { kind: "title", label: "Scene title", text: scene.title, removable: false, note: "Also renames the scene on the timeline" };
    if (data.edit === "para") {
      const para = paragraphs(scene.draft)[Number(data.index)];
      if (para === undefined) return null;
      // a panel shows one sentence: edit that sentence
      const one = data.sentence !== undefined && data.sentence !== "";
      const t = one ? sentences(para)[Number(data.sentence)] : para;
      if (t === undefined) return null;
      return isThought
        ? { kind: "para", label: `Thought in the draft · ${scene.title}`, text: t, removable: true, note: "The complete thought stays in the draft when a picture fills its cloud.", ...bubble }
        : data.from === "speech"
        ? { kind: "para", label: `Speech in the draft · ${scene.title}`, text: t, removable: true, note: `Edits this ${one ? "sentence" : "paragraph"} of the draft; the words in quotes are the balloon`, ...bubble }
        : { kind: "para", label: `Narration · ${scene.title}`, text: t, removable: true, note: `Edits this ${one ? "sentence" : "paragraph"} of the draft`, ...bubble };
    }
    if (data.edit === "line") {
      const line = dialogueLines(scene)[Number(data.index)];
      if (line === undefined) return null;
      const m = line.match(/^([^:]{1,40}):\s*(.*)$/);
      const speakerId = data.speaker || p.personas.find((x) => x.name === m?.[1]?.trim())?.id || "";
      const ids = [...new Set([...scene.cast, speakerId].filter(Boolean))];
      return { kind: "line", label: `${isThought ? "Thought cloud" : "Speech balloon"} · ${scene.title}`, text: m ? m[2] : line, removable: true, speakerId, speakers: ids.map((id) => ({ id, name: p.personas.find((x) => x.id === id)?.name || "?" })), ...bubble };
    }
    return null;
  }
  const onSave = (data, value) => act.editMangaText(data, value);
  const onThoughtMove = (data, position) => act.moveMangaThought(data, position);
  const onSpeechMove = (data, position) => act.moveMangaSpeech(data, position);
  const onDownload = event => openMangaDownload({ project: api.project, art: st.showArt ?? true, page: st.book.page, trigger: event.currentTarget, notify: api.notify });
  const onPanel = (key, x, y, sceneId) => w.panelMenu?.(key, x, y, sceneId);
  // turning to a page selects its first scene on the right
  const onTurn = (page) => {
    const scenes = page > 0 ? mangaData().pages.scenes?.[page - 1] : null;
    if (scenes?.[0]) st.rightSceneId = scenes[0];
  };
  const getPages = () => { const d = mangaData(); return { cover: d.cover, pages: d.pages }; };

  function openReader() {
    closeReader();
    readerTrigger = document.activeElement;
    const box = el("div", { class: "w-reader", role: "dialog", "aria-modal": "true", "aria-label": "Manga reader" });
    reader = createBook({ getPages, getStatus: () => mangaArtworkStatus(api.project, { rtl: false }), state: st.book, mode: "reader", editInfo, onSave, onThoughtMove, onSpeechMove, onDownload, onClose: closeReader, onTurn, onPanel });
    box.appendChild(reader.el);
    document.body.appendChild(box);
    reader.render();
    reader.el.focus({ preventScroll: true });
    reader.onResize = () => { if (reader && !reader.isEditing()) reader.resize(); };
    window.addEventListener("resize", reader.onResize);
  }
  function closeReader() {
    if (!reader) return;
    window.removeEventListener("resize", reader.onResize);
    reader.destroy();
    reader.el.closest(".w-reader")?.remove();
    reader = null;
    if (st.tab === "manga") renderManga();
    (readerTrigger?.isConnected ? readerTrigger : paneBook?.el)?.focus({ preventScroll: true });
    readerTrigger = null;
  }
  w.refreshReader = () => reader?.refresh();

  function renderManga() {
    const p = api.project;
    const seg = (label, on, onclick, title) => el("button", { type: "button", class: "w-seg" + (on ? " on" : ""), "aria-pressed": String(on), title, onclick }, label);
    // One compact toolbar; all widths use the same left-to-right book pages.
    const showArt = st.showArt ?? true;
    const picture = (on) => { st.showArt = on; renderManga(); w.refreshReader(); };
    const head = el("div", { class: "w-manga-head", title: "Scene duration sets the starting panel count. Extra panels keep text short and artwork clear. Tap a caption or bubble to edit its original writing." },
      el("div", { class: "w-segs", role: "group", "aria-label": "Pictures" },
        seg("Drawings", !showArt, () => picture(false), "Show the built-in drawings"),
        seg("Generated", showArt, () => picture(true), "Show generated panels and placeholders for unfinished images")),
      el("span", { class: "w-tab-spacer" }),
      w.artButton ? w.artButton() : null,
      el("button", { type: "button", class: "w-btn w-small w-manga-more", "aria-haspopup": "menu", "aria-label": "Book options", title: "Book options",
        onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); mangaMenu(r.left + r.width / 2, r.bottom); } }, "⋯"));
    // what the pages may not show yet: a line, never a dialog; Sync opens the review
    const status = mangaStatus(p, w.plans); // the plans the badges and Sync (n) use
    const statusLine = el("p", { class: "w-manga-status pending", role: "status", hidden: !status.pending },
      el("span", {}, status.text),
      el("button", { type: "button", class: "w-scene-link", title: "Review the changes in writing and relationships together", onclick: () => act.sync() }, "Sync"));
    const data = mangaData();
    if (data.error || !data.pages.length) {
      paneBook?.destroy();
      paneBook = null;
      mangaPane.replaceChildren(statusLine, head, el("p", { class: "w-hint" }, data.error ? `The manga could not be drawn (${data.error}).` : p.scenes.length ? "All panels are hidden. Open Book options to restore them." : "Add a scene on the timeline to start your manga."));
      return;
    }
    if (!paneBook) paneBook = createBook({ getPages, state: st.book, mode: "pane", editInfo, onSave, onThoughtMove, onSpeechMove, onDownload, onExpand: openReader, onTurn, onPanel });
    if (paneBook.el.parentElement === mangaPane) {
      // A completed illustration may refresh status during a thought drag.
      // Keep the book mounted so the captured pointer retains its target.
      for (const child of [...mangaPane.children]) if (child !== paneBook.el) child.remove();
      mangaPane.prepend(statusLine, head);
    } else mangaPane.replaceChildren(statusLine, head, paneBook.el);
    paneBook.refresh();
  }
  /** Book actions only; reading direction and page layout are consistent. */
  function mangaMenu(x, y) {
    const choose = (fn) => () => {
      fn();
      closePopover();
      renderManga();
      w.refreshReader();
      mangaPane.querySelector(".w-manga-more")?.focus();
    };
    const menu = el("div", { class: "w-manga-menu", role: "menu", "aria-label": "Book options" },
      el("div", { class: "w-pop-title", role: "presentation" }, "Book · left to right"),
      el("button", { type: "button", role: "menuitem", class: "w-menu-item", disabled: !mangaData().pages.length,
        title: "Fill the page with panels, then extend picture backgrounds where needed. Undo restores the previous layout.",
        onclick: choose(() => {
          let changed = false;
          const saved = api.commit(() => { changed = fitMangaPages(api.project); }, null, "Fit manga pages");
          if (changed && saved !== false) api.notifyUndo("Fitted manga pages.");
          if (!changed || saved !== false) w.fitMangaPictures?.();
        }) }, "Fit pages"),
      el("button", { type: "button", role: "menuitem", class: "w-menu-item", disabled: !mangaData().pages.length,
        onclick: () => { closePopover(); openReader(); } }, "Full screen"),
      api.project.scenes.some(scene => scene.deletedPanelKeys?.length) ? el("button", { type: "button", role: "menuitem", class: "w-menu-item", onclick: choose(() => {
        api.commit(() => restoreMangaPanels(api.project), null, "Restore deleted panels");
      }) }, "Restore panels") : null);
    menu.addEventListener("keydown", (e) => {
      const items = [...menu.querySelectorAll("[role=menuitem]:not(:disabled)")];
      const i = items.indexOf(document.activeElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
      if (to === undefined || !items.length) return;
      e.preventDefault();
      items[(to + items.length) % items.length].focus();
    });
    popover(x, y, menu, { onClose: () => { if (!mangaPane.contains(document.activeElement)) mangaPane.querySelector(".w-manga-more")?.focus(); } });
    menu.querySelector("button:not(:disabled)")?.focus();
  }
  const resize = new ResizeObserver(() => {
    if (st.tab !== "manga" || !root.clientWidth || paneBook?.isEditing() || mangaPane.querySelector("[contenteditable=true]:focus, textarea:focus, input:focus")) return;
    paneBook?.resize();
  });
  resize.observe(mangaPane);

  function render() {
    selectWorkspace(st.tab);
    writingPane.hidden = st.tab !== "writing";
    mangaPane.hidden = st.tab !== "manga";
    if (st.tab === "writing") renderWriting();
    else renderManga();
    w.refreshReader();
  }
  /** Show a scene on the right: its heading in the draft, or its first manga page. Returns where. */
  function reveal(id, { refresh = true } = {}) {
    const flash = (nodes) => nodes.forEach((n) => { n.classList.remove("w-flash"); void n.offsetWidth; n.classList.add("w-flash"); });
    if (refresh) render();
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (st.tab === "writing") {
      const head = list.querySelector(`[data-key="h:${CSS.escape(id)}"]`);
      if (!head) return null;
      scroller.scrollTo({ top: head.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 8, behavior });
      const paras = [...list.querySelectorAll(`[data-w-scene-para="${CSS.escape(id)}"]`)];
      flash([head, ...paras]);
      return paras.length ? "in the draft" : null;
    }
    const d = mangaData();
    if (paneBook) {
      const i = (d.pages.scenes || []).findIndex((x) => x.includes(id));
      if (i < 0) return null;
      st.book.page = i + 1;
      paneBook.render();
      flash([...paneBook.el.querySelectorAll(".w-leaf")].filter((leaf) => (leaf.querySelector("svg")?.dataset.scenes || "").split(" ").includes(id)));
      return `on manga page ${i + 1}`;
    }
    return null;
  }
  /** Scroll to a paragraph of a scene (index null: the scene's "Write here…" line) and flash it. */
  function showParagraph(sceneId, index) {
    if (st.tab !== "writing") return;
    const node = list.querySelector(`[data-key="${CSS.escape(index === null || index === undefined ? `n:${sceneId}` : `p:${sceneId}:${index}`)}"]`);
    if (!node) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ top: node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 40, behavior: reduce ? "auto" : "smooth" });
    node.classList.remove("w-flash");
    void node.offsetWidth;
    node.classList.add("w-flash");
  }
  w.isEditingDraft = () => !!gesture;
  return { el: root, render, tabs, focusButton, reveal, showParagraph, foot, notesSplit,
    cancelMangaGesture: () => !!(reader?.cancelGesture() || paneBook?.cancelGesture()),
    flushEdits() { if (gesture) { const before = gesture.before; gesture = null; api.record(before, "Edit draft"); } },
    destroy() { gesture = null; resize.disconnect(); notesResize.disconnect(); closeReader(); paneBook?.destroy(); } };
}
