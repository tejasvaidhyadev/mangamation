// AI artwork for the Writing view's manga: the panels are drawn by the image model
// directly in the browser (your own OpenAI key), one at a
// time. Each prompt carries the panel's shot, moment and setting and every
// character's definition (with notes pinned to them on the scene's board); an image
// pinned to the main character on the board, or else an earlier AI panel of them,
// goes along as a reference so faces, hair and clothes stay the same. Lettering stays editable on top.

import { el, modal, popover, closePopover } from "./writing-dom.js";
import { readArtwork, addArtwork } from "../media.js";
import { artPlan, referenceFor } from "./manga-render.js";
import { drawButton, drawQueue, drawSummary } from "./manga-ai-plan.js";

import { connectKey, imageStatus, generateImage } from "./writing-ai.js";

export function createArtTools(w) {
  const { api, st } = w;
  st.showArt ??= true;
  st.artQuality ??= "medium";
  let status = null, statusError = "", run = null, dialog = null;

  const refresh = async () => {
    try { status = imageStatus(); statusError = ""; } catch (e) { status = null; statusError = e.message; }
  };
  // the plan is worked out again only when the story or the art changes (the
  // toolbar asks for it on every render)
  let planCache = { key: "", plan: [] };
  const plan = () => {
    const p = api.project, rtl = st.mangaRtl ?? true;
    const key = JSON.stringify([rtl, p.personas, p.nets, p.scenes.map(({ board, strokes, sync, ...rest }) => rest)]);
    if (key !== planCache.key) planCache = { key, plan: artPlan(p, { rtl }) };
    return planCache.plan;
  };

  /** The toolbar button: "✦ Draw with AI (n)", or progress while panels are being drawn. */
  function button() {
    if (run)
      return el("button", { type: "button", class: "w-btn w-small w-ai-art busy", title: "Drawing with AI: open to follow it or stop", onclick: () => open() },
        `✦ Drawing ${Math.min(run.done + 1, run.total)}/${run.total}…`);
    const b = drawButton(plan());
    // aria-disabled, not disabled: it stays focusable and a tap says why
    return el("button", {
      type: "button", class: "w-btn w-small w-ai-art" + (b.disabled ? " done" : ""), title: b.title,
      "aria-disabled": b.disabled ? "true" : null,
      onclick: () => (b.disabled ? api.notify(b.title) : open()),
    }, b.label);
  }

  /** Open the sheet; `only` limits it to these panel keys (a tapped panel). */
  async function open(only = null) {
    closePopover();
    await refresh();
    dialog?.close();
    dialog = modal(el("div", { class: "w-art" }), { label: "Draw with AI", onClose: () => { dialog = null; } });
    dialog.only = only;
    paint();
  }
  /** (Re)draw the sheet's content for the current state. */
  function paint() {
    if (!dialog) return;
    const box = dialog.box.firstChild;
    const all = plan();
    const scene = w.rightScene();
    const only = dialog.only ? all.filter((x) => dialog.only.includes(x.key)) : null;
    const head = el("h2", {}, "Draw with AI");
    const show = el("input", { type: "checkbox", checked: st.showArt });
    show.addEventListener("change", () => { st.showArt = show.checked; w.refresh(); });
    const showRow = el("label", { class: "w-check" }, show, " Show AI artwork in the preview");
    const close = (label = "Cancel") => el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, label);
    if (run) {
      box.replaceChildren(head,
        el("div", { class: "w-art-progress", role: "status" },
          el("div", { class: "w-art-bar" }, el("i", { style: { width: `${Math.round((run.done / run.total) * 100)}%` } })),
          el("p", {}, `Drawing panel ${Math.min(run.done + 1, run.total)} of ${run.total}`, el("br"), el("small", {}, run.label || "")),
          run.error ? el("p", { class: "w-error" }, run.error) : null),
        el("div", { class: "w-row w-end" },
          el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, "Keep drawing in the background"),
          el("button", { type: "button", class: "w-btn w-danger", onclick: () => stop() }, "Stop")));
      return;
    }
    if (!status) {
      box.replaceChildren(head, el("p", { class: "w-error" }, statusError || "The image service is not available."),
        el("div", { class: "w-row w-end" }, close("Close")));
      return;
    }
    // the cost first, in one line; everything else has a default and waits under Options
    const summary = el("p", { class: "w-art-summary", role: "status", "aria-live": "polite" });
    const model = el("select", { "aria-label": "Image model" }, ...(status.models || []).map((m) => el("option", { value: m.id, selected: m.id === st.artModel }, m.name)));
    const quality = el("select", { "aria-label": "Quality" }, ...["low", "medium", "high"].map((q) => el("option", { value: q, selected: q === st.artQuality }, q)));
    const counts = { missing: drawQueue(all).length, scene: drawQueue(all, "scene", scene?.id).length, all: all.length };
    const choice = (value, label) => el("label", { class: "w-check" },
      el("input", { type: "radio", name: "w-art-scope", value, checked: value === "missing", disabled: !counts[value] }), ` ${label} (${counts[value]})`);
    const scopes = only ? null : el("fieldset", { class: "w-art-scopes" }, el("legend", {}, "Which panels"),
      choice("missing", "Panels without AI art"),
      scene ? choice("scene", `Redraw only “${scene.title}”`) : null,
      choice("all", "Redraw every panel"));
    const queue = () => only || drawQueue(all, scopes?.querySelector("input:checked")?.value || "missing", scene?.id);
    let key = null;
    const err = el("p", { class: "w-error", role: "alert", hidden: true });
    if (!status.configured)
      key = el("input", { type: "password", placeholder: "sk-…", autocomplete: "off", spellcheck: "false", "aria-label": "OpenAI API key", minlength: 16, maxlength: 512 });
    const draw = el("button", { type: "button", class: "w-btn w-primary", onclick: () => {
      try {
        if (key) { connectKey(key.value); key.value = ""; status = imageStatus(); }
      } catch (e) { err.hidden = false; err.textContent = e.message; key.focus(); return; }
      st.artModel = model.value || st.artModel;
      st.artQuality = quality.value;
      const keys = queue().map((x) => x.key);
      if (keys.length) start(keys);
    } }, "Draw");
    const update = () => {
      const n = queue().length;
      summary.textContent = drawSummary(n, quality.value);
      draw.disabled = !n;
    };
    scopes?.addEventListener("change", update);
    quality.addEventListener("change", update);
    update();
    box.replaceChildren(head, summary,
      el("p", { class: "w-hint" }, "Each panel’s sentence, its characters’ definitions and, for consistent designs, an earlier panel of the same character are sent to OpenAI. Your captions and balloons stay on top and stay editable; Undo removes a drawing."),
      key ? el("label", { class: "w-art-key" }, el("span", {}, "Your OpenAI key (kept in this tab’s memory only, never in projects)"), key) : null,
      err,
      el("details", { class: "w-art-options" }, el("summary", {}, "Options"),
        el("div", { class: "w-row" }, el("label", {}, "Model ", model), el("label", {}, "Quality ", quality)),
        scopes, showRow),
      el("div", { class: "w-row w-end" }, close(), draw));
    requestAnimationFrame(() => (key || draw).focus());
  }

  /** Draw the panels with these keys, one after another (the service takes one request at a time). */
  async function start(keys) {
    if (run) return;
    const abort = new AbortController();
    run = { total: keys.length, done: 0, label: "", abort, error: "" };
    st.showArt = true;
    w.refresh();
    paint();
    let made = 0;
    for (const key of keys) {
      if (abort.signal.aborted) break;
      // re-plan each time: the text may have changed while we were drawing
      const item = plan().find((x) => x.key === key);
      if (!item) { run.done++; continue; }
      run.label = item.label;
      paint();
      w.refresh();
      const request = { prompt: item.prompt, model: st.artModel || status?.models?.[0]?.id, size: item.size, quality: st.artQuality };
      const ref = referenceFor(api.project, plan(), item);
      if (ref) request.reference = ref;
      try {
        const result = await generateImage(request, abort.signal);
        const blob = await (await fetch(result.data)).blob();
        const asset = await readArtwork(new File([blob], `AI panel ${item.label}.webp`.slice(0, 180), { type: blob.type || "image/webp" }));
        if (abort.signal.aborted) break;
        api.commit(() => {
          const p = api.project;
          const s = p.scenes.find((x) => x.id === item.sceneId);
          if (!s) return;
          s.mangaArt ??= {};
          s.mangaArt[item.key] = addArtwork(p, asset);
        }, null, "AI panel artwork");
        made++;
      } catch (e) {
        if (e.name === "AbortError" || abort.signal.aborted) break;
        run.error = e.message;
        paint();
        // a key or billing problem stops the run; a refused prompt only skips this panel
        if (/key|billing|limit|unavailable|connection|offline/i.test(e.message)) break;
      }
      run.done++;
    }
    const stopped = abort.signal.aborted;
    const error = run.error;
    run = null;
    w.refresh();
    paint();
    api.notify(stopped ? `Stopped. ${made} panel${made === 1 ? "" : "s"} drawn; the provider may still bill a request in progress.` : error && !made ? error : `${made} panel${made === 1 ? "" : "s"} drawn with AI. Tap a panel to redraw it or go back to the built-in drawing.`);
  }
  function stop() { run?.abort.abort(); }

  /** A tap on a panel in the book: redraw it, or go back to the built-in drawing. */
  function panelMenu(key, x, y) {
    const item = plan().find((i) => i.key === key);
    if (!item) return;
    const has = !!api.project.scenes.find((s) => s.id === item.sceneId)?.mangaArt?.[key];
    popover(x, y, el("div", { class: "w-ghost-menu" },
      el("div", { class: "w-pop-title" }, item.label),
      el("button", { type: "button", class: "w-btn w-small w-primary", disabled: !!run, onclick: async () => {
        closePopover();
        await refresh();
        if (!status?.configured) { open([key]); return; }
        start([key]);
      } }, has ? "✦ Redraw with AI" : "✦ Draw this panel with AI"),
      has ? el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover();
        api.commit(() => { const s = api.project.scenes.find((q) => q.id === item.sceneId); if (s?.mangaArt) delete s.mangaArt[key]; }, null, "Use the built-in drawing");
      } }, "Use the built-in drawing") : null,
      el("p", { class: "w-hint" }, "Tap a caption or balloon to edit its words.")));
  }

  return { button, open, panelMenu, isRunning: () => !!run, destroy() { stop(); dialog?.close(); } };
}
