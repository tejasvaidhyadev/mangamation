// AI artwork for the Writing view's manga: the panels are drawn by the image model
// directly in the browser with scene board context. Drawing and the prompt
// preview both use the same request builder. Lettering stays editable on top.

import { el, modal, popover, closePopover } from "./writing-dom.js";
import { expandMangaBuildTargets, previewMangaBuildRequests, preflightMangaBuild, mangaBuildCapacityIssues } from "./manga-build-plan.js";
import { readArtwork } from "../media.js";
import { mangaBuildPlan } from "./manga-render.js";
import { drawButton, drawQueue, drawSummary, aiRequestFor, serviceBody, photosIn } from "./manga-ai-plan.js";
import { artworkTarget, targetKey, findArtworkItem, captureArtworkJob, prepareArtworkRequest, saveArtworkJob, ArtworkJobError, isCoverTarget, useBuiltinCover } from "./art-job.js";
import { mangaArtworkStatus, mangaRenderKey } from "./manga-status.js";
import { deleteMangaPanel, restoreMangaPanels, useBuiltinMangaPanel } from "./manga-panels.js";

import { connectKey, imageStatus, generateImage } from "./writing-ai.js";

export function createArtTools(w) {
  const { api, st } = w;
  st.showArt ??= true;
  st.artQuality ??= "medium";
  // what each panel's last request sent (prompt and images), for this session only:
  // UI state, never saved in the project
  st.aiSent ??= {};
  let status = null, statusError = "", run = null, dialog = null, destroyed = false, lastFailure = null;

  const refresh = async () => {
    try { status = imageStatus(); statusError = ""; } catch (e) { status = null; statusError = e.message; }
  };
  // the plan is worked out again only when the story or the art changes (the
  // toolbar asks for it on every render)
  let planCache = { key: "", plan: [] };
  const plan = () => {
    const p = api.project, rtl = false;
    const key = mangaRenderKey(p, { rtl });
    if (key !== planCache.key) planCache = { key, plan: mangaArtworkStatus(p, { rtl, plan: mangaBuildPlan(p, { rtl }) }).items };
    return planCache.plan;
  };
  const requestJob = item => captureArtworkJob(api.project, plan(), item, {
    model: st.artModel || status?.models?.[0]?.id || imageStatus().models?.[0]?.id,
    quality: st.artQuality,
  });
  const owner = () => api.projectId ?? api.project;
  const sentKey = item => `${api.projectId || ""}:${targetKey(item)}`;
  function emitBuild() {
    const items = plan(), pending = drawQueue(items).length;
    api.setMangaBuildState?.({ running: !!run, total: run ? run.total : items.length,
      completed: run ? run.done : items.length - pending, pending,
      message: run?.error || (run ? run.label : lastFailure?.message || "") });
  }

  /** The toolbar button: "✦ Draw with AI (n)", or progress while panels are being drawn. */
  function button() {
    if (run) return el("button", { type: "button", class: "w-btn w-small busy", onclick: () => open(), title: "Follow or stop the manga build" },
      `Building ${Math.min(run.done + 1, run.total)}/${run.total}…`);
    const state = mangaArtworkStatus(api.project, { rtl: false, plan: plan() });
    return el("span", { class: "w-hint", role: "status", title: lastFailure ? `${lastFailure.message} ${state.title}` : state.title },
      lastFailure ? `Build stopped · ${state.text}` : state.text);
  }

  /** Open the sheet; `only` limits it to these panel keys (a tapped panel). */
  async function open(only = null) {
    closePopover();
    await refresh();
    if (destroyed) return;
    dialog?.close();
    dialog = modal(el("div", { class: "w-art" }), { label: "Build manga", onClose: () => { dialog = null; } });
    dialog.only = only;
    paint();
  }
  /** (Re)draw the sheet's content for the current state. */
  function paint() {
    if (!dialog) return;
    const box = dialog.box.firstChild;
    const all = plan();
    // While staging, the scene visible on the board is the scene to rebuild.
    // A focused document instead follows the selected writing/manga scene.
    const scene = st.leftMode === "stager" && !st.documentFocus ? w.currentScene() : w.rightScene();
    const only = dialog.only ? all.filter((x) => dialog.only.some(target => target.sceneId === x.sceneId && target.key === x.key)) : null;
    const head = el("h2", {}, "Build manga");
    const close = (label = "Cancel") => el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, label);
    if (run) {
      box.replaceChildren(head,
        el("div", { class: "w-art-progress", role: "status" },
          el("div", { class: "w-art-bar" }, el("i", { style: { width: `${Math.round((run.done / run.total) * 100)}%` } })),
          el("p", {}, `Drawing image ${Math.min(run.done + 1, run.total)} of ${run.total}`, el("br"), el("small", {}, run.label || "")),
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
    const counts = { missing: expandMangaBuildTargets(api.project, all).length, scene: drawQueue(all, "scene", scene?.id).length, cover: drawQueue(all, "cover").length, all: all.length };
    const choice = (value, label) => el("label", { class: "w-check" },
      el("input", { type: "radio", name: "w-art-scope", value, checked: value === "missing", disabled: !counts[value] }), ` ${label} (${counts[value]})`);
    const scopes = only ? null : el("fieldset", { class: "w-art-scopes" }, el("legend", {}, "Which images"),
      choice("missing", "Missing, outdated, or dependent images"),
      scene ? choice("scene", `Redraw only “${scene.title}”`) : null,
      choice("cover", "Redraw the book cover"),
      choice("all", "Redraw every panel and the cover"));
    const selectedScope = () => only ? "panel" : scopes?.querySelector("input:checked")?.value || "missing";
    const queue = () => {
      const targets = only || drawQueue(all, selectedScope(), scene?.id);
      const expanded = new Set(expandMangaBuildTargets(api.project, all, { targets, scope: selectedScope() }).map(targetKey));
      return all.filter(item => expanded.has(targetKey(item)));
    };
    const omissions = el("div", { class: "w-hint", role: "status" });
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
      const targets = queue().map(artworkTarget);
      if (targets.length) start(targets, dialog.only ? "panel" : scopes?.querySelector("input:checked")?.value || "missing");
    } }, lastFailure ? "Continue building" : "Generate images");
    const update = () => {
      const queued = queue(), n = queued.length;
      summary.textContent = drawSummary(n, quality.value, photosIn(api.project, queued), queued.filter(isCoverTarget).length);
      const capacity = mangaBuildCapacityIssues(api.project, all, queued);
      const requests = (capacity.length ? [] : previewMangaBuildRequests(api.project, all, { targets: queued, scope: selectedScope() }))
        .map(({ item, job }) => ({ item, request: job.request }));
      const omitted = requests.flatMap(({ item, request }) => (request.omittedReferences || [])
        .map(ref => ({ ...ref, scene: isCoverTarget(item) ? "Book cover" : api.project.scenes.find(scene => scene.id === item.sceneId)?.title || "Scene" })));
      const overflow = requests.filter(({ request }) => request.promptOverflow);
      const unique = [...new Map(omitted.map(ref => [`${ref.scene}:${ref.label}`, ref])).values()];
      const blockedReferences = unique.some(ref => ref.required);
      const blocked = capacity.length > 0 || blockedReferences || overflow.length > 0;
      omissions.replaceChildren(...[
        ...capacity.map(message => el("p", {}, message)),
        ...(overflow.length ? [el("p", {}, "Generation is blocked because these panels exceed the 8,000-character image prompt limit. Lengthen the scene on the timeline or shorten its content; nothing will be cut silently."),
          el("ul", {}, ...overflow.map(({ item, request }) => el("li", {}, `${item.label} · ${request.promptOverflow.characters.toLocaleString()} characters`)))] : []),
        ...(unique.length ? [
        el("p", {}, blockedReferences
          ? "Some selected references do not fit the four-image limit. Generation is blocked until you mark an image Board only or choose fewer visible characters. The staging guide also uses one image."
          : "These extra scene images will not be sent because the four-image limit is reached:"),
        el("ul", {}, ...unique.map(ref => el("li", {}, `${ref.scene} · ${ref.label}${ref.required ? " (required)" : ""}`))),
      ] : []),
      ]);
      draw.disabled = !n || blocked;
    };
    scopes?.addEventListener("change", update);
    quality.addEventListener("change", update);
    update();
    // el() skips null children; the DOM's replaceChildren would print "null"
    box.replaceChildren(...[head,
      lastFailure ? el("p", { class: "w-error", role: "alert" }, `${lastFailure.scope} stopped after ${lastFailure.done} of ${lastFailure.total} images. Saved images are kept. ${lastFailure.message}`) : null,
      summary, omissions,
      el("p", { class: "w-hint" }, "Whole-book builds include the cover after the panels. The cover reuses character drawings or generated story panels; each image sends up to four visual references to OpenAI. Attached images add input cost. Right-click the cover or a panel and choose What was sent to AI to inspect its request."),
      key ? el("label", { class: "w-art-key" }, el("span", {}, "Your OpenAI key (kept in this tab’s memory only, never in projects)"), key) : null,
      err,
      el("details", { class: "w-art-options" }, el("summary", {}, "Options"),
        el("div", { class: "w-row" }, el("label", {}, "Model ", model), el("label", {}, "Quality ", quality)),
        scopes),
      el("div", { class: "w-row w-end" }, close(), draw)].filter(Boolean));
    requestAnimationFrame(() => (key || draw).focus());
  }

  /** Draw the panels with these keys, one after another (the service takes one request at a time). */
  async function start(targets, scope = "panel") {
    if (run || destroyed) return;
    const abort = new AbortController(), projectOwner = owner();
    const currentRun = { total: 0, done: 0, label: "", abort, error: "" };
    run = currentRun;
    lastFailure = null;
    st.showArt = true;
    let made = 0;
    try {
      const items = plan();
      currentRun.total = expandMangaBuildTargets(api.project, items, { targets, scope }).length;
      const queued = preflightMangaBuild(api.project, items, { targets, scope });
      const selected = items.filter(item => queued.some(target => targetKey(item) === targetKey(target)));
      w.log?.("ai_draw_started", { count: queued.length, scope, backgroundPhoto: photosIn(api.project, selected) > 0, backgroundPhotos: photosIn(api.project, selected) });
      w.refresh(); paint(); emitBuild();
      for (const target of queued) {
        if (destroyed || abort.signal.aborted || owner() !== projectOwner) break;
        let record = null;
        try {
          const item = findArtworkItem(plan(), target);
          if (!item) throw new ArtworkJobError("A queued image changed. Open Build manga again for the current book.");
          const capacity = mangaBuildCapacityIssues(api.project, plan(), [item]);
          if (capacity.length) throw new ArtworkJobError(capacity.join(" "));
          currentRun.label = item.label;
          paint(); w.refresh(); emitBuild();
          const job = requestJob(item);
          const prepared = await prepareArtworkRequest(job, { signal: abort.signal });
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) break;
          const { sent, body: request } = prepared;
          record = st.aiSent[sentKey(item)] = { time: Date.now(), model: request.model, size: request.size,
            quality: request.quality, prompt: sent.prompt, references: sent.references,
            omittedReferences: sent.omittedReferences || [], outcome: "sending" };
          const result = await generateImage(request, abort.signal);
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) { record.outcome = "not applied: build stopped or project changed"; break; }
          const blob = await (await fetch(result.data, { signal: abort.signal })).blob();
          const asset = await readArtwork(new File([blob], `${isCoverTarget(item) ? "AI cover" : "AI panel"} ${item.label}.webp`.slice(0, 180), { type: blob.type || "image/webp" }));
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) { record.outcome = "not applied: build stopped or project changed"; break; }
          saveArtworkJob(api, projectOwner, job, asset, { rtl: false });
          record.outcome = "drawn and saved";
          made++; currentRun.done++; emitBuild();
        } catch (error) {
          if (record) record.outcome = abort.signal.aborted ? "stopped" : "not applied: " + error.message;
          if (destroyed || error.name === "AbortError" || abort.signal.aborted || owner() !== projectOwner) break;
          currentRun.error = `${currentRun.label}: ${error.message}`;
          // Resume is explicit. Never spend on further panels after a failed request.
          break;
        }
      }
    } catch (error) {
      if (!abort.signal.aborted && !destroyed && owner() === projectOwner) currentRun.error = error.message;
    } finally {
      if (currentRun.error && !abort.signal.aborted && !destroyed && owner() === projectOwner)
        lastFailure = { message: currentRun.error, done: currentRun.done, total: currentRun.total,
          scope: ({ missing: "Whole-book build", all: "Whole-book redraw", scene: "Scene build", panel: "Selected image build", cover: "Cover build" })[scope] || "Build" };
      if (run === currentRun) run = null;
      if (!destroyed) { w.refresh(); emitBuild(); }
    }
    if (destroyed) return;
    const stopped = abort.signal.aborted || owner() !== projectOwner;
    if (currentRun.error && !stopped) {
      paint();
      api.notify(`${made} image${made === 1 ? "" : "s"} saved. ${currentRun.error}`);
    } else {
      dialog?.close();
      api.notify(stopped ? `Stopped. ${made} image${made === 1 ? "" : "s"} saved; finished images are kept.` : `${made} image${made === 1 ? "" : "s"} generated and saved.`);
    }
  }

  function stop() { run?.abort.abort(); }

  /** A tap on a panel in the book: redraw it, or go back to the built-in drawing. */
  function panelMenu(key, x, y, sceneId) {
    const item = findArtworkItem(plan(), { key, sceneId });
    if (!item) return;
    const target = artworkTarget(item);
    const has = !!item.hasArt;
    const cover = isCoverTarget(item);
    popover(x, y, el("div", { class: "w-ghost-menu" },
      el("div", { class: "w-pop-title" }, item.label),
      el("button", { type: "button", class: "w-btn w-small w-primary", disabled: !!run,
        onclick: () => open([target]) }, cover ? has ? "Rebuild the cover" : "Generate the cover" : has ? "Rebuild this panel" : "Generate this panel"),
      has ? el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover(); api.commit(() => {
          if (cover) useBuiltinCover(api.project);
          else useBuiltinMangaPanel(api.project, target);
        }, null, cover ? "Remove generated cover" : "Remove generated image");
      } }, cover ? "Remove generated cover" : "Remove generated image") : null,
      el("button", { type: "button", class: "w-btn w-small", onclick: () => { closePopover(); showSent(target); } }, "What was sent to AI"),
      !cover ? el("button", { type: "button", class: "w-btn w-small w-danger", onclick: () => {
        closePopover(); if (api.commit(() => deleteMangaPanel(api.project, target), null, "Delete manga panel")) {
          w.refresh(); api.notify("Panel deleted. Its writing is kept; Undo restores the panel.");
        }
      } }, "Delete panel") : null,
      api.project.scenes.some(scene => scene.deletedPanelKeys?.length) ? el("button", { type: "button", class: "w-btn w-small", onclick: () => {
        closePopover(); api.commit(() => restoreMangaPanels(api.project), null, "Restore deleted panels");
      } }, "Restore panels") : null,
      el("p", { class: "w-hint" }, cover ? "Tap the cover title or chapter to edit its words. The cover is separate from scene panel counts." : "Tap a caption or balloon to edit its words. Deleting a panel keeps its writing.")));
  }

  /**
   * "What was sent to AI": this panel's last request (this session) and the one
   * Draw would send now, each with its exact prompt and every attached image.
   */
  async function showSent(target) {
    const item = findArtworkItem(plan(), target);
    if (!item) return;
    const projectOwner = owner();
    const last = st.aiSent[sentKey(item)];
    let next;
    try { next = (await prepareArtworkRequest(requestJob(item), { preview: true })).sent; }
    catch (error) { api.notify(error.message); return; }
    if (destroyed || owner() !== projectOwner) return;
    const model = st.artModel || status?.models?.[0]?.id || imageStatus().models?.[0]?.id || "";
    const block = (title, r, meta) => el("section", { class: "w-sent-block", "aria-label": title },
      el("h3", {}, title), el("p", { class: "w-hint" }, meta),
      r.references.length
        ? el("div", { class: "w-sent-refs", role: "list", "aria-label": "Attached images" }, ...r.references.map((x, i) =>
          el("figure", { class: "w-sent-ref", role: "listitem" }, el("img", { src: x.data, alt: `Image ${i + 1}: ${x.label}` }), el("figcaption", {}, `Image ${i + 1} · ${x.label}`))))
        : el("p", { class: "w-hint" }, "No images attached: the prompt alone."),
      r.promptOverflow ? el("p", { class: "w-error" }, `Generation blocked: this full proposed prompt has ${r.promptOverflow.characters.toLocaleString()} characters; the limit is 8,000. Lengthen the scene on the timeline or shorten its content.`) : null,
      r.omittedReferences?.length ? el("div", { class: "w-hint" },
        el("p", {}, r.omittedReferences.some(ref => ref.required) ? "Generation blocked: required references exceed the four-image limit." : "Not sent because of the four-image limit:"),
        el("ul", {}, ...r.omittedReferences.map(ref => el("li", {}, `${ref.label}${ref.required ? " (required)" : ""}`)))) : null,
      el("pre", { class: "w-sent-prompt", tabindex: "0", "aria-label": `${title}: the prompt` }, r.prompt));
    const trigger = document.activeElement;
    const dlg = modal(el("div", { class: "w-art w-sent" },
      el("h2", {}, "What was sent to AI"),
      el("p", { class: "w-hint" }, item.label),
      last ? block("Last request", last, `${new Date(last.time).toLocaleTimeString()} · ${last.model} · ${last.size} · ${last.quality} · ${last.outcome}`)
        : el("p", { class: "w-hint" }, `Nothing has been sent for this ${isCoverTarget(item) ? "cover" : "panel"} in this session. Requests are kept until you reload, never in the project.`),
      block(last ? "Next request, if you draw it again" : "Next request, if you draw it", next, `${model} · ${next.size} · ${st.artQuality}`),
      el("div", { class: "w-row w-end" }, el("button", { type: "button", class: "w-btn", onclick: () => dlg.close() }, "Close"))),
    { label: "What was sent to AI", onClose: () => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    } });
    requestAnimationFrame(() => dlg.box.querySelector(".w-btn")?.focus());
  }
  function showScenePrompt(sceneId) {
    const first = plan().find((item) => item.sceneId === sceneId);
    if (first) showSent(artworkTarget(first));
    else api.notify("Write a line in this scene to preview its first manga prompt.");
  }

  return { button, open, build: () => open(), panelMenu, showSent, showScenePrompt, hasAny: () => plan().some((x) => x.hasArt), isRunning: () => !!run, destroy() { destroyed = true; stop(); dialog?.close(); api.setMangaBuildState?.({ running: false }); } };
}
