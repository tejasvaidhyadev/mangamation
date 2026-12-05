// AI artwork for the Writing view's manga: the panels are drawn by the image model
// directly in the browser with scene board context. Drawing and the prompt
// preview both use the same request builder. Lettering stays editable on top.

import { el, modal, popover, closePopover } from "./writing-dom.js";
import { readArtwork, addArtwork } from "../media.js";
import { artPlan } from "./manga-render.js";
import { drawButton, drawQueue, drawSummary, aiRequestFor, serviceBody, photosIn } from "./manga-ai-plan.js";
import { sketchLabels, strokeBounds } from "./sketch-labels.js";

import { connectKey, imageStatus, generateImage } from "./writing-ai.js";

export function createArtTools(w) {
  const { api, st } = w;
  st.showArt ??= true;
  st.artQuality ??= "medium";
  // what each panel's last request sent (prompt and images), for this session only:
  // UI state, never saved in the project
  st.aiSent ??= {};
  let status = null, statusError = "", run = null, dialog = null;

  const refresh = async () => {
    try { status = imageStatus(); statusError = ""; } catch (e) { status = null; statusError = e.message; }
  };
  // the plan is worked out again only when the story or the art changes (the
  // toolbar asks for it on every render)
  let planCache = { key: "", plan: [] };
  const plan = () => {
    const p = api.project, rtl = st.mangaRtl ?? false;
    const key = JSON.stringify([rtl, p.personas, p.nets, p.scenes.map(({ board, strokes, sync, ...rest }) => rest)]);
    if (key !== planCache.key) planCache = { key, plan: artPlan(p, { rtl }) };
    return planCache.plan;
  };
  function requestFor(item) {
    const p = api.project;
    const scene = p.scenes.find((s) => s.id === item.sceneId);
    const strokes = scene?.strokes || [];
    let sketch = null;
    if (strokes.some((stroke) => stroke.length > 1)) {
      const canvas = document.createElement("canvas");
      canvas.width = 768;
      canvas.height = 576;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = "#252525";
        ctx.lineWidth = 3;
        ctx.lineCap = ctx.lineJoin = "round";
        for (const stroke of strokes) {
          if (stroke.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(stroke[0][0] * canvas.width / 100, stroke[0][1] * canvas.height / 100);
          for (const [x, y] of stroke.slice(1)) ctx.lineTo(x * canvas.width / 100, y * canvas.height / 100);
          ctx.stroke();
        }
        ctx.font = "bold 16px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        sketchLabels(scene).forEach((label, i) => {
          const bounds = strokeBounds(scene, label.strokes);
          if (!bounds) return;
          const x = Math.max(16, Math.min(canvas.width - 16, bounds.left * canvas.width / 100));
          const y = Math.max(16, bounds.top * canvas.height / 100 - 13);
          ctx.fillStyle = "#eef4ed";
          ctx.fillRect(x - 14, y - 11, 28, 22);
          ctx.strokeStyle = "#25594d";
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 14, y - 11, 28, 22);
          ctx.fillStyle = "#183f35";
          ctx.fillText(String(i + 1), x, y);
        });
        sketch = canvas.toDataURL("image/png");
      }
    }
    return aiRequestFor(p, plan(), item, { sketch });
  }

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
      if (keys.length) start(keys, dialog.only ? "panel" : scopes?.querySelector("input:checked")?.value || "missing");
    } }, "Draw");
    const update = () => {
      const n = queue().length;
      summary.textContent = drawSummary(n, quality.value, photosIn(api.project, queue()));
      draw.disabled = !n;
    };
    scopes?.addEventListener("change", update);
    quality.addEventListener("change", update);
    update();
    // el() skips null children; the DOM's replaceChildren would print "null"
    box.replaceChildren(...[head, summary,
      el("p", { class: "w-hint" }, "Drawing sends the scene’s notes, image captions, and up to four visual references to OpenAI. References can include the background photo, character design, sketch, and board images. Attached images add input cost. Choose What was sent to AI from a panel’s menu to inspect the request."),
      key ? el("label", { class: "w-art-key" }, el("span", {}, "Your OpenAI key (kept in this tab’s memory only, never in projects)"), key) : null,
      err,
      el("details", { class: "w-art-options" }, el("summary", {}, "Options"),
        el("div", { class: "w-row" }, el("label", {}, "Model ", model), el("label", {}, "Quality ", quality)),
        scopes),
      el("div", { class: "w-row w-end" }, close(), draw)].filter(Boolean));
    requestAnimationFrame(() => (key || draw).focus());
  }

  /** Draw the panels with these keys, one after another (the service takes one request at a time). */
  async function start(keys, scope = "panel") {
    if (run) return;
    // study log: how many, which scope, and whether a background photo goes along
    const queued = plan().filter((x) => keys.includes(x.key));
    w.log?.("ai_draw_started", { count: keys.length, scope, backgroundPhoto: photosIn(api.project, queued) > 0, backgroundPhotos: photosIn(api.project, queued) });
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
      const sent = requestFor(item);
      const request = serviceBody(sent, { model: st.artModel || status?.models?.[0]?.id, quality: st.artQuality });
      const record = st.aiSent[key] = { time: Date.now(), model: request.model, size: request.size, quality: request.quality, prompt: sent.prompt, references: sent.references, outcome: "sending" };
      try {
        const result = await generateImage(request, abort.signal);
        record.outcome = "drawn";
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
        record.outcome = abort.signal.aborted ? "stopped" : "not drawn: " + e.message;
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
    // done: the message below says what happened, so the sheet closes instead of
    // falling back to "Draw 0 panels"; it stays open only to show an error
    if (error && !stopped) paint();
    else dialog?.close();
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
        start([key], "panel");
      } }, has ? "✦ Redraw with AI" : "✦ Draw this panel with AI"),
      has ? el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover();
        api.commit(() => { const s = api.project.scenes.find((q) => q.id === item.sceneId); if (s?.mangaArt) delete s.mangaArt[key]; }, null, "Use the built-in drawing");
      } }, "Use the built-in drawing") : null,
      el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); showSent(key); } }, "What was sent to AI"),
      el("p", { class: "w-hint" }, "Tap a caption or balloon to edit its words.")));
  }

  /**
   * "What was sent to AI": this panel's last request (this session) and the one
   * Draw would send now, each with its exact prompt and every attached image.
   */
  function showSent(key) {
    const item = plan().find((i) => i.key === key);
    if (!item) return;
    const last = st.aiSent[key];
    const next = requestFor(item);
    const model = st.artModel || status?.models?.[0]?.id || imageStatus().models?.[0]?.id || "";
    const block = (title, r, meta) => el("section", { class: "w-sent-block", "aria-label": title },
      el("h3", {}, title), el("p", { class: "w-hint" }, meta),
      r.references.length
        ? el("div", { class: "w-sent-refs", role: "list", "aria-label": "Attached images" }, ...r.references.map((x, i) =>
          el("figure", { class: "w-sent-ref", role: "listitem" }, el("img", { src: x.data, alt: `Image ${i + 1}: ${x.label}` }), el("figcaption", {}, `Image ${i + 1} · ${x.label}`))))
        : el("p", { class: "w-hint" }, "No images attached: the prompt alone."),
      el("pre", { class: "w-sent-prompt", tabindex: "0", "aria-label": `${title}: the prompt` }, r.prompt));
    const trigger = document.activeElement;
    const dlg = modal(el("div", { class: "w-art w-sent" },
      el("h2", {}, "What was sent to AI"),
      el("p", { class: "w-hint" }, item.label),
      last ? block("Last request", last, `${new Date(last.time).toLocaleTimeString()} · ${last.model} · ${last.size} · ${last.quality} · ${last.outcome}`)
        : el("p", { class: "w-hint" }, "Nothing has been sent for this panel in this session. Requests are kept until you reload, never in the project."),
      block(last ? "Next request, if you draw it again" : "Next request, if you draw it", next, `${model} · ${next.size} · ${st.artQuality}`),
      el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Close"))),
    { label: "What was sent to AI", onClose: () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    } });
    requestAnimationFrame(() => dlg.box.querySelector(".w-btn")?.focus());
  }
  function showScenePrompt(sceneId) {
    const first = plan().find((item) => item.sceneId === sceneId);
    if (first) showSent(first.key);
    else api.notify("Write a line in this scene to preview its first manga prompt.");
  }

  return { button, open, panelMenu, showSent, showScenePrompt, hasAny: () => plan().some((x) => x.hasArt), isRunning: () => !!run, destroy() { stop(); dialog?.close(); } };
}
