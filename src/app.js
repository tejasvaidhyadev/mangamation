import {
  copy,
  newProject,
  exampleProject,
  figureOneProject,
  validateProject,
  orderedScenes,
  exportDraft,
} from "./model.js";
import { initializeSync, refreshChangedPanels } from "./sync.js";
import { MAX_PROJECT_FILE_BYTES } from "./project-limits.js";
import { esc } from "./art.js";
import { renderHeader, button, field } from "./app-ui.js";
import { ProjectLibrary } from "./library.js";
import { openStartupProject } from "./startup-project.js";
import { defaultProject } from "./default-project.js";
import { newSceneAt } from "./writing/writing-model.js";
import { mountWriting } from "./writing/writing-view.js";
import { mangaHTML } from "./writing/manga-export.js";
import { openStoryGenerator, openContinueStory } from "./writing/story-generator-ui.js";
import { unwrittenScenes } from "./ai/story-generator.js";
import { loadExample } from "./example-projects.js";
import { thoughtCloudExampleProject } from "./writing/thought-example.js";
import morphdom from "morphdom";
import { syncEditState, changedSyncDirection } from "./writing/sync-direction.js";
import { initializeSyncTimeline } from "./writing/sync-timeline.js";
import { syncPending } from "./writing/writing-sync.js";
import "./writing/workspace-enhancements.css";

const library = new ProjectLibrary();
const app = document.getElementById("app"),
  modalRoot = document.getElementById("modal-root");
// Read the original storage key only for migration. Existing library records stay intact.
const KEY = "mangamation.studio.v2";
let project,
  projectId = null,
  revision = 0,
  dirty = false,
  saveTimer = null,
  savingPromise = null,
  writingView = null,
  renderedProjectId = null,
  history = [],
  future = [],
  modalReturn = null;
let projectExportUrl = null;
let exampleLoad = null;
let exampleCommitPending = false;
function releaseProjectExport() {
  if (projectExportUrl) URL.revokeObjectURL(projectExportUrl);
  projectExportUrl = null;
}
const u = { saving: false, saveError: false, mangaBuild: null };
let lastEditState = null;
function notify(message, action) {
  const el = document.getElementById("toast");
  el.textContent = message;
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action.label;
    button.addEventListener("click", action.run);
    el.append(button);
  }
  el.classList.add("show");
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => {
    el.classList.remove("show");
    el.querySelector("button")?.remove();
  }, action ? 10000 : 5000);
}
function updateSaveState() {
  const el = document.querySelector(".save-state");
  if (el) {
    el.textContent = u.saveError
      ? "Save failed — export a copy"
      : library.sessionOnly
        ? "Session only — export to keep"
        : dirty || savingPromise
          ? "Saving…"
          : "Saved locally";
    el.classList.toggle("error", u.saveError || library.sessionOnly);
  }
}
function persist({ preserveSyncDirection = false } = {}) {
  const currentEditState = syncEditState(project);
  const direction = changedSyncDirection(lastEditState, currentEditState);
  if (!preserveSyncDirection && direction && syncPending(project).count) {
    project.writing ??= {};
    project.writing.syncDirection = direction;
  }
  lastEditState = currentEditState;
  dirty = true;
  u.saving = true;
  clearTimeout(saveTimer);
  updateSaveState();
  saveTimer = setTimeout(
    () => flushSave().catch((error) => notify(error.message)),
    250,
  );
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (savingPromise) {
    await savingPromise;
    return dirty ? flushSave() : undefined;
  }
  if (!dirty) return;
  if (!projectId)
    throw new Error(
      "Local storage is unavailable. Export a project file to keep your work.",
    );
  const snapshot = copy(project);
  dirty = false;
  savingPromise = library
    .save(projectId, snapshot, revision)
    .then((record) => {
      revision = record.revision;
      u.saveError = false;
    })
    .catch((error) => {
      dirty = true;
      u.saveError = true;
      throw error;
    })
    .finally(() => {
      savingPromise = null;
      u.saving = dirty;
      updateSaveState();
    });
  updateSaveState();
  await savingPromise;
  if (dirty) await flushSave();
}
function useRecord(record) {
  project = record.project;
  initializeSync(project);
  project.assets ??= {};
  initializeSyncTimeline(project);
  lastEditState = syncEditState(project);
  projectId = record.id;
  revision = record.revision;
  dirty = false;
  history = [];
  future = [];
  Object.assign(u, { saveError: false, saving: false, mangaBuild: null });
  closeModal({ force: true });
  render();
}
async function createStory(incoming) {
  await flushSave();
  useRecord(await library.create(incoming));
}
function render() {
  if (!project) return;
  const header = renderHeader(project, {
    ...u,
    moreOpen: !!app.querySelector(".w-header-more[open]"),
    canUndo: !!history.length,
    canRedo: !!future.length,
  });
  if (!writingView || renderedProjectId !== projectId) {
    writingView?.destroy();
    app.innerHTML =
      header +
      '<main id="writing-root" class="writing-root" aria-label="Story workspace"></main>';
    renderedProjectId = projectId;
    writingView = mountWriting(
      document.getElementById("writing-root"),
      writingApi,
    );
  } else {
    morphdom(app.querySelector("header"), header, {
      // the Sync bar lives in this slot; it belongs to the writing view, not the header
      onBeforeElUpdated: (from) => !from.classList?.contains("w-header-slot"),
    });
    writingView.update();
  }
  updateSaveState();
}
async function boot() {
  app.innerHTML = '<p class="loading" role="status">Opening your story library…</p>';
  let initial, loadError, record, sessionOnly = false;
  const createDefault = async () => {
    try {
      initial ??= await defaultProject({ onProgress: progress => {
        const status = app.querySelector(".loading");
        if (status) status.textContent = exampleProgress(progress);
      } });
      return initial;
    } catch (error) {
      loadError = error;
      throw error;
    }
  };
  try {
    record = await openStartupProject(library, {
      createDefault,
      readLegacy: () => localStorage.getItem(KEY),
    });
  } catch (error) {
    // A download failure is not a storage failure. Keep the library intact and
    // let the user retry instead of opening an incomplete or duplicate story.
    if (error === loadError) return showStartupFailure(error);
    library.useMemory();
    sessionOnly = true;
    try {
      record = await library.create(initial ?? await createDefault());
    } catch (fallbackError) {
      return showStartupFailure(fallbackError);
    }
  }
  useRecord(record);
  if (sessionOnly) {
    notify(
      "Browser saving is unavailable. Existing data has not been overwritten. You can keep working; Export your project before closing this tab.",
    );
  }
}
function exampleProgress(progress) {
  if (progress.stage === "ready") return "Opening your story…";
  if (progress.stage !== "images") return "Opening example…";
  const size = progress.totalBytes ? ` · ${Math.round(progress.loadedBytes / 1e6)} / ${Math.round(progress.totalBytes / 1e6)} MB` : "";
  return `Loading artwork ${progress.completed} / ${progress.total}${size}`;
}
function showStartupFailure(error) {
  app.innerHTML = '<div class="loading"><p role="alert"></p><button type="button" class="primary">Try again</button></div>';
  app.querySelector("p").textContent = error.message || "Your story could not be opened.";
  app.querySelector("button").onclick = () => boot();
}
async function openExample(factory) {
  if (exampleLoad) return;
  const controller = new AbortController();
  openModal("Opening example", '<p class="example-loading" role="status">Opening example…</p>');
  exampleLoad = controller;
  try {
    const incoming = await factory({ signal: controller.signal, onProgress: progress => {
      if (exampleLoad !== controller) return;
      const status = modalRoot.querySelector(".example-loading");
      if (status) status.textContent = exampleProgress(progress);
    } });
    if (controller.signal.aborted) return;
    await flushSave();
    if (controller.signal.aborted) return;
    // Once saving the new record starts, finish it before dismissing the dialog.
    exampleCommitPending = true;
    modalRoot.querySelector('[data-action="close-modal"]').disabled = true;
    useRecord(await library.create(incoming));
  } catch (error) {
    if (!controller.signal.aborted) {
      closeModal({ force: true });
      notify(error.message || "The example could not be opened. Please try again.");
    }
  } finally {
    if (exampleLoad === controller) {
      exampleCommitPending = false;
      exampleLoad = null;
    }
  }
}
const sameStory = (a, b) => {
  const strip = ({ assets, ...rest }) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
};
const writingApi = {
  get projectId() { return projectId; },
  get project() {
    return project;
  },
  snapshot: () => copy(project),
  changed: () => persist(),
  setMangaBuildState(state) {
    u.mangaBuild = state;
    const button = app.querySelector('[data-action="build-manga"]');
    if (!button) return;
    button.textContent = state?.running ? `Building ${state.completed}/${state.total}…` : "Build manga";
    button.setAttribute("aria-busy", String(!!state?.running));
    button.title = state?.running ? "View manga progress" : "Choose scenes and illustration settings";
  },
  commit(fn, message, label) {
    writingView?.flushEdits();
    const before = copy(project);
    try {
      fn();
    } catch (error) {
      project = before;
      notify(error.message);
      render();
      return false;
    }
    if (sameStory(before, project)) {
      render();
      return false;
    }
    const preserveSyncDirection = ["Sync writing and graph", "Write graph changes into the draft", "Read the draft into the graph"].includes(label);
    const saved = record(before, { preserveSyncDirection });
    if (saved && message) notify(message);
    return saved;
  },
  record(before) {
    if (sameStory(before, project)) {
      render();
      return false;
    }
    return record(before);
  },
  notify: (message) => notify(message),
  notifyUndo(message) {
    const point = history.at(-1);
    notify(message, { label: "Undo", run: () => {
      if (point && history.at(-1) === point) {
        actions.undo();
        notify("Restored.");
      }
    } });
  },
  render: () => render(),
};
function record(before, { preserveSyncDirection = false } = {}) {
  document.querySelector("#toast button")?.remove();
  try {
    initializeSync(project);
    // Preview panels follow their scene's authored content in the same undo step.
    refreshChangedPanels(before, project);
    validateProject(project, { restoreSuggestions: true });
  } catch (error) {
    project = before;
    notify(error.message);
    render();
    return false;
  }
  history.push(before);
  if (history.length > 30) history.shift();
  if (project.readingOrder)
    project.readingOrder = orderedScenes(project).map((s) => s.id);
  future = [];
  persist({ preserveSyncDirection });
  render();
  return true;
}
function commit(fn, message) {
  writingView?.flushEdits();
  const before = copy(project);
  try {
    fn();
  } catch (error) {
    project = before;
    notify(error.message);
    render();
    return;
  }
  const saved = record(before);
  if (saved && message) notify(message);
  return saved;
}

function openModal(
  title,
  body,
  onSubmit = null,
  { wide = false, submit = "Save changes" } = {},
) {
  if (exampleCommitPending) return;
  exampleLoad?.abort();
  exampleLoad = null;
  releaseProjectExport();
  if (!modalRoot.innerHTML) modalReturn = document.activeElement;
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><span class="eyebrow">MANGAMATION</span><h2 id="modal-title">${title}</h2></div>${button("close-modal", "", "close", "icon-button", 'aria-label="Close dialog"')}</div><form id="modal-form">${body}${onSubmit ? `<div class="form-error" role="alert"></div><footer>${button("close-modal", "Cancel", "", "secondary")}<button class="primary" type="submit">${submit}</button></footer>` : ""}</form></section></div>`;
  modalRoot.querySelector("input,textarea,select,button")?.focus();
  if (onSubmit)
    document.getElementById("modal-form").onsubmit = async (e) => {
      e.preventDefault();
      const form = e.target;
      const submitButton = form.querySelector('button[type="submit"]');
      submitButton.disabled = true;
      try {
        await onSubmit(new FormData(form));
      } catch (error) {
        form.querySelector(".form-error").textContent = error.message;
      } finally {
        submitButton.disabled = false;
      }
    };
}
function closeModal({ force = false } = {}) {
  if (exampleCommitPending && !force) return;
  exampleCommitPending = false;
  exampleLoad?.abort();
  exampleLoad = null;
  releaseProjectExport();
  modalRoot.innerHTML = "";
  modalReturn?.focus();
}
function saveModal(fn, message) {
  writingView?.flushEdits();
  const before = copy(project);
  try {
    fn();
  } catch (e) {
    restoreInPlace(project, before);
    throw e;
  }
  closeModal();
  record(before);
  if (message) notify(message);
}
function restoreInPlace(target, source) {
  for (const k of Object.keys(target)) if (!(k in source)) delete target[k];
  for (const [k, v] of Object.entries(source)) {
    if (
      v &&
      typeof v === "object" &&
      target[k] &&
      typeof target[k] === "object" &&
      Array.isArray(v) === Array.isArray(target[k])
    )
      restoreInPlace(target[k], v);
    else target[k] = copy(v);
  }
  if (Array.isArray(source)) target.length = source.length;
}
function confirmModal(title, description, fn, submit = "Continue") {
  openModal(
    title,
    `<p class="modal-intro">${description}</p>`,
    () => {
      closeModal();
      fn();
    },
    { submit },
  );
}
function exportModal() {
  openModal(
    "Export your story",
    `<div class="export-options">${button("export-json", "<b>Project file</b><span>Editable backup including your artwork</span>", "download", "export-option")}${button("export-reader", "<b>Manga pages</b><span>Standalone HTML · open offline or print to PDF</span>", "book", "export-option")}${button("export-text", "<b>Written draft</b><span>Scenes, dialogue and visual notes</span>", "pen", "export-option")}</div><p class="form-help">Your stories save in this browser. Export a project file for a portable backup.</p>`,
  );
  // Keep the project download attached and available for the dialog's lifetime.
  // Embedded browsers can miss a detached, immediately revoked download link.
  const projectButton = modalRoot.querySelector('[data-action="export-json"]');
  const link = document.createElement("a");
  link.className = projectButton.className;
  link.innerHTML = projectButton.innerHTML;
  link.style.color = "inherit";
  link.style.textDecoration = "none";
  projectExportUrl = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
  link.href = projectExportUrl;
  link.download = "mangamation-project.json";
  projectButton.replaceWith(link);
}
function download(filename, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  notify("Your download is ready.");
}
function projectModal() {
  openModal(
    "Your story",
    `${field("Story title", "title", project.title, "text", 'required maxlength="200"')}${field("Chapter / subtitle", "subtitle", project.subtitle, "text", 'maxlength="300"')}<div class="project-options">${button("default-example", "Open default manga", "book", "primary", 'title="The saved Mind the Gulf book, including its generated artwork; opens as a separate story"')}${button("import", "Import project", "upload", "secondary")}${button("new", "New blank story", "plus", "secondary")}${button("gulf-example", "Mind the Gulf", "book", "secondary", 'title="A classroom comedy about prompts, direct manipulation and changing relationships; opens as a new story"')}${button("gulf-reference-demo", "Reference demo", "book", "secondary", 'title="The five-scene Mind the Gulf demo with the supplied sketches, photos and reference cards; opens as a new story"')}${button("example", "Open example", "book", "secondary")}${button("figure-example", "Open relationship example", "book", "secondary")}${button("thought-example", "Thought cloud examples", "book", "secondary")}${button("test-story", "Open test story", "book", "secondary", 'title="A six-scene story that uses every shot, sound effects, four relation nets and a background photo slot"')}${button("generate-story", "Generate a story with AI", "book", "secondary", 'title="An outline to check and edit, then the scenes: opens as a new story"')}${unwrittenScenes(project).length ? button("continue-story", `Continue generating (${unwrittenScenes(project).length})`, "book", "secondary", 'title="Write only the scenes that have no draft yet"') : ""}</div>`,
    (f) =>
      saveModal(() => {
        project.title = f.get("title");
        project.subtitle = f.get("subtitle");
      }),
  );
}
const actions = {
  "build-manga": () => writingView?.buildManga(),
  undo: () => {
    if (!history.length) return;
    document.querySelector("#toast button")?.remove();
    future.push(copy(project));
    project = history.pop();
    persist({ preserveSyncDirection: true });
    render();
  },
  redo: () => {
    if (!future.length) return;
    document.querySelector("#toast button")?.remove();
    history.push(copy(project));
    project = future.pop();
    persist({ preserveSyncDirection: true });
    render();
  },
  project: projectModal,
  export: exportModal,

  "close-modal": closeModal,
  "export-json": () =>
    download(
      "mangamation-project.json",
      JSON.stringify(project, null, 2),
      "application/json",
    ),
  "export-reader": () => {
    download("mangamation-story.html", mangaHTML(project, writingView?.mangaOptions()), "text/html");
  },
  "export-text": () =>
    download("mangamation-draft.txt", exportDraft(project), "text/plain"),
  import: () => document.getElementById("import-file").click(),
  new: () =>
    openModal(
      "Start a new story",
      field("Story title", "title", "", "text", 'required maxlength="200"') +
        field(
          "Chapter / subtitle",
          "subtitle",
          "Chapter 1",
          "text",
          'maxlength="300"',
        ),
      async (f) => {
        const p = newProject();
        p.title = f.get("title").trim();
        if (!p.title) throw new Error("Enter a title.");
        p.subtitle = f.get("subtitle");
        newSceneAt(p, 0, 1);
        await createStory(p);
      },
      { submit: "Create story" },
    ),
  example: () => createStory(exampleProject()),
  "default-example": () => openExample(defaultProject),
  "figure-example": () => createStory(figureOneProject()),
  "thought-example": () => openExample(async options => thoughtCloudExampleProject(await loadExample("thought-assets", options))),
  "gulf-example": () => openExample(async options => validateProject(await loadExample("gulf-example", options), { restoreSuggestions: true })),
  "gulf-reference-demo": () => openExample(async options => validateProject(await loadExample("gulf-reference-demo", options), { restoreSuggestions: true })),
  // Hosted examples load only when requested; standalone exports keep them bundled.
  "test-story": () => openExample(async options => validateProject(await loadExample("test-story", options), { restoreSuggestions: true })),
  // Generate a story with AI: a new story; the open one is never changed
  "generate-story": () => {
    closeModal();
    openStoryGenerator({
      onCreate: async (p) => {
        await createStory(p);
        notify("Your generated story opened as a new story. The Manga tab draws it.");
      },
    });
  },
  // Continue generating: only the scenes with no draft, as one undoable change
  "continue-story": () => {
    closeModal();
    const start = copy(project);
    openContinueStory({
      project: start,
      onDone: async (next, result) => {
        if (JSON.stringify(project) !== JSON.stringify(start)) {
          await createStory(next);
          notify("The story changed meanwhile, so the result opened as a separate story.");
          return;
        }
        const before = copy(project);
        project = next;
        record(before);
        notify(`Wrote ${result.completed} of ${result.total} scenes. Undo takes them back.`);
      },
    });
  },
  library: () => libraryModal(),
  archived: () => libraryModal(true),
  "open-project": async (el) => {
    await flushSave();
    const r = await library.open(el.dataset.id);
    if (!r) throw new Error("This story is no longer available.");
    await library.activate(r.id);
    useRecord(r);
  },
  "save-copy": async () => {
    clearTimeout(saveTimer);
    if (savingPromise) await savingPromise.catch(() => {});
    const p = copy(project);
    p.title = (p.title + " (copy)").slice(0, 200);
    useRecord(await library.create(p));
    notify("Saved as a separate story.");
  },
  "archive-project": async (el) => {
    if (el.dataset.id === projectId) return;
    await library.archive(el.dataset.id);
    await libraryModal();
  },
  "restore-project": async (el) => {
    await library.archive(el.dataset.id, false);
    await libraryModal();
  },
};
async function libraryModal(archived = false) {
  const list = await library.list({ archived });
  openModal(
    archived ? "Archived stories" : "Your story library",
    `<p class="modal-intro">${library.sessionOnly ? "Browser saving is unavailable. Stories last for this tab only." : "Each story saves separately in this browser and location."} Export a project file to keep a portable backup.</p><div class="library-toolbar">${button("new", "New story", "plus", "primary")}${button("import", "Import project", "upload", "secondary")}${button("save-copy", "Save current as a copy", "copy", "secondary")}${button("generate-story", "Generate a story with AI", "book", "secondary")}</div><label class="field"><span>Find a story</span><input id="library-search" type="search" placeholder="Search titles"></label><div class="library-list">${list.map((r) => `<article class="library-item" data-library-title="${esc(r.title.toLowerCase())}"><button type="button" class="library-open" data-action="${archived ? "restore-project" : "open-project"}" data-id="${r.id}"><strong>${esc(r.title)} ${r.id === projectId ? "· Open" : ""}</strong><small>${r.scenes} scenes · ${r.panels} panels · ${new Date(r.updatedAt).toLocaleDateString()}</small></button>${archived ? button("restore-project", "Restore", "", "secondary small", `data-id="${r.id}"`) : button("archive-project", "Archive", "", "small", `data-id="${r.id}" ${r.id === projectId ? 'disabled title="Open another story before archiving this one"' : ""}`)}</article>`).join("") || '<p class="form-help">No stories here yet.</p>'}</div>${button(archived ? "library" : "archived", archived ? "← All stories" : "Archived stories", "", "small")}`,
    null,
    { wide: true },
  );
  document.getElementById("library-search").addEventListener("input", (e) => {
    for (const item of modalRoot.querySelectorAll("[data-library-title]"))
      item.hidden = !item.dataset.libraryTitle.includes(
        e.target.value.toLowerCase(),
      );
  });
}
function closeHeaderMenu({ returnFocus = false } = {}) {
  const menu = app.querySelector(".w-header-more[open]");
  if (!menu) return;
  menu.open = false;
  if (returnFocus) menu.querySelector("summary")?.focus();
}
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest?.(".w-header-more")) closeHeaderMenu();
});
document.addEventListener("focusin", (event) => {
  if (!event.target.closest?.(".w-header-more")) closeHeaderMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && app.querySelector(".w-header-more[open]")) {
    event.preventDefault();
    closeHeaderMenu({ returnFocus: true });
  }
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (el) {
    e.preventDefault();
    if (el.closest(".w-header-more")) closeHeaderMenu({ returnFocus: true });
    try {
      writingView?.flushEdits();
      Promise.resolve(actions[el.dataset.action]?.(el)).catch((error) =>
        notify(error.message),
      );
    } catch (error) {
      notify(error.message);
    }
  }
});
document.getElementById("import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > MAX_PROJECT_FILE_BYTES)
      throw new Error(`Choose a project no larger than ${MAX_PROJECT_FILE_BYTES / 1_000_000} MB.`);
    const incoming = validateProject(JSON.parse(await file.text()));
    await createStory(incoming);
    notify("Imported as a separate story.");
  } catch (error) {
    notify(error.message);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (e.key === "Escape" && modalRoot.innerHTML) {
    closeModal();
    return;
  }
  if (modalRoot.innerHTML && e.key === "Tab") {
    const focus = [
      ...modalRoot.querySelectorAll(
        "button:not([disabled]),input,textarea,select,a[href]",
      ),
    ].filter((el) => !el.hidden);
    if (e.shiftKey && document.activeElement === focus[0]) {
      e.preventDefault();
      focus.at(-1)?.focus();
    } else if (!e.shiftKey && document.activeElement === focus.at(-1)) {
      e.preventDefault();
      focus[0]?.focus();
    }
  }
  if (
    e.target.closest(
      'input,textarea,select,[contenteditable], [role="dialog"]',
    ) ||
    modalRoot.innerHTML
  )
    return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    actions[e.shiftKey ? "redo" : "undo"]();
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty || savingPromise || exampleCommitPending || library.sessionOnly) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave().catch(() => {});
});
boot();
