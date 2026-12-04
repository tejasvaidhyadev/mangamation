// AI artwork for the Writing view's manga: the panels are drawn by the image model
// directly in the browser (your own OpenAI key), one at a
// time. Each prompt carries the panel's shot, moment and setting and every
// character's definition; an earlier AI panel of the same character goes along as a
// reference so faces, hair and clothes stay the same. Lettering stays editable on top.

import { el, modal, popover, closePopover } from "./writing-dom.js";
import { readArtwork, addArtwork } from "../media.js";
import { artPlan } from "./manga-render.js";

import { connectKey, imageStatus, generateImage } from "./writing-ai.js";

export function createArtTools(w) {
  const { api, st } = w;
  st.showArt ??= true;
  st.artQuality ??= "medium";
  let status = null, statusError = "", run = null, dialog = null;

  const refresh = async () => {
    try { status = imageStatus(); statusError = ""; } catch (e) { status = null; statusError = e.message; }
  };
  const plan = () => artPlan(api.project, { rtl: st.mangaRtl ?? true });
  const sceneTitle = (id) => api.project.scenes.find((s) => s.id === id)?.title || "";

  /** The toolbar button: shows progress while panels are being drawn. */
  function button() {
    return el("button", {
      type: "button", class: "w-btn w-small w-ai-art" + (run ? " busy" : ""),
      title: "Draw the panels with an image model (your OpenAI key, directly from this browser)",
      onclick: () => open(),
    }, run ? `✦ Drawing ${Math.min(run.done + 1, run.total)}/${run.total}…` : "✦ AI artwork");
  }

  async function open() {
    closePopover();
    await refresh();
    dialog?.close();
    dialog = modal(el("div", { class: "w-art" }), { label: "AI artwork", onClose: () => { dialog = null; } });
    paint();
  }
  /** (Re)draw the dialog's content for the current state. */
  function paint() {
    if (!dialog) return;
    const box = dialog.box.firstChild;
    const all = plan();
    const missing = all.filter((x) => !x.hasArt);
    const scene = w.rightScene();
    const inScene = all.filter((x) => x.sceneId === scene?.id);
    const head = el("div", {}, el("h2", {}, "Draw the manga with AI"),
      el("p", { class: "w-hint" }, "Each panel is drawn as a black-and-white manga image from its sentence, its shot and the characters’ definitions; your captions and balloons stay on top and stay editable. Without AI art, the built-in drawings are used."));
    const show = el("input", { type: "checkbox", checked: st.showArt });
    show.addEventListener("change", () => { st.showArt = show.checked; w.refresh(); });
    const showRow = el("label", { class: "w-check" }, show, " Show AI artwork in the preview");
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
      box.replaceChildren(head, el("p", { class: "w-error" }, statusError || "The image service is not available."), showRow,
        el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, "Close")));
      return;
    }
    if (!status.configured) {
      const key = el("input", { type: "password", placeholder: "sk-…", autocomplete: "off", spellcheck: "false", "aria-label": "OpenAI API key", minlength: 16, maxlength: 512 });
      const err = el("p", { class: "w-error", hidden: true });
      box.replaceChildren(head,
        el("p", {}, "Use your own OpenAI key. This page can access it, but keeps it only in this tab’s memory, never in saved projects. Reload or use Forget key in OpenAI settings to clear it. Requests go directly to OpenAI and are billed to your account."),
        el("div", { class: "w-row" }, key, el("button", { type: "button", class: "w-btn w-primary", onclick: async () => {
          try { connectKey(key.value); key.value = ""; status = imageStatus(); w.refresh(); paint(); }
          catch (e) { err.hidden = false; err.textContent = e.message; }
        } }, "Use key")), err, showRow,
        el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, "Close")));
      requestAnimationFrame(() => key.focus());
      return;
    }
    const model = el("select", { "aria-label": "Image model" }, ...(status.models || []).map((m) => el("option", { value: m.id, selected: m.id === st.artModel }, m.name)));
    const quality = el("select", { "aria-label": "Quality" }, ...["low", "medium", "high"].map((q) => el("option", { value: q, selected: q === st.artQuality }, q)));
    const choice = (value, label, n, checked) => el("label", { class: "w-check" }, el("input", { type: "radio", name: "w-art-scope", value, checked, disabled: !n }), ` ${label} (${n})`);
    const scopes = el("div", { class: "w-art-scopes" },
      choice("missing", "Panels without AI art", missing.length, missing.length > 0),
      scene ? choice("scene", `Only “${scene.title}”`, inScene.length, !missing.length && inScene.length > 0) : null,
      choice("all", "Every panel again", all.length, false));
    const count = () => ({ missing: missing.length, scene: inScene.length, all: all.length })[scopes.querySelector("input:checked")?.value] || 0;
    const note = el("p", { class: "w-hint" });
    const setNote = () => { note.textContent = `Sends each panel’s sentence, its characters’ definitions and, for consistent designs, an earlier panel of the same character to OpenAI. ${count()} image${count() === 1 ? "" : "s"} will be billed to your account; generation can take a few minutes.`; };
    scopes.addEventListener("change", setNote);
    setNote();
    box.replaceChildren(head,
      el("div", { class: "w-row" }, el("label", {}, "Model ", model), el("label", {}, "Quality ", quality)),
      scopes, note, showRow,
      el("div", { class: "w-row w-end" },
        el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, "Close"),
        el("button", { type: "button", class: "w-btn w-primary", onclick: () => {
          st.artModel = model.value;
          st.artQuality = quality.value;
          const scope = scopes.querySelector("input:checked")?.value;
          const queue = scope === "all" ? all : scope === "scene" ? inScene : missing;
          if (queue.length) start(queue.map((x) => x.key));
        } }, "Draw")));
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
      const ref = referenceFor(item);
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
  /** An earlier AI panel showing this panel's main character, to keep the design. */
  function referenceFor(item) {
    if (!item.main) return null;
    const p = api.project;
    for (const x of plan()) {
      if (x.key === item.key) break;
      const asset = p.scenes.find((s) => s.id === x.sceneId)?.mangaArt?.[x.key];
      if (asset && x.cast.includes(item.main) && p.assets?.[asset]) return p.assets[asset].data;
    }
    return null;
  }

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
        if (!status?.configured) { open(); return; }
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
