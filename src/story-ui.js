import { esc } from "./art.js";
import { button, field, area, select } from "./ui.js";
import { scopeContent } from "./scope-view.js";
import { sceneStoryContext } from "./story-assistant.js";
import {
  syncBaseline,
  syncIntent,
  sceneSyncFingerprint,
  planSceneSync,
} from "./scene-sync.js";

async function api(path, body, signal) {
  let response;
  try {
    response = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(
      "The local server is unavailable. Start Mangamation and try again.",
    );
  }
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Restart the local server to enable story improvement.");
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(
      new Error(result.error || "The scene request could not finish."),
      { status: response.status },
    );
  return result;
}
export function createStoryTools({
  getContext,
  openModal,
  closeModal,
  saveModal,
  applyProject,
  notify,
  onConnectionChanged = async () => {},
  basicSync,
}) {
  let job = null,
    interaction = 0;
  const directions = new Map();
  function onClose() {
    interaction++;
    if (job?.pending) {
      job.cancelled = true;
      job.abort.abort();
    }
  }
  function current(owner) {
    const c = getContext();
    if (
      c.projectId !== owner.projectId ||
      c.scene?.id !== owner.sceneId ||
      sceneSyncFingerprint(c.project, c.scene) !== owner.source
    )
      throw new Error(
        "The scene or graph changed. Open Sync again for the latest version.",
      );
    return c;
  }
  async function synchronize() {
    const token = ++interaction,
      c = getContext();
    if (!c.scene) return;
    const owner = {
      projectId: c.projectId,
      sceneId: c.scene.id,
      source: sceneSyncFingerprint(c.project, c.scene),
    };
    let status;
    try {
      status = await api("/api/story/status");
    } catch (error) {
      if (token !== interaction) return;
      openModal(
        "Sync unavailable",
        `<p>${esc(error.message)}</p><p>Basic Sync can still match explicit relationship sentences and create layout previews.</p>${button("basic-sync", "Use basic Sync", "", "secondary")}`,
      );
      return;
    }
    if (token !== interaction) return;
    current(owner);
    const intent = syncIntent(c.project, c.scene),
      change =
        intent.textChanged && intent.graphChanged
          ? "Both story and graph have changed."
          : intent.graphChanged
            ? "Graph edits will revise the story and its manga plan."
            : "Your story will update the graph and its manga plan.";
    openModal(
      "Sync scene",
      `<p class="modal-intro"><strong>${esc(c.scene.title)}</strong><br>${change}</p>${select(
        "Use edits from",
        "authority",
        [
          { id: "text", name: "Story → graph + manga" },
          { id: "graph", name: "Graph → story + manga" },
          { id: "merge", name: "Both · ask about conflicts" },
        ],
        intent.authority,
      )}${area("Direction or clarification (optional)", "direction", directions.get(owner.projectId + owner.sceneId) || "", 'maxlength="2000" placeholder="For example: Juni is an enemy of both Mika and Ren. Keep the scene at the station."')}${!status.configured ? field("OpenAI API key", "apiKey", "", "password", 'required minlength="16" maxlength="512" autocomplete="off"') + '<p class="modal-note">Natural-language syncing needs an OpenAI connection. The key stays in this local server’s memory.</p>' : '<p class="modal-note">Uses your connected OpenAI account.</p>'}<p class="modal-note">Review story changes, relationship evidence and visual panel beats before applying. Selected scene text, graph, persona descriptions, the last synced version and short neighboring excerpts go to OpenAI (${esc(status.model)}). API charges apply.</p><div class="basic-sync-option">${button("basic-sync", "Use basic Sync", "", "small")}<span>Explicit names and relationship phrases only; layout previews.</span></div>`,
      async (data) => {
        const direction = String(data.get("direction") || "");
        directions.set(owner.projectId + owner.sceneId, direction);
        if (!status.configured) {
          const input = document.querySelector('#modal-form [name="apiKey"]');
          await api("/api/image-models/connect", {
            apiKey: String(data.get("apiKey") || ""),
          });
          if (input) input.value = "";
          await onConnectionChanged();
        }
        if (token !== interaction) return;
        await generate(owner, String(data.get("authority")), direction);
      },
      { submit: status.configured ? "Review with AI" : "Connect & review" },
    );
  }
  async function generate(owner, authority, direction) {
    const c = current(owner);
    if (direction.length > 2000)
      throw new Error(
        "Keep your direction and answers under 2,000 characters.",
      );
    const run = (job = {
      ...owner,
      authority,
      direction,
      abort: new AbortController(),
      pending: true,
      cancelled: false,
    });
    openModal(
      "Syncing scene…",
      `<p role="status">Reading the story and graph, then planning drawable moments…</p><p class="modal-note">Nothing changes until you apply the review.</p>${button("cancel-story", "Stop request", "", "secondary")}`,
    );
    try {
      const response = await api(
        "/api/story/sync",
        {
          context: sceneStoryContext(c.project, c.scene),
          baseline: syncBaseline(c.scene),
          authority,
          direction,
        },
        run.abort.signal,
      );
      run.pending = false;
      if (!run.cancelled) review(response.revision, run);
    } catch (error) {
      run.pending = false;
      if (!run.cancelled)
        openModal(
          "Scene sync unavailable",
          `<p role="alert">${esc(error.message)}</p><p>Your story has not changed.</p>${button(error.status === 401 ? "image-settings" : "sync", error.status === 401 ? "Reconnect OpenAI" : "Try again", "", "primary")}${button("basic-sync", "Use basic Sync", "", "small")}`,
        );
    }
  }
  function review(proposal, owner) {
    const c = current(owner);
    if (proposal.questions.length) {
      openModal(
        "Clarify before syncing",
        `<p>These points affect the graph or scene. Nothing has changed.</p><ul>${proposal.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>${area("Your answers", "answers", "", 'required maxlength="1500"')}<p class="modal-note">Reviewing your answers makes another OpenAI request.</p>`,
        (data) =>
          generate(
            owner,
            owner.authority,
            [owner.direction, "Author clarification: " + data.get("answers")]
              .filter(Boolean)
              .join("\n"),
          ),
        { submit: "Review answers" },
      );
      return;
    }
    const planned = planSceneSync(
      c.project,
      owner.sceneId,
      proposal,
      owner.source,
      owner.authority,
      owner.direction,
    );
    const changes = planned.changes,
      name = (id) =>
        planned.project.personas.find((p) => p.id === id)?.name || id;
    openModal(
      "Review scene sync",
      `<div class="sync-review"><p>${esc(proposal.summary)}</p><section><h3>Graph</h3>${changes.relationships.length || proposal.newPersonas.length ? `<ul>${proposal.newPersonas.map((p) => `<li>Add <strong>${esc(p.name)}</strong> · “${esc(p.evidence)}”</li>`).join("")}${changes.relationships.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>` : "<p>Graph kept as it is.</p>"}${proposal.relationshipUpdates.length ? `<details><summary>Story evidence</summary><ul>${proposal.relationshipUpdates.map((r) => `<li>${esc(name(r.from))} ↔ ${esc(name(r.to))}: “${esc(r.evidence)}”<br>${esc(r.reason)}</li>`).join("")}</ul></details>` : ""}${planned.addedCast.length ? `<p>Added to this scene: ${planned.addedCast.map(esc).join(", ")}.</p>` : ""}${changes.newNet ? "<p>A new net starts at this scene; earlier story time stays unchanged.</p>" : ""}${changes.affectedScenes.length ? `<p class="sync-impact">Also affects: ${changes.affectedScenes.map(esc).join(", ")}. Sync those scenes to update their writing.</p>` : ""}</section><section><h3>Story</h3><div class="sync-diff"><div><h4>Current</h4><pre>${esc(c.scene.draft) || "(empty)"}</pre></div><div><h4>After sync</h4><pre>${esc(proposal.draft)}</pre></div></div></section><section><h3>Manga · ${proposal.panelPlan.length} planned panels</h3><p>Visual beats, ready for artwork. Images are generated separately.</p><ol class="panel-plan-review">${proposal.panelPlan.map((p) => `<li><strong>${esc(p.beat)}</strong><span>${esc(p.shot)} · ${p.cast.map(name).map(esc).join(", ") || "Setting"}</span><p>${esc(p.visual)}</p>${p.dialogue ? `<blockquote>${esc(p.dialogue)}</blockquote>` : ""}<details><summary>Source passage</summary><p>${esc(p.source)}</p></details></li>`).join("")}</ol>${planned.savedArtwork ? `<p>${planned.savedArtwork} existing image(s) remain in Saved artwork because the panel plan changed.</p>` : ""}</section><details class="revision-scope"><summary>Scene scope</summary>${scopeContent({ ...proposal.scope, questions: [] })}</details></div>`,
      () => {
        const fresh = current(owner),
          result = planSceneSync(
            fresh.project,
            owner.sceneId,
            proposal,
            owner.source,
            owner.authority,
            owner.direction,
          );
        saveModal(
          () => applyProject(result),
          "Story, graph and manga plan synced. Undo restores them together.",
        );
      },
      { wide: true, submit: "Apply sync" },
    );
  }
  return {
    onClose,
    actions: {
      sync: synchronize,
      "basic-sync": () => {
        closeModal();
        basicSync();
      },
      "cancel-story": () => {
        onClose();
        closeModal();
        notify(
          "Request stopped. Your story is unchanged. Work already performed may still be billed.",
        );
      },
    },
  };
}
