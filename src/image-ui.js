import { imagePrompt, needsSync } from "./sync.js";
import { esc } from "./art.js";
import { button, area, select, field } from "./ui.js";
import { readArtwork } from "./media.js";
const drafts = new Map();
let status = null,
  statusError = "",
  job = null;
const models = [
  { id: "gpt-image-2.5-flare", name: "GPT Image 2.5 · Flare" },
  { id: "gpt-image-2.5-sunburst", name: "GPT Image 2.5 · Sunburst" },
];
function draftFor(scene, panel, projectId) {
  const key = `${projectId}:${panel.id}`;
  if (!drafts.has(key))
    drafts.set(key, {
      prompt: "",
      model: models[0].id,
      size: "1536x1024",
      quality: "medium",
      style: "Manga ink",
      reference: panel.artwork
        ? "current"
        : scene.panels[scene.panels.indexOf(panel) - 1]?.artwork
          ? "previous"
          : "none",
    });
  return drafts.get(key);
}
export function renderImageControls(project, u, scene, panel) {
  const d = draftFor(scene, panel, u.projectId),
    owned = job?.projectId === u.projectId && job?.panelId === panel.id;
  const ready = status?.configured,
    pending = job?.pending;
  return `<div class="image-controls"><div class="model-status"><span class="connection-dot ${ready ? "connected" : ""}"></span><span>${ready ? "OpenAI configured" : statusError ? "Image service offline" : "Connect an image model"}</span>${button("image-settings", "Settings", "", "small")}</div>
    <div class="generation-fields" data-image-panel="${esc(u.projectId)}:${panel.id}">${area("Additional direction (optional)", "image-prompt", d.prompt, 'rows="5" maxlength="6000" placeholder="The scene text and graph are included automatically…" data-image-field="prompt"')}${select("Style", "image-style", ["Manga ink", "Cinematic illustration", "Watercolor", "No added style"], d.style).replace("<select", '<select data-image-field="style"')}${select("Image model", "image-model", status?.models || models, d.model).replace("<select", '<select data-image-field="model"')}<div class="form-row">${select(
      "Size",
      "image-size",
      [
        { id: "1536x1024", name: "Landscape" },
        { id: "1024x1024", name: "Square" },
        { id: "1024x1536", name: "Portrait" },
      ],
      d.size,
    ).replace(
      "<select",
      '<select data-image-field="size"',
    )}${select("Quality", "image-quality", ["low", "medium", "high"], d.quality).replace("<select", '<select data-image-field="quality"')}</div>${select("Keep character design from", "image-reference", [{ id: "none", name: "No image reference" }, ...(panel.artwork ? [{ id: "current", name: "Current panel" }] : []), ...(scene.panels[scene.panels.indexOf(panel) - 1]?.artwork ? [{ id: "previous", name: "Previous panel · continue the same design" }] : [])], d.reference).replace("<select", '<select data-image-field="reference"')}</div>
    <p class="form-help">Your scene text, graph relationships, persona descriptions and selected reference go to OpenAI. API usage is billed to your account.</p>
    ${pending ? `<div class="generation-progress" role="status"><span class="spinner"></span>${owned ? "Creating your image…" : "Creating an image for another panel…"}</div>${button("cancel-image", "Stop request", "", "secondary full")}` : button(needsSync(project, scene) ? "sync" : ready ? "generate-image" : "image-settings", needsSync(project, scene) ? "Sync before generating" : ready ? "Generate image" : "Connect OpenAI", "spark", "primary full")}
    ${owned && job.error ? `<p class="form-error" role="alert">${esc(job.error)}</p>` : ""}
    ${owned && job.asset ? `<div class="generated-result"><div class="result-heading">New image <span>Preview</span></div><img src="${job.asset.data}" alt="Generated artwork preview"><p class="form-help">Apply this result when you're happy with it.</p>${button("apply-image", "Use in this panel", "check", "primary full")}${button("discard-image", "Discard preview", "", "small full")}</div>` : ""}
  </div>`;
}
async function api(path, body, signal) {
  let res;
  try {
    res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error(
      "The local image service is offline. Start Mangamation with npm start, then reconnect.",
    );
  }
  if (!res.headers.get("content-type")?.includes("application/json"))
    throw new Error(
      "The local image service is offline. Start Mangamation with npm start, then reconnect.",
    );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "The image request failed.");
  return data;
}
export function createImageTools({
  getContext,
  render,
  notify,
  openModal,
  closeModal,
  applyArtwork,
}) {
  document.addEventListener("input", (e) => {
    const name = e.target.dataset.imageField,
      owner = e.target.closest("[data-image-panel]");
    if (!name || !owner) return;
    const draft = drafts.get(owner.dataset.imagePanel);
    if (draft)
      draft[name] =
        e.target.type === "checkbox" ? e.target.checked : e.target.value;
  });
  const refreshStatus = async () => {
    try {
      status = await api("/api/image-models/status");
      statusError = "";
    } catch (error) {
      statusError = error.message;
      status = null;
    }
  };
  async function settings() {
    await refreshStatus();
    openModal(
      "Image models",
      `<p class="modal-intro">Connect OpenAI to generate artwork and edit images using a reference. Your key stays in the local server’s memory for this session.</p><div class="settings-status">${status?.configured ? "An API key is configured. Model access is checked on your next request." : "No API key connected."}</div>${statusError ? `<p class="form-error">${esc(statusError)}</p>` : ""}${field("OpenAI API key", "api-key", "", "password", 'autocomplete="off" spellcheck="false" placeholder="Paste your API key" required minlength="16" maxlength="512"')}<p class="form-help">You can also set OPENAI_API_KEY in the local .env file. ${status?.source === "environment" ? "A server environment key is available." : ""}</p>${status?.source === "session" ? button("disconnect-model", "Disconnect session key", "", "secondary small") : ""}`,
      async (data) => {
        status = await api("/api/image-models/connect", {
          apiKey: data.get("api-key").trim(),
        });
        document.querySelector('[name="api-key"]').value = "";
        closeModal();
        render();
        notify("API key configured for this server session.");
      },
      { submit: "Connect for this session" },
    );
  }
  const actions = {
    "image-settings": settings,
    "disconnect-model": async () => {
      status = await api("/api/image-models/disconnect", {});
      closeModal();
      render();
      notify(
        status.configured
          ? "Session key removed. The server environment key is active."
          : "Image model disconnected.",
      );
    },
    "generate-image": async () => {
      if (job?.pending) return;
      const { projectId, project, scene, panel } = getContext();
      if (!scene || !panel) return;
      if (needsSync(project, scene)) {
        notify(
          "Sync this scene before generating artwork so it follows your latest story and graph.",
        );
        return;
      }
      const d = draftFor(scene, panel, projectId);
      const prompt = imagePrompt(project, scene, panel, d);
      const request = {
        prompt,
        model: d.model,
        size: d.size,
        quality: d.quality,
      };
      const referencePanel =
        d.reference === "current"
          ? panel
          : d.reference === "previous"
            ? scene.panels[scene.panels.indexOf(panel) - 1]
            : null;
      if (referencePanel?.artwork)
        request.reference = project.assets[referencePanel.artwork]?.data;
      const abort = new AbortController();
      const current = {
        projectId,
        panelId: panel.id,
        sceneId: scene.id,
        pending: true,
        abort,
        error: "",
        asset: null,
        prompt,
      };
      job = current;
      render();
      try {
        const result = await api("/api/images/generate", request, abort.signal);
        const blob = await (await fetch(result.data)).blob();
        current.asset = await readArtwork(
          new File(
            [blob],
            `Generated panel ${scene.panels.indexOf(panel) + 1}.webp`,
            { type: blob.type },
          ),
        );
        if (abort.signal.aborted) {
          current.asset = null;
          return;
        }
        notify(
          "Image ready. Select the original panel to review and apply it.",
        );
      } catch (error) {
        current.error =
          error.name === "AbortError"
            ? "Request stopped. The provider may still charge for work already started."
            : error.message;
      } finally {
        current.pending = false;
        render();
      }
    },
    "cancel-image": () => job?.abort.abort(),
    "apply-image": () => {
      const context = getContext();
      if (
        !job?.asset ||
        context.projectId !== job.projectId ||
        context.panel?.id !== job.panelId
      ) {
        notify("Select the panel this image was created for.");
        return;
      }
      if (
        needsSync(context.project, context.scene) ||
        imagePrompt(
          context.project,
          context.scene,
          context.panel,
          draftFor(context.scene, context.panel, context.projectId),
        ) !== job.prompt
      ) {
        notify(
          "This scene or panel changed after generation. Sync and generate again before applying this image.",
        );
        return;
      }
      if (applyArtwork(job.asset, job)) {
        job = null;
        render();
        notify("Artwork applied. Undo is available.");
      }
    },
    "discard-image": () => {
      if (!job?.pending) {
        job = null;
        render();
      }
    },
  };
  return { actions, refreshStatus };
}
