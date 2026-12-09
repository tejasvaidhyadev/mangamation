// AI artwork for the Writing view's manga: the panels are drawn by the image model
// directly in the browser with scene board context. Drawing and the prompt
// preview both use the same request builder. Lettering stays editable on top.

import { el, modal, popover, closePopover } from "./writing-dom.js";
import { expandMangaBuildTargets, previewMangaBuildRequests, preflightMangaBuild, mangaBuildCapacityIssues } from "./manga-build-plan.js";
import { readArtwork, ArtworkCapacityError } from "../media.js";
import { mangaBuildPlan } from "./manga-render.js";
import { drawButton, drawQueue, drawSummary, aiRequestFor, serviceBody, photosIn } from "./manga-ai-plan.js";
import { artworkTarget, targetKey, findArtworkItem, captureArtworkJob, prepareArtworkRequest, saveArtworkJob, assertArtworkSaveCapacity, ArtworkJobError, isCoverTarget, useBuiltinCover } from "./art-job.js";
import { mangaArtworkStatus, mangaRenderKey } from "./manga-status.js";
import { deleteMangaPanel, restoreMangaPanels, useBuiltinMangaPanel } from "./manga-panels.js";
import { mangaBuildProgress, awaitBuildStep, yieldBuildStep } from "./manga-build-runtime.js";

import { artworkNeedsFitting, captureArtworkFitJob, prepareArtworkFitRequest, finishArtworkFit, saveArtworkFit } from "./manga-art-fit.js";

import { connectKey, imageStatus, generateImage } from "./writing-ai.js";

export function createArtTools(w) {
  const { api, st } = w;
  st.showArt ??= true;
  st.artQuality ??= "medium";
  // what each panel's last request sent (prompt and images), for this session only:
  // UI state, never saved in the project
  st.aiSent ??= {};
  let status = null, statusError = "", run = null, dialog = null, destroyed = false, lastFailure = null;
  let progressNodes = null;
  // Keep at most one completed response when storage rejects it. Continuing
  // retries its atomic save, not its paid request. Never persist it in a book.
  let pendingSave = null;

  const refresh = async () => {
    try { status = imageStatus(); statusError = ""; } catch (e) { status = null; statusError = e.message; }
  };
  // the plan is worked out again only when the story or the art changes (the
  // toolbar asks for it on every render)
  let planCache = { key: "", plan: [] };
  const plan = () => {
    const p = api.project, rtl = false;
    if (pendingSave && pendingSave.owner !== (api.projectId ?? p)) pendingSave = null;
    const key = mangaRenderKey(p, { rtl });
    if (key !== planCache.key) planCache = { key, plan: mangaArtworkStatus(p, { rtl, plan: mangaBuildPlan(p, { rtl }) }).items };
    if (pendingSave) {
      try {
        const item = findArtworkItem(planCache.plan, pendingSave.job);
        const current = item && (pendingSave.kind === "fit"
          ? captureArtworkFitJob(p, planCache.plan, item, pendingSave.job.options)
          : captureArtworkJob(p, planCache.plan, item, pendingSave.job.options));
        if (!current || current.source !== pendingSave.job.source || current.previousArt !== pendingSave.job.previousArt ||
            pendingSave.kind === "fit" && (current.sourceData !== pendingSave.job.sourceData ||
              Math.abs(current.targetAspect - pendingSave.job.targetAspect) > .00001)) pendingSave = null;
      } catch { pendingSave = null; }
    }
    return planCache.plan;
  };
  const requestJob = item => captureArtworkJob(api.project, plan(), item, {
    model: st.artModel || status?.models?.[0]?.id || imageStatus().models?.[0]?.id,
    quality: st.artQuality,
  });
  const owner = () => api.projectId ?? api.project;
  const sentKey = item => `${api.projectId || ""}:${targetKey(item)}`;
  function emitBuild() {
    if (run) { api.setMangaBuildState?.(mangaBuildProgress(run)); return; }
    const items = plan(), pending = items.filter(item => !item.hasArt || item.outdated || item.needsFit).length;
    api.setMangaBuildState?.({ running: false, total: items.length,
      completed: items.length - pending, pending, message: lastFailure?.message || "" });
  }
  function updateProgress() {
    if (!run || destroyed) return;
    const progress = mangaBuildProgress(run);
    if (progressNodes) {
      progressNodes.phase.textContent = progress.message;
      progressNodes.timing.textContent = progress.timing;
      progressNodes.stop.disabled = run.abort.signal.aborted;
      progressNodes.stop.textContent = run.abort.signal.aborted ? "Stopping…" : "Stop";
    }
    emitBuild();
  }
  function setPhase(currentRun, phase) {
    currentRun.phase = phase; currentRun.phaseStartedAt = Date.now();
    updateProgress();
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
  async function open(only = null, fitOnly = false) {
    closePopover();
    await refresh();
    if (destroyed) return;
    // An explicit panel redraw is a new request, even for the same target as
    // a completed background extension. Only Continue resumes that response.
    if (pendingSave && (only || fitOnly && pendingSave.kind !== "fit")) pendingSave = null;
    dialog?.close();
    dialog = modal(el("div", { class: "w-art" }), { label: "Build manga", onClose: () => {
      dialog = null; progressNodes = null;
    } });
    dialog.only = only;
    dialog.fitOnly = fitOnly;
    paint();
  }
  /** (Re)draw the sheet's content for the current state. */
  function paint() {
    if (!dialog) return;
    const box = dialog.box.firstChild;
    const head = el("h2", {}, "Build manga");
    const close = (label = "Cancel") => el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, label);
    if (run) {
      progressNodes = {
        phase: el("p", { role: "status", "aria-live": "polite" }),
        timing: el("p", { class: "w-hint" }),
        stop: el("button", { type: "button", class: "w-btn w-danger", onclick: () => stop() }, "Stop"),
      };
      box.replaceChildren(head,
        el("div", { class: "w-art-progress" }, progressNodes.phase, progressNodes.timing,
          el("p", { class: "w-hint" }, "Generation runs on OpenAI and can take a few minutes per image. Elapsed time is not a completion estimate. Stop cancels the current request and keeps saved images."),
          run.error ? el("p", { class: "w-error" }, run.error) : null),
        el("div", { class: "w-row w-end" },
          el("button", { type: "button", class: "w-btn", onclick: () => dialog.close() }, "Keep drawing in the background"),
          progressNodes.stop));
      updateProgress();
      return;
    }
    progressNodes = null;
    const all = plan();
    // While staging, the scene visible on the board is the scene to rebuild.
    // A focused document instead follows the selected writing/manga scene.
    const scene = st.leftMode === "stager" && !st.documentFocus ? w.currentScene() : w.rightScene();
    const only = dialog.only ? all.filter((x) => dialog.only.some(target => target.sceneId === x.sceneId && target.key === x.key)) : null;
    if (!status) {
      box.replaceChildren(head, el("p", { class: "w-error" }, statusError || "The image service is not available."),
        el("div", { class: "w-row w-end" }, close("Close")));
      return;
    }
    // the cost first, in one line; everything else has a default and waits under Options
    const summary = el("p", { class: "w-art-summary", role: "status", "aria-live": "polite" });
    const model = el("select", { "aria-label": "Image model" }, ...(status.models || []).map((m) => el("option", { value: m.id, selected: m.id === st.artModel }, m.name)));
    const quality = el("select", { "aria-label": "Quality" }, ...["low", "medium", "high"].map((q) => el("option", { value: q, selected: q === st.artQuality }, q)));
    const counts = { fit: all.filter(item => item.needsFit).length, missing: expandMangaBuildTargets(api.project, all).length, scene: drawQueue(all, "scene", scene?.id).length, cover: drawQueue(all, "cover").length, all: all.length };
    const defaultScope = counts.fit && (dialog.fitOnly || !all.some(item => !item.hasArt || item.outdated)) ? "fit" : "missing";
    const choice = (value, label) => el("label", { class: "w-check" },
      el("input", { type: "radio", name: "w-art-scope", value, checked: value === defaultScope, disabled: !counts[value] }), ` ${label} (${counts[value]})`);
    const scopes = only ? null : el("fieldset", { class: "w-art-scopes" }, el("legend", {}, "Which images"),
      choice("missing", "Missing, outdated, or dependent images"),
      counts.fit ? choice("fit", "Fit saved pictures to pages") : null,
      scene ? choice("scene", `Redraw only “${scene.title}”`) : null,
      choice("cover", "Redraw the book cover"),
      choice("all", "Redraw every panel and the cover"));
    const selectedScope = () => only ? "panel" : scopes?.querySelector("input:checked")?.value || "missing";
    const queue = () => {
      if (selectedScope() === "fit") return all.filter(item => item.needsFit);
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
      summary.textContent = selectedScope() === "fit"
        ? `Extend ${n} picture background${n === 1 ? "" : "s"} to fill the pages · originals preserved · billed to your OpenAI account`
        : drawSummary(n, quality.value, photosIn(api.project, queued), queued.filter(isCoverTarget).length);
      const capacity = mangaBuildCapacityIssues(api.project, all, queued);
      const requests = (capacity.length || selectedScope() === "fit" ? [] : previewMangaBuildRequests(api.project, all, { targets: queued, scope: selectedScope() }))
        .map(({ item, job }) => ({ item, request: job.request }));
      const omitted = requests.flatMap(({ item, request }) => (request.omittedReferences || [])
        .map(ref => ({ ...ref, scene: isCoverTarget(item) ? "Book cover" : api.project.scenes.find(scene => scene.id === item.sceneId)?.title || "Scene" })));
      const overflow = requests.filter(({ request }) => request.promptOverflow);
      const referenceIssues = [...new Set(requests.flatMap(({ request }) => (request.referenceIssues || []).map(issue => `${issue.label}: ${issue.reason}`)))];
      const unique = [...new Map(omitted.map(ref => [`${ref.scene}:${ref.label}`, ref])).values()];
      const blockedReferences = unique.some(ref => ref.required);
      const blocked = capacity.length > 0 || blockedReferences || overflow.length > 0 || referenceIssues.length > 0;
      omissions.replaceChildren(...[
        ...capacity.map(message => el("p", {}, message)),
        ...(referenceIssues.length ? [el("p", {}, "Resolve these image references before generating:"), el("ul", {}, ...referenceIssues.map(issue => el("li", {}, issue)))] : []),
        ...(overflow.length ? [el("p", {}, "Generation is blocked because these panels exceed the 8,000-character image prompt limit. Lengthen the scene on the timeline or shorten its content; nothing will be cut silently."),
          el("ul", {}, ...overflow.map(({ item, request }) => el("li", {}, `${item.label} · ${request.promptOverflow.characters.toLocaleString()} characters`)))] : []),
        ...(unique.length ? [
        el("p", {}, blockedReferences
          ? "Some selected references exceed the limit of four author images. Generation is blocked until you mark an image Board only or choose fewer visible characters. The automatic staging guide is additional and does not use this allowance."
          : "These extra scene images will not be sent because the four-author-image limit is reached:"),
        el("ul", {}, ...unique.map(ref => el("li", {}, `${ref.scene} · ${ref.label}${ref.required ? " (required)" : ""}`))),
      ] : []),
      ]);
      draw.disabled = !n || blocked;
    };
    scopes?.addEventListener("change", () => { pendingSave = null; update(); });
    quality.addEventListener("change", () => { pendingSave = null; update(); });
    model.addEventListener("change", () => { pendingSave = null; });
    update();
    // el() skips null children; the DOM's replaceChildren would print "null"
    box.replaceChildren(...[head,
      lastFailure ? el("p", { class: "w-error", role: "alert" }, `${lastFailure.scope} stopped after ${lastFailure.done} of ${lastFailure.total} images. Saved images are kept. ${lastFailure.message}`) : null,
      pendingSave ? el("p", { class: "w-hint" }, "The completed image is kept in this tab. Free storage, then Continue building to retry its save without another image request. It stays available after closing this window, until you reload, change the panel or choose a different build.") : null,
      summary, omissions,
      el("p", { class: "w-hint" }, "Fit saved pictures extends only surrounding scenery and restores the original drawing over it. New panel builds may use an additional request to fit the exact page frame. Whole-book builds include the cover last. References and guides go to OpenAI; attached images add input cost. Right-click a picture and choose What was sent to AI to inspect its request."),
      key ? el("label", { class: "w-art-key" }, el("span", {}, "Your OpenAI key (kept in this tab’s memory only, never in projects)"), key) : null,
      err,
      el("details", { class: "w-art-options" }, el("summary", {}, "Options"),
        el("div", { class: "w-row" }, el("label", {}, "Model ", model), el("label", {}, "Quality ", quality)),
        scopes),
      el("div", { class: "w-row w-end" }, close(pendingSave ? "Close" : "Cancel"), draw)].filter(Boolean));
    requestAnimationFrame(() => (key || draw).focus());
  }

  /** Draw the panels with these keys, one after another (the service takes one request at a time). */
  async function start(targets, scope = "panel") {
    if (run || destroyed) return;
    if (pendingSave && !targets.some(target => targetKey(target) === targetKey(pendingSave.job))) pendingSave = null;
    const abort = new AbortController(), projectOwner = owner();
    const startedAt = Date.now();
    const currentRun = { total: targets.length, done: 0, label: "Checking requested images", abort, error: "",
      phase: "preparing", startedAt, phaseStartedAt: startedAt };
    run = currentRun;
    lastFailure = null;
    st.showArt = true;
    let made = 0;
    const ticker = setInterval(updateProgress, 1000);
    try {
      w.refresh(); paint(); emitBuild();
      await yieldBuildStep(abort.signal);
      const items = plan();
      const queued = scope === "fit" ? targets.filter(target => findArtworkItem(items, target)?.needsFit) : preflightMangaBuild(api.project, items, { targets, scope });
      currentRun.total = queued.length;
      const selected = items.filter(item => queued.some(target => targetKey(item) === targetKey(target)));
      w.log?.("ai_draw_started", { count: queued.length, scope, backgroundPhoto: photosIn(api.project, selected) > 0, backgroundPhotos: photosIn(api.project, selected) });
      updateProgress();
      for (const target of queued) {
        if (destroyed || abort.signal.aborted || owner() !== projectOwner) break;
        let record = null;
        try {
          const item = findArtworkItem(plan(), target);
          if (!item) throw new ArtworkJobError("A queued image changed. Open Build manga again for the current book.");
          const capacity = mangaBuildCapacityIssues(api.project, plan(), [item]);
          if (capacity.length) throw new ArtworkJobError(capacity.join(" "));
          currentRun.label = item.label;
          if (pendingSave && pendingSave.owner === projectOwner && targetKey(pendingSave.job) === targetKey(item)) {
            const completed = pendingSave;
            record = completed.record;
            setPhase(currentRun, "saving");
            await yieldBuildStep(abort.signal);
            if (destroyed || owner() !== projectOwner) break;
            saveCompleted(completed.kind, projectOwner, completed.job, completed.asset, record);
            made++; currentRun.done++; emitBuild();
            const updated = findArtworkItem(plan(), item);
            if (completed.kind !== "fit" && updated && artworkNeedsFitting(api.project, updated)) await fitPicture(updated, currentRun, projectOwner);
            continue;
          }
          if (scope === "fit" || scope === "missing" && item.needsFit && !item.outdated) {
            await fitPicture(item, currentRun, projectOwner);
            made++; currentRun.done++; emitBuild();
            continue;
          }
          setPhase(currentRun, "preparing");
          await yieldBuildStep(abort.signal);
          const job = requestJob(item);
          assertArtworkSaveCapacity(api.project, job, { fittedOutput: !!item.frame });
          const prepared = await prepareArtworkRequest(job, { signal: abort.signal });
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) break;
          const { sent, body: request } = prepared;
          record = st.aiSent[sentKey(item)] = { time: Date.now(), model: request.model, size: request.size,
            quality: request.quality, prompt: sent.prompt, references: sent.references,
            omittedReferences: sent.omittedReferences || [], outcome: "sending" };
          setPhase(currentRun, "generating");
          const result = await awaitBuildStep(generateImage(request, abort.signal), abort.signal);
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) { record.outcome = "not applied: build stopped or project changed"; break; }
          setPhase(currentRun, "saving");
          await yieldBuildStep(abort.signal);
          const blob = await awaitBuildStep(fetch(result.data, { signal: abort.signal }).then(response => response.blob()), abort.signal);
          const asset = await awaitBuildStep(readArtwork(new File([blob], `${isCoverTarget(item) ? "AI cover" : "AI panel"} ${item.label}.webp`.slice(0, 180), { type: blob.type || "image/webp" })), abort.signal);
          if (destroyed || abort.signal.aborted || owner() !== projectOwner) { record.outcome = "not applied: build stopped or project changed"; break; }
          saveCompleted("drawing", projectOwner, job, asset, record);
          made++; currentRun.done++; emitBuild();
          const updated = findArtworkItem(plan(), item);
          if (updated && artworkNeedsFitting(api.project, updated)) await fitPicture(updated, currentRun, projectOwner);
        } catch (error) {
          if (record) record.outcome = record.outcome === "drawn and saved"
            ? "drawing saved; background fitting unfinished" : abort.signal.aborted ? "stopped" : "not applied: " + error.message;
          if (destroyed || error.name === "AbortError" || abort.signal.aborted || owner() !== projectOwner) break;
          currentRun.error = `${currentRun.label}: ${error.message}`;
          // Resume is explicit. Never spend on further panels after a failed request.
          break;
        }
      }
    } catch (error) {
      if (!abort.signal.aborted && !destroyed && owner() === projectOwner) currentRun.error = error.message;
    } finally {
      clearInterval(ticker);
      if (currentRun.error && !abort.signal.aborted && !destroyed && owner() === projectOwner)
        lastFailure = { message: currentRun.error, done: currentRun.done, total: currentRun.total,
          scope: ({ fit: "Picture fitting", missing: "Whole-book build", all: "Whole-book redraw", scene: "Scene build", panel: "Selected image build", cover: "Cover build" })[scope] || "Build" };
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
      api.notify(stopped ? `Stopped. ${made} image${made === 1 ? "" : "s"} saved; finished images are kept.` : `${made} image${made === 1 ? "" : "s"} ${scope === "fit" ? "fitted" : "generated"} and saved.`);
    }
  }

  async function fitPicture(item, currentRun, projectOwner) {
    const signal = currentRun.abort.signal;
    currentRun.label = `${item.label} · extending background`;
    setPhase(currentRun, "preparing");
    const job = captureArtworkFitJob(api.project, plan(), item, {
      model: st.artModel || status?.models?.[0]?.id || imageStatus().models?.[0]?.id, quality: st.artQuality,
    });
    assertArtworkSaveCapacity(api.project, job, { fit: true });
    const { sent, body } = await prepareArtworkFitRequest(job, { signal });
    signal.throwIfAborted();
    if (destroyed || owner() !== projectOwner) throw new ArtworkJobError("The project changed. No background request was sent.");
    const record = st.aiSent[sentKey(item)] = { time: Date.now(), model: body.model, size: body.size,
      quality: body.quality, prompt: sent.prompt, references: sent.references, omittedReferences: [], outcome: "sending" };
    try {
      setPhase(currentRun, "generating");
      const result = await awaitBuildStep(generateImage(body, signal), signal);
      setPhase(currentRun, "saving");
      const blob = await awaitBuildStep(fetch(result.data, { signal }).then(response => response.blob()), signal);
      const background = await awaitBuildStep(readArtwork(new File([blob], "Extended manga background.webp", { type: blob.type || "image/webp" })), signal);
      const fitted = await finishArtworkFit(job, background.data, { signal });
      signal.throwIfAborted();
      if (destroyed || owner() !== projectOwner) throw new ArtworkJobError("The project changed. The fitted picture was not applied.");
      saveCompleted("fit", projectOwner, job, fitted, record);
    } catch (error) { record.outcome = signal.aborted ? "stopped" : `not applied: ${error.message}`; throw error; }
  }

  function saveCompleted(kind, projectOwner, job, asset, record) {
    try {
      if (kind === "fit") saveArtworkFit(api, projectOwner, job, asset);
      else saveArtworkJob(api, projectOwner, job, asset, { rtl: false });
      pendingSave = null;
      record.outcome = kind === "fit" ? "background extended; original drawing restored and saved" : "drawn and saved";
    } catch (error) {
      pendingSave = error instanceof ArtworkCapacityError ? { kind, owner: projectOwner, job, asset, record } : null;
      throw error;
    }
  }

  function stop() { pendingSave = null; run?.abort.abort(); updateProgress(); }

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
    try { next = item.needsFit
      ? (await prepareArtworkFitRequest(captureArtworkFitJob(api.project, plan(), item, { model: st.artModel, quality: st.artQuality }))).sent
      : (await prepareArtworkRequest(requestJob(item), { preview: true })).sent; }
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
      r.referenceIssues?.length ? el("p", { class: "w-error" }, `Generation blocked: ${r.referenceIssues.map(issue => `${issue.label}: ${issue.reason}`).join("; ")}`) : null,
      r.omittedReferences?.length ? el("div", { class: "w-hint" },
        el("p", {}, r.omittedReferences.some(ref => ref.required) ? "Generation blocked: required references exceed the limit of four author images. The staging guide has a separate allowance." : "Not sent because of the four-author-image limit:"),
        el("ul", {}, ...r.omittedReferences.map(ref => el("li", {}, `${ref.label}${ref.required ? " (required)" : ""}`)))) : null,
      el("pre", { class: "w-sent-prompt", tabindex: "0", "aria-label": `${title}: the prompt` }, r.prompt));
    const trigger = document.activeElement;
    const dlg = modal(el("div", { class: "w-art w-sent" },
      el("h2", {}, "What was sent to AI"),
      el("p", { class: "w-hint" }, item.label),
      last ? block("Last request", last, `${new Date(last.time).toLocaleTimeString()} · ${last.model} · ${last.size} · ${last.quality} · ${last.outcome}`)
        : el("p", { class: "w-hint" }, `Nothing has been sent for this ${isCoverTarget(item) ? "cover" : "panel"} in this session. Requests are kept until you reload, never in the project.`),
      block(item.needsFit ? "Next request, to fit this picture" : last ? "Next request, if you draw it again" : "Next request, if you draw it", next, `${model} · ${next.size} · ${st.artQuality}`),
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

  return { button, open, fit: () => open(null, true), build: () => open(), panelMenu, showSent, showScenePrompt, hasAny: () => plan().some((x) => x.hasArt), isRunning: () => !!run, destroy() { destroyed = true; stop(); dialog?.close(); api.setMangaBuildState?.({ running: false }); } };
}
