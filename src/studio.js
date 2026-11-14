import { initializeSync, planSync, needsSync, syncStatus } from "./sync.js";
import { workspaceSelection, availableSceneTrack } from "./selection.js";
import {
  copy,
  uid,
  clamp,
  backgrounds,
  motions,
  makeScene,
  newProject,
  exampleProject,
  figureOneProject,
  activeNet,
  sceneCast,
  reconcileScenes,
  netAt,
  setRelation,
  exportDraft,
  validateProject,
  orderedScenes,
} from "./model.js";
import { esc, portrait, panelSVG, readerHTML } from "./art.js";
import { renderUI, button, field, area, select } from "./ui.js";
import { ProjectLibrary } from "./library.js";
import { mountDocks } from "./canvas.js";
import morphdom from "morphdom";
import { createPlayback, cameraFrames } from "./playback.js";
import { createImageTools } from "./image-ui.js";
import { createStoryTools } from "./story-ui.js";
import { storyFingerprint } from "./story-assistant.js";
import { readArtwork, addArtwork, removeUnusedArtwork } from "./media.js";
import { mountWriting } from "./writing/writing-view.js";
const library = new ProjectLibrary();
let projectId = null,
  revision = 0,
  dirty = false,
  saveTimer = null,
  savingPromise = null,
  cleanupDocks = () => {},
  graphView = null,
  renderGeneration = 0,
  renderedProjectId = null,
  writingView = null;
const VIEW_KEY = "mangamation.view";
const graphViews = new Map();
const KEY = "mangamation.studio.v2",
  app = document.getElementById("app"),
  modalRoot = document.getElementById("modal-root");
let project,
  history = [],
  future = [],
  drag = null,
  playback = null,
  modalReturn = null,
  draftEditing = false;
const u = {
  view: (() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "studio" ? "studio" : "writing";
    } catch {
      return "writing";
    }
  })(),
  sceneId: null,
  netId: null,
  mode: "graph",
  sidebarHidden: window.innerWidth < 760,
  panelId: null,
  saving: false,
  preview: "text",
  selected: null,
  graphSelection: null,
  tool: "select",
  connectFrom: null,
  zoom: 1,
  timeScale: 80,
  saveError: false,
  loadError: "",
};
const scene = () => project.scenes.find((s) => s.id === u.sceneId);
const net = () =>
  project.nets.find((n) => n.id === u.netId) ||
  activeNet(project, scene()?.start || 0);
function notify(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => el.classList.remove("show"), 5000);
}
function updateSaveState() {
  const el = document.querySelector(".save-state");
  if (el) {
    el.textContent = u.saveError
      ? "Save failed — export a copy"
      : dirty || savingPromise
        ? "Saving…"
        : "Saved locally";
    el.classList.toggle("error", u.saveError);
  }
}
function persist() {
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
  projectId = record.id;
  revision = record.revision;
  dirty = false;
  history = [];
  future = [];
  Object.assign(u, {
    sceneId: orderedScenes(project)[0]?.id,
    panelId: null,
    netId: null,
    mode: "graph",
    selected: null,
    graphSelection: null,
    saveError: false,
    saving: false,
  });
  closeModal();
  render();
}
async function createStory(incoming) {
  await flushSave();
  useRecord(await library.create(incoming));
}
async function boot() {
  app.innerHTML = '<p class="loading">Opening your story library…</p>';
  try {
    let record = await library.current();
    if (!record) {
      const old = localStorage.getItem(KEY);
      const initial = old
        ? validateProject(JSON.parse(old), { restoreSuggestions: true })
        : figureOneProject();
      record = await library.create(initial);
    }
    useRecord(record);
  } catch (error) {
    project = newProject();
    initializeSync(project);
    u.saveError = true;
    render();
    notify(
      "Your saved data could not be opened. It has not been overwritten. Export any new work as a project file.",
    );
  }
}
function render() {
  if (!project) return;
  const sameProject = renderedProjectId === projectId;
  const preserveGraph =
    sameProject && u.view !== "writing" && u.mode === "graph" && graphView;
  if (writingView && (!sameProject || u.view !== "writing")) {
    writingView.destroy();
    writingView = null;
  }
  const scrollState = [
    ...app.querySelectorAll(
      ".preview-content,.sidebar-scroll,.timeline-scroll,.timeline-body",
    ),
  ].map((el) => ({
    id: el.id,
    cls: el.className,
    x: el.scrollLeft,
    y: el.scrollTop,
  }));
  if (graphView && !preserveGraph) {
    graphView.destroy();
    graphView = null;
  }
  cleanupDocks();
  cleanupDocks = () => {};
  const generation = ++renderGeneration;
  Object.assign(u, workspaceSelection(project, u));
  if (
    u.graphSelection &&
    (u.graphSelection.netId !== net().id ||
      !(u.graphSelection.type === "node"
        ? net().personaIds.includes(u.graphSelection.id)
        : net().relations.some((r) => r.id === u.graphSelection.id)))
  )
    u.graphSelection = null;
  u.canUndo = !!history.length;
  u.canRedo = !!future.length;
  u.projectId = projectId;
  const markup = renderUI(project, u);
  if (sameProject) {
    morphdom(app, `<div id="app">${markup}</div>`, {
      childrenOnly: true,
      onBeforeElUpdated(from, to) {
        if (from.id === "cy-graph" && preserveGraph) return false;
        if (from.id === "writing-root" && writingView) return false;
        if (
          from.matches("details.graph-list,details.scene-scope") &&
          from.dataset.sceneId === to.dataset.sceneId
        )
          to.open = from.open;
        if (
          from === document.activeElement &&
          from.matches("input,textarea") &&
          from.dataset.sceneId === to.dataset.sceneId
        )
          return false;
        return true;
      },
    });
  } else app.innerHTML = markup;
  renderedProjectId = projectId;
  if (u.view === "writing") {
    const root = document.getElementById("writing-root");
    if (writingView && !root?.firstChild) {
      writingView.destroy();
      writingView = null;
    }
    if (!writingView && root) writingView = mountWriting(root, writingApi);
    else writingView?.update();
    updateSaveState();
    return;
  }
  cleanupDocks = mountDocks(u);
  if (u.mode === "graph") {
    if (graphView) {
      graphView.update(project, net(), u.connectFrom, u.graphSelection, u.tool);
      graphView.resize();
    } else
      import("./graph.js")
        .then(({ mountGraph }) => {
          if (generation !== renderGeneration) return;
          graphView = mountGraph(
            document.getElementById("cy-graph"),
            project,
            net(),
            {
              viewports: graphViews,
              projectKey: projectId,
              onSelect: (selection) => {
                u.graphSelection = selection
                  ? { ...selection, netId: net().id }
                  : null;
                render();
              },
              onEditSelection: () => actions["edit-graph-selection"](),
              onDeleteSelection: () => actions["delete-graph-selection"](),
              onCharacter: selectGraphPersona,
              onRelation: relationModal,
              onMove: (id, pos) =>
                commit(() => {
                  net().nodes[id] = pos;
                }),
            },
          );
          graphView.update(
            project,
            net(),
            u.connectFrom,
            u.graphSelection,
            u.tool,
          );
        })
        .catch(() =>
          notify(
            "The graph could not load. Use the persona and relationship buttons below it.",
          ),
        );
  }
  if (sameProject)
    for (const saved of scrollState) {
      const el = saved.id
        ? document.getElementById(saved.id)
        : app.getElementsByClassName(saved.cls)[0];
      if (el) {
        el.scrollLeft = saved.x;
        el.scrollTop = saved.y;
      }
    }
  updateSaveState();
}
// The Writing view edits the same project through this narrow interface, so it
// shares Undo, autosave and the Studio's validation.
const sameStory = (a, b) => {
  const strip = ({ assets, ...rest }) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
};
const writingApi = {
  get project() {
    return project;
  },
  snapshot: () => copy(project),
  commit(fn, message) {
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
    record(before);
    if (message) notify(message);
    return true;
  },
  record(before) {
    if (sameStory(before, project)) {
      render();
      return false;
    }
    record(before);
    return true;
  },
  notify: (message) => notify(message),
  openStudio({ sceneId, preview, mode } = {}) {
    setView("studio");
    if (sceneId && project.scenes.some((s) => s.id === sceneId)) {
      u.sceneId = sceneId;
      u.netId = null;
    }
    if (preview) u.preview = preview;
    if (mode) u.mode = mode;
    render();
  },
  render: () => render(),
};
function setView(view) {
  u.view = view;
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    /* storage unavailable */
  }
}
function record(before) {
  initializeSync(project);
  history.push(before);
  if (history.length > 30) history.shift();
  if (project.readingOrder)
    project.readingOrder = orderedScenes(project).map((s) => s.id);
  future = [];
  persist();
  render();
}
function commit(fn, message) {
  const before = copy(project);
  try {
    fn();
  } catch (error) {
    project = before;
    notify(error.message);
    render();
    return;
  }
  record(before);
  if (message) notify(message);
}

function openModal(
  title,
  body,
  onSubmit = null,
  { wide = false, submit = "Save changes" } = {},
) {
  if (!modalRoot.innerHTML) modalReturn = document.activeElement;
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><span class="eyebrow">MANGAMATION STUDIO</span><h2 id="modal-title">${title}</h2></div>${button("close-modal", "", "close", "icon-button", 'aria-label="Close dialog"')}</div><form id="modal-form">${body}${onSubmit ? `<div class="form-error" role="alert"></div><footer>${button("close-modal", "Cancel", "", "secondary")}<button class="primary" type="submit">${submit}</button></footer>` : ""}</form></section></div>`;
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
function closeModal() {
  storyTools.onClose();
  playback?.destroy();
  playback = null;
  modalRoot.innerHTML = "";
  if (u.tool === "connect") {
    u.tool = "select";
    u.connectFrom = null;
    render();
  }
  modalReturn?.focus();
}
function saveModal(fn, message) {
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
function selectGraphPersona(id) {
  if (u.tool !== "connect") return personaModal(id);
  if (!u.connectFrom) {
    u.connectFrom = id;
    render();
    return;
  }
  if (u.connectFrom === id) {
    u.connectFrom = null;
    render();
    return;
  }
  const from = u.connectFrom;
  const existing = net().relations.find(
    (r) => (r.from === from && r.to === id) || (r.from === id && r.to === from),
  );
  relationModal(existing?.id, from, id);
}
function personaModal(id) {
  const p = project.personas.find((p) => p.id === id),
    n = net();
  openModal(
    p ? `Meet ${esc(p.name)}` : "Add a persona",
    `${p ? `<div class="persona-preview">${portrait(p)}</div>` : ""}${field("Name", "name", p?.name || "", "text", 'required maxlength="80"')}${field("Role in the story", "role", p?.role || "", "text", 'maxlength="160"')}${area("Appearance & identity", "description", p?.description || "", 'maxlength="3000"')}<div class="form-row">${select("Character design", "hair", ["bob", "short", "long"], p?.hair || "bob")}${field("Signature color", "color", p?.color || "#688e7b", "color")}</div><p class="form-help">This identity is shared across relation nets and panels. New personas join the selected net. Prose appearance notes guide the author; hair and color controls change the vector design.</p>`,
    (f) =>
      saveModal(() => {
        const values = {
          name: f.get("name").trim(),
          role: f.get("role").trim(),
          description: f.get("description").trim(),
          hair: f.get("hair"),
          color: f.get("color"),
        };
        if (!values.name) throw new Error("Enter a name.");
        if (
          project.personas.some(
            (v) =>
              v.id !== id && v.name.toLowerCase() === values.name.toLowerCase(),
          )
        )
          throw new Error(
            "Choose a unique persona name so text review can distinguish the cast.",
          );
        if (p) Object.assign(p, values);
        else {
          if (project.personas.length >= 60)
            throw new Error("This project supports up to 60 personas.");
          const c = { id: uid("person"), ...values };
          project.personas.push(c);
          n.personaIds.push(c.id);
          n.nodes[c.id] = [25 + ((n.personaIds.length * 13) % 55), 50];
          u.selected = c.id;
        }
      }, "Persona saved."),
  );
}
function relationModal(id, from, to) {
  const n = net(),
    r = n.relations.find((r) => r.id === id),
    people = n.personaIds.map((id) =>
      project.personas.find((p) => p.id === id),
    );
  if (people.length < 2) {
    notify("Add at least two personas to connect them.");
    return;
  }
  openModal(
    r ? "Edit relationship" : "Connect personas",
    `<div class="form-row">${select("From", "from", people, r?.from || from || people[0].id)}${select("To", "to", people, r?.to || to || people[1].id)}</div>${field("Relationship", "label", r?.label || "Allies", "text", 'required maxlength="120" list="relationship-labels"')}<datalist id="relationship-labels"><option>Allies</option><option>Strangers</option><option>Friends</option><option>Rivals</option><option>Mentor</option><option>Distrust</option><option>Unknown</option></datalist><p class="form-help">Applies from time ${n.time} until the next net. Use Sync in a scene’s preview to update its text and manga.</p>${r ? button("delete-relation", "Delete relationship", "trash", "danger small", `data-id="${r.id}"`) : ""}`,
    (f) =>
      saveModal(() => {
        const a = f.get("from"),
          b = f.get("to");
        if (r && (a !== r.from || b !== r.to))
          n.relations = n.relations.filter((v) => v.id !== r.id);
        setRelation(project, n, a, b, f.get("label"));
        u.connectFrom = null;
        u.tool = "select";
        u.preview = "text";
      }, "Relationship saved. Sync to update the scene."),
  );
}
function sceneModal(s = scene(), isNew = false) {
  if (!s) return;
  const n = activeNet(project, s.start);
  openModal(
    isNew ? "New scene" : "Scene details",
    `${field("Scene title", "title", s.title, "text", 'required maxlength="160"')}<div class="form-row three">${field("Start time", "start", s.start, "number", 'min="0" max="1000" step="0.25" required')}${field("Duration", "duration", s.duration, "number", 'min="0.25" max="100" step="0.25" required')}${select(
      "Track",
      "track",
      [0, 1, 2, 3].map((i) => ({ id: String(i), name: `Track ${i + 1}` })),
      String(s.track),
    )}</div>${select("Background", "background", backgrounds, s.background)}<div class="field"><span>Personas in this scene</span><div class="checkboxes">${
      n.personaIds
        .map((id) => {
          const p = project.personas.find((p) => p.id === id);
          return `<label><input type="checkbox" name="cast" value="${id}" ${s.cast.includes(id) ? "checked" : ""}>${esc(p.name)}</label>`;
        })
        .join("") || "<p>No personas in the active net.</p>"
    }</div></div>${area("What happens", "action", s.action, 'maxlength="20000"')}${area("Dialogue", "dialogue", s.dialogue, 'maxlength="20000"')}${area("Visual note", "notes", s.notes, 'maxlength="20000"')}<p class="form-help">Moving to another net keeps only cast available at the new start time. Use Sync to review updates to the text and manga.</p>${isNew ? "" : `<div class="form-row">${button("duplicate-scene", "Duplicate scene", "copy", "secondary small")}${button("delete-scene", "Delete scene", "trash", "danger small")}</div>`}`,
    (f) =>
      saveModal(() => {
        s.title = f.get("title").trim();
        s.start = Number(f.get("start"));
        s.duration = Number(f.get("duration"));
        s.track = Number(f.get("track"));
        s.background = f.get("background");
        s.cast = f.getAll("cast");
        for (const id of s.cast)
          if (!s.placements.some((p) => p.id === id))
            s.placements.push({
              id,
              x: clamp(20 + s.placements.length * 27, 0, 100),
              y: 30,
              scale: 1,
            });
        for (const key of ["action", "dialogue", "notes"]) s[key] = f.get(key);
        if (isNew) {
          if (project.scenes.length >= 200)
            throw new Error("This project supports up to 200 scenes.");
          project.scenes.push(s);
          u.sceneId = s.id;
          u.panelId = null;
        }
        reconcileScenes(project);
        u.netId = null;
      }, "Scene saved."),
    { wide: true, submit: isNew ? "Create scene" : "Save changes" },
  );
}
function editCard(key) {
  const s = scene();
  if (!s) return;
  if (key === "cast") {
    sceneModal();
    return;
  }
  const names = {
    background: "Background",
    action: "What happens",
    dialogue: "Dialogue",
    notes: "Visual note",
  };
  openModal(
    names[key],
    key === "background"
      ? select("Choose a setting", "value", backgrounds, s.background)
      : area(names[key], "value", s[key], 'rows="7" maxlength="20000"'),
    (f) => saveModal(() => (s[key] = f.get("value"))),
  );
}
function netModal(isNew = false) {
  const n = net(),
    next = Math.ceil(
      Math.max(...project.nets.map((n) => n.time), scene()?.start || 0) + 1,
    );
  openModal(
    isNew ? "A new moment in the story" : "Edit relation net",
    `${field("Name", "label", isNew ? "A turning point" : n.label, "text", 'required maxlength="160"')}${field("Story time", "time", isNew ? next : n.time, "number", `min="0" max="1000" step="0.25" required ${!isNew && n.time === 0 ? "readonly" : ""}`)}${!isNew ? `<div class="field"><span>Personas present in this net</span><div class="checkboxes">${project.personas.map((p) => `<label><input type="checkbox" name="personas" value="${p.id}" ${n.personaIds.includes(p.id) ? "checked" : ""}>${esc(p.name)}</label>`).join("")}</div></div>` : ""}<p class="form-help">${isNew ? "Copies the net active at this time. Change it to show how your story evolves." : "A net stays in force until the next diamond. Removing a persona removes them from scenes using this net."}</p>${!isNew && n.time !== 0 ? button("delete-net", "Delete this net", "trash", "danger small") : ""}`,
    (f) =>
      saveModal(() => {
        const t = Number(f.get("time"));
        if (isNew) {
          u.netId = netAt(project, t, f.get("label")).id;
          u.mode = "graph";
        } else {
          if (project.nets.some((v) => v.id !== n.id && v.time === t))
            throw new Error("A net already exists at that time.");
          n.label = f.get("label");
          n.time = t;
          n.personaIds = f.getAll("personas");
          for (const id of n.personaIds)
            if (!n.nodes[id])
              n.nodes[id] = [25 + ((n.personaIds.indexOf(id) * 15) % 60), 50];
          n.relations = n.relations.filter(
            (r) => n.personaIds.includes(r.from) && n.personaIds.includes(r.to),
          );
          project.nets.sort((a, b) => a.time - b.time);
          reconcileScenes(project);
        }
      }, "Relation net saved."),
  );
}
function panelModal(id) {
  const s = scene(),
    p = s?.panels.find((p) => p.id === id);
  if (!p) return;
  openModal(
    `Panel ${s.panels.indexOf(p) + 1}`,
    `<div class="panel-dialog-art">${panelSVG(project, s, p)}</div><div class="form-row">${select("Framing", "shot", ["wide", "close", "two-shot"], p.shot)}${select("Focus persona", "focus", [{ id: "", name: "No focus" }, ...sceneCast(project, s)], p.focus)}</div>${area("Visual action and composition", "visual", p.visual || "", 'maxlength="1600" placeholder="What should this panel show?"')}${area("Caption", "caption", p.caption, 'maxlength="20000"')}${area("Dialogue", "dialogue", p.dialogue, 'maxlength="20000"')}<div class="form-row">${select("Motion", "motion", motions, p.motion)}${field("Duration in seconds", "duration", p.duration, "number", 'min="0.5" max="30" step="0.5" required')}</div><p class="form-help">Long text is abbreviated in the artwork. Reader exports include the complete wording beneath the panel.</p><div class="form-row">${button("panel-earlier", "Move earlier", "", "secondary small", `data-id="${id}"`)}${button("panel-later", "Move later", "", "secondary small", `data-id="${id}"`)}${button("delete-panel", "Delete panel", "trash", "danger small", `data-id="${id}"`)}</div>`,
    (f) =>
      saveModal(() => {
        if (
          p.artwork &&
          (p.visual !== f.get("visual") ||
            p.shot !== f.get("shot") ||
            p.focus !== f.get("focus"))
        )
          p.artworkStale = true;
        for (const key of [
          "shot",
          "focus",
          "caption",
          "dialogue",
          "motion",
          "visual",
        ])
          p[key] = f.get(key);
        p.duration = Number(f.get("duration"));
      }, "Only this panel was updated."),
  );
}
function compositionModal() {
  const s = scene();
  openModal(
    "Panel composition",
    `<p class="form-help">Positions and scale control persona placement in wide panels.</p>${sceneCast(
      project,
      s,
    )
      .map((p) => {
        const v = s.placements.find((v) => v.id === p.id);
        return `<h3>${esc(p.name)}</h3><div class="form-row three">${field("Horizontal %", `${p.id}-x`, v.x, "number", 'min="0" max="100" required')}${field("Vertical %", `${p.id}-y`, v.y, "number", 'min="0" max="100" required')}${field("Scale", `${p.id}-scale`, v.scale, "number", 'min="0.3" max="3" step="0.1" required')}</div>`;
      })
      .join("")}`,
    (f) =>
      saveModal(() => {
        for (const p of s.placements)
          for (const key of ["x", "y", "scale"])
            p[key] = Number(f.get(`${p.id}-${key}`));
      }),
  );
}
function exportModal() {
  openModal(
    "Take your story with you",
    `<p class="modal-intro">Keep an editable copy, read your manga, or share a self-contained animated story.</p><div class="export-options">${button("export-pdf", "<b>Manga PDF</b><span>Print-ready pages · artwork, captions, and dialogue</span>", "download", "export-option")}${button("export-json", "<b>Project file</b><span>Editable JSON · all scenes, words, and uploaded artwork</span>", "download", "export-option")}${button("export-reader", "<b>Offline reader & animation</b><span>Standalone HTML · plays offline, prints to PDF</span>", "book", "export-option")}${button("export-text", "<b>Written draft</b><span>Plain text · scenes, dialogue, and visual notes</span>", "pen", "export-option")}</div><p class="form-help">Projects save in this browser. Export a project file for a portable backup.</p>`,
  );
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
    `${field("Story title", "title", project.title, "text", 'required maxlength="200"')}${field("Chapter / subtitle", "subtitle", project.subtitle, "text", 'maxlength="300"')}<div class="project-options">${button("import", "Import project", "upload", "secondary")}${button("new", "New blank story", "plus", "secondary")}${button("example", "Open example", "book", "secondary")}${button("figure-example", "Open Figure 1 example", "book", "secondary")}</div>`,
    (f) =>
      saveModal(() => {
        project.title = f.get("title");
        project.subtitle = f.get("subtitle");
      }),
  );
}
function playScene() {
  const selected = scene();
  if (!selected?.panels.length)
    return notify("Build this scene’s panels first.");
  const snapshot = copy(project),
    s = snapshot.scenes.find((v) => v.id === selected.id);
  const labels = {
    still: "Still (no camera movement)",
    "push-in": "Push in",
    "pan-left": "Pan left",
    "pan-right": "Pan right",
  };
  playback?.destroy();
  openModal(
    "Scene animation",
    '<div id="player-stage"></div><div class="player-controls"><button id="player-prev" type="button" class="secondary">← Previous</button><button id="player-toggle" type="button" class="primary">Pause</button><button id="player-next" type="button" class="secondary">Next →</button></div><p id="player-status" role="status"></p><p class="form-help">Plays only the selected scene. Panel durations are playback seconds; the timeline represents story time. Change camera motion in the panel’s settings.</p>',
    null,
    { wide: true },
  );
  modalRoot.querySelector(".modal").classList.add("animation-dialog");
  let motion;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const controller = createPlayback({
    items: s.panels,
    onFrame(p, index) {
      motion?.cancel();
      document.getElementById("player-stage").innerHTML =
        `<div class="player-heading"><b>${esc(s.title)}</b><span>Panel ${index + 1} of ${s.panels.length} · ${p.duration}s</span></div><div class="animated-panel">${panelSVG(snapshot, s, { ...p, id: p.id + "-playback", caption: "", dialogue: "" }, index)}</div><div class="player-text">${p.caption ? `<p>${esc(p.caption)}</p>` : ""}${p.dialogue ? `<p>${esc(p.dialogue)}</p>` : ""}</div><div class="player-motion">${esc(labels[p.motion])}${reduced ? " · Reduced motion enabled" : ""}</div>`;
      motion = document
        .querySelector("#player-stage svg")
        .animate(
          cameraFrames[reduced ? "still" : p.motion] || cameraFrames.still,
          { duration: p.duration * 1000, fill: "both", easing: "linear" },
        );
      motion.pause();
    },
    onState(state) {
      motion.currentTime = state.elapsed;
      if (state.playing) motion.play();
      else motion.pause();
      document.getElementById("player-prev").disabled = state.index === 0;
      document.getElementById("player-next").disabled =
        state.index === state.count - 1;
      document.getElementById("player-toggle").textContent = state.ended
        ? "Replay"
        : state.playing
          ? "Pause"
          : "Resume";
      document.getElementById("player-status").textContent = state.ended
        ? "Scene complete"
        : state.playing
          ? "Playing"
          : "Paused";
    },
  });
  playback = {
    destroy() {
      controller.destroy();
      motion?.cancel();
    },
  };
  document.getElementById("player-prev").onclick = () => controller.previous();
  document.getElementById("player-next").onclick = () => controller.next();
  document.getElementById("player-toggle").onclick = () => controller.toggle();
  controller.start();
}

function movePanel(id, direction) {
  const panels = scene().panels,
    i = panels.findIndex((p) => p.id === id),
    j = i + direction;
  if (j < 0 || j >= panels.length) return;
  closeModal();
  commit(() => ([panels[i], panels[j]] = [panels[j], panels[i]]));
  panelModal(id);
}
const actions = {
  graph: () => {
    u.mode = "graph";
    u.tool = "select";
    render();
  },
  stage: () => {
    u.mode = "stage";
    if (scene()) u.netId = null;
    u.tool = "select";
    render();
  },
  text: () => {
    u.preview = "text";
    render();
  },
  manga: () => {
    u.preview = "manga";
    render();
  },
  "select-scene": (el) => {
    u.sceneId = el.dataset.id;
    u.netId = null;
    u.selected = null;
    render();
  },
  "add-persona": () => personaModal(),
  "edit-persona": (el) => personaModal(el.dataset.id),
  "graph-persona": (el) => selectGraphPersona(el.dataset.id),
  "remove-persona": (el) =>
    confirmModal(
      "Remove persona from this net?",
      "Scenes using this net will also remove the persona. Other nets keep their cast. This is undoable.",
      () =>
        commit(() => {
          const n = net(),
            id = el.dataset.id;
          n.personaIds = n.personaIds.filter((v) => v !== id);
          n.relations = n.relations.filter((r) => r.from !== id && r.to !== id);
          delete n.nodes[id];
          reconcileScenes(project);
          u.selected = null;
        }),
    ),
  "edit-relation": (el) => relationModal(el.dataset.id),
  "delete-relation": (el) => {
    closeModal();
    commit(
      () =>
        (net().relations = net().relations.filter(
          (r) => r.id !== el.dataset.id,
        )),
    );
  },
  "add-net": () => netModal(true),
  "net-settings": () => netModal(),
  "delete-net": () => {
    const n = net();
    if (!n.time) return;
    confirmModal(
      "Delete relation net?",
      `Scenes using “${esc(n.label)}” will read the preceding net. This is undoable.`,
      () =>
        commit(() => {
          project.nets = project.nets.filter((v) => v.id !== n.id);
          u.netId = null;
          reconcileScenes(project);
        }),
    );
  },
  "add-scene": (el) => {
    const start =
      el?.dataset.start !== undefined
        ? Number(el.dataset.start)
        : scene()
          ? scene().start + scene().duration
          : net().time;
    if (project.scenes.length >= 200)
      throw new Error("This project supports up to 200 scenes.");
    if (start > 1000)
      throw new Error("Adjust the timeline before adding another scene.");
    sceneModal(
      makeScene(
        start,
        availableSceneTrack(project, start),
        activeNet(project, start).personaIds.slice(0, 2),
      ),
      true,
    );
  },
  "scene-settings": () => sceneModal(),
  "edit-card": (el) => editCard(el.dataset.cardKey),
  composition: compositionModal,
  "duplicate-scene": () => {
    const s = copy(scene());
    closeModal();
    commit(() => {
      if (project.scenes.length >= 200)
        throw new Error("This project supports up to 200 scenes.");
      s.id = uid("scene");
      s.title += " (copy)";
      s.start += s.duration;
      if (s.start > 1000)
        throw new Error(
          "The copied scene would exceed the timeline. Move the original earlier first.",
        );
      s.panels.forEach((p) => (p.id = uid("panel")));
      project.scenes.push(s);
      reconcileScenes(project);
      u.sceneId = s.id;
      u.netId = null;
    });
  },
  "delete-scene": () => {
    const id = u.sceneId;
    confirmModal(
      "Delete this scene?",
      "The scene and its panels will be removed. You can undo this change.",
      () =>
        commit(() => {
          project.scenes = project.scenes.filter((s) => s.id !== id);
          project.suggestions = project.suggestions.filter(
            (s) => s.sceneId !== id,
          );
          u.sceneId = project.scenes[0]?.id;
        }),
      "Delete scene",
    );
  },
  tool: (el) => {
    u.tool = el.dataset.tool;
    u.connectFrom = null;
    render();
  },
  "clear-sketch": () => {
    if (scene()?.strokes.length) commit(() => (scene().strokes = []));
  },
  "edit-panel": (el) => panelModal(el.dataset.id),
  "delete-panel": (el) => {
    closeModal();
    commit(
      () =>
        (scene().panels = scene().panels.filter((p) => p.id !== el.dataset.id)),
    );
  },
  "panel-earlier": (el) => movePanel(el.dataset.id, -1),
  "panel-later": (el) => movePanel(el.dataset.id, 1),
  "zoom-out": () => {
    u.zoom = clamp(u.zoom - 0.1, 0.6, 1.3);
    render();
  },
  "zoom-in": () => {
    u.zoom = clamp(u.zoom + 0.1, 0.6, 1.3);
    render();
  },
  "timeline-zoom-out": () => {
    u.timeScale = clamp(u.timeScale - 15, 30, 130);
    render();
  },
  "timeline-zoom-in": () => {
    u.timeScale = clamp(u.timeScale + 15, 30, 130);
    render();
  },
  undo: () => {
    if (!history.length) return;
    future.push(copy(project));
    project = history.pop();
    u.selected = null;
    persist();
    render();
  },
  redo: () => {
    if (!future.length) return;
    history.push(copy(project));
    project = future.pop();
    u.selected = null;
    persist();
    render();
  },
  project: projectModal,
  export: exportModal,

  play: playScene,
  "close-modal": closeModal,
  "export-json": () =>
    download(
      "mangamation-project.json",
      JSON.stringify(project, null, 2),
      "application/json",
    ),
  "export-reader": () => {
    if (!project.scenes.some((s) => s.panels.length)) {
      notify("Build panels before exporting a reader.");
      return;
    }
    download("mangamation-story.html", readerHTML(project), "text/html");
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
        await createStory(p);
      },
      { submit: "Create story" },
    ),
  example: () => createStory(exampleProject()),
  "figure-example": () => createStory(figureOneProject()),
  "view-writing": () => {
    setView("writing");
    render();
  },
  "view-studio": () => {
    setView("studio");
    render();
  },
  "build-manga": () => {
    if (u.view !== "writing") {
      setView("writing");
      render();
    }
    writingView?.buildManga();
  },
};
function selectedPanel() {
  return scene()?.panels.find((p) => p.id === u.panelId);
}
async function libraryModal(archived = false) {
  const list = await library.list({ archived });
  openModal(
    archived ? "Archived stories" : "Your story library",
    `<p class="modal-intro">Each story saves separately on this device. Export a project file to keep a portable backup.</p><div class="library-toolbar">${button("new", "New story", "plus", "primary")}${button("import", "Import project", "upload", "secondary")}${button("save-copy", "Save current as a copy", "copy", "secondary")}</div><label class="field"><span>Find a story</span><input id="library-search" type="search" placeholder="Search titles"></label><div class="library-list">${list.map((r) => `<article class="library-item" data-library-title="${esc(r.title.toLowerCase())}"><button type="button" class="library-open" data-action="${archived ? "restore-project" : "open-project"}" data-id="${r.id}"><strong>${esc(r.title)} ${r.id === projectId ? "· Open" : ""}</strong><small>${r.scenes} scenes · ${r.panels} panels · ${new Date(r.updatedAt).toLocaleDateString()}</small></button>${archived ? button("restore-project", "Restore", "", "secondary small", `data-id="${r.id}"`) : button("archive-project", "Archive", "", "small", `data-id="${r.id}" ${r.id === projectId ? 'disabled title="Open another story before archiving this one"' : ""}`)}</article>`).join("") || '<p class="form-help">No stories here yet.</p>'}</div>${button(archived ? "library" : "archived", archived ? "← All stories" : "Archived stories", "", "small")}`,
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
function artworkModal() {
  openModal(
    "Saved artwork",
    `<p class="modal-intro">Reuse images across panels. Each file is stored once in this story. ${selectedPanel() ? "Choose an image to apply it to the selected panel." : "Open Artwork in a scene’s Manga preview to apply a saved image."}</p><div class="artwork-grid">${
      Object.entries(project.assets || {})
        .map(
          ([id, a]) =>
            `<button type="button" class="artwork-option" data-action="use-art" data-id="${id}" ${selectedPanel() ? "" : "disabled"}><img src="${esc(a.data)}" alt="${esc(a.name)}"><span>${esc(a.name)}</span></button>`,
        )
        .join("") ||
      "<p>No artwork yet. Upload your first image from the panel editor.</p>"
    }</div><div class="library-toolbar">${button("upload-art", "Upload artwork", "upload", "primary")}${button("clean-art", "Remove unused artwork", "trash", "secondary")}</div>`,
  );
}
function syncSelected(resolutions = {}, clarifications = {}) {
  if (!scene()) return;
  if (!needsSync(project, scene())) return notify("Already in sync.");
  const result = planSync(project, u.sceneId, resolutions, clarifications);
  if (result.issues.length) {
    openModal(
      "Clarify relationships",
      `<p class="modal-intro">These sentences need your interpretation. No changes have been applied.</p>${result.issues
        .map(
          (issue, i) =>
            `<fieldset class="sync-question"><legend>Sentence ${i + 1}</legend><blockquote>${esc(issue.sentence)}</blockquote>${select(
              "How should Sync use this sentence?",
              `meaning-${i}`,
              [
                { id: "", name: "Choose…" },
                { id: "relationship", name: "Update relationships" },
                { id: "prose", name: "Keep as prose only" },
              ],
              "",
            ).replace(
              "<select",
              '<select required data-sync-meaning="' + i + '"',
            )}<div data-sync-details="${i}" hidden>${select("From persona", `from-${i}`, [{ id: "", name: "Choose a persona…" }, ...project.personas], issue.named.length === 1 ? issue.named[0] : "")}<div class="field"><span>To personas · choose one or more</span><div class="checkboxes">${project.personas.map((p) => `<label><input type="checkbox" name="targets-${i}" value="${esc(p.id)}">${esc(p.name)}</label>`).join("")}</div></div>${select("Relationship", `label-${i}`, ["", "Allies", "Friends", "Enemies", "Rivals", "Strangers", "Mentor", "Distrust"], "")}</div></fieldset>`,
        )
        .join("")}`,
      (f) => {
        const choices = { ...clarifications };
        result.issues.forEach((issue, i) => {
          if (f.get(`meaning-${i}`) === "prose")
            choices[issue.sentence] = { ignore: true };
          else {
            const from = f.get(`from-${i}`),
              targets = f.getAll(`targets-${i}`),
              label = f.get(`label-${i}`);
            if (!from || !targets.length || !label || targets.includes(from))
              throw new Error(
                "Choose a source persona, different target personas, and their relationship.",
              );
            choices[issue.sentence] = { from, targets, label };
          }
        });
        syncSelected(resolutions, choices);
      },
      { submit: "Review changes" },
    );
    for (const select of modalRoot.querySelectorAll("[data-sync-meaning]"))
      select.onchange = () => {
        modalRoot.querySelector(
          `[data-sync-details="${select.dataset.syncMeaning}"]`,
        ).hidden = select.value !== "relationship";
      };
    return;
  }
  if (result.conflicts.length) {
    openModal(
      "Resolve before syncing",
      `<p class="modal-intro">Text and graph disagree. Choose the relationship to keep.</p>${result.conflicts
        .map((c) => {
          const names = [c.from, c.to]
            .map((id) => project.personas.find((p) => p.id === id)?.name)
            .join(" ↔ ");
          return select(
            names,
            c.key,
            [
              { id: "", name: "Choose which to keep…" },
              { id: "text", name: `Text: ${c.text}` },
              { id: "graph", name: `Graph: ${c.graph}` },
            ],
            "",
          ).replace("<select", "<select required");
        })
        .join("")}`,
      (f) => {
        syncSelected(
          { ...resolutions, ...Object.fromEntries(f) },
          clarifications,
        );
      },
      { submit: "Review changes" },
    );
    return;
  }
  const selected = scene(),
    updated = result.project.scenes.find((s) => s.id === selected.id),
    changes = result.changes;
  const graphChanges = [
    ...changes.relationships,
    ...changes.addedPersonas.map((name) => `Add ${name} to this net and scene`),
    ...(changes.background ? [`Background: ${changes.background}`] : []),
  ];
  const expected = JSON.stringify(project);
  openModal(
    "Review sync",
    `<p class="modal-intro"><strong>${esc(selected.title)}</strong> · Time ${selected.start} · ${esc(activeNet(result.project, selected.start).label)}</p><section class="sync-review"><h3>Graph & scene</h3>${graphChanges.length ? `<ul>${graphChanges.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : "<p>No graph edits needed.</p>"}${changes.newNet ? `<p>A new net starts at time ${selected.start}; earlier story time keeps its relationships.</p>` : ""}${changes.affectedScenes.length ? `<p class="sync-impact">This net also changes for: ${changes.affectedScenes.map(esc).join(", ")}. Their text and manga will need Sync.</p>` : ""}</section><section class="sync-review"><h3>Text ${changes.textChanged ? "· proposed changes" : "· unchanged"}</h3>${changes.textChanged ? `<div class="sync-diff"><div><h4>Current</h4><pre>${esc(selected.draft) || "(empty)"}</pre></div><div><h4>After sync</h4><pre>${esc(updated.draft) || "(empty)"}</pre></div></div>` : "<p>Your current wording is kept.</p>"}</section><section class="sync-review"><h3>Manga</h3><p>${selected.panels.length} → ${updated.panels.length} panels, based on this text and graph. Existing artwork is kept; changed context is marked for refresh.</p></section>`,
    () => {
      if (JSON.stringify(project) !== expected)
        throw new Error(
          "The story changed while this review was open. Close it and Sync again to review the latest version.",
        );
      saveModal(() => {
        project = result.project;
        u.netId = result.netId;
        u.connectFrom = null;
        u.tool = "select";
      }, `Synced “${selected.title}”. Undo restores the previous version.`);
    },
    { wide: changes.textChanged, submit: "Apply sync" },
  );
}
Object.assign(actions, {
  sync: () => syncSelected(),
  "toggle-sidebar": () => {
    u.sidebarHidden = !u.sidebarHidden;
    render();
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
  "select-scene": (el) => {
    u.sceneId = el.dataset.id;
    u.netId = null;
    u.panelId = null;
    u.selected = null;
    u.tool = "select";
    render();
  },
  "show-scene-net": () => {
    if (!scene()) return;
    u.netId = activeNet(project, scene().start).id;
    u.mode = "graph";
    u.tool = "select";
    u.connectFrom = null;
    render();
  },
  "select-net": (el) => {
    u.netId = el.dataset.id;
    u.mode = "graph";
    u.tool = "select";
    u.connectFrom = null;
    render();
  },
  "panel-artwork": (el) => {
    u.panelId = u.panelId === el.dataset.id ? null : el.dataset.id;
    render();
  },
  "upload-art": () => document.getElementById("art-file").click(),
  "choose-art": artworkModal,
  "use-art": (el) => {
    closeModal();
    commit(() => {
      selectedPanel().artwork = el.dataset.id;
      selectedPanel().artworkStale = false;
    });
  },
  "remove-art": () => commit(() => (selectedPanel().artwork = "")),
  "clean-art": () => {
    commit(() => removeUnusedArtwork(project));
    artworkModal();
  },
  "connect-personas": () => {
    if (net().personaIds.length < 2)
      return notify("Add two personas to connect them.");
    u.tool = u.tool === "connect" ? "select" : "connect";
    u.connectFrom =
      u.tool === "connect" && u.graphSelection?.type === "node"
        ? u.graphSelection.id
        : null;
    render();
  },
  "fit-graph": () => graphView?.fit(),
  "arrange-graph": () => {
    if (!graphView || !net().personaIds.length) return;
    const positions = graphView.arrange();
    commit(() => {
      net().nodes = positions;
    }, "Graph arranged. Undo restores your layout.");
    graphView?.fit();
  },
  "edit-graph-selection": () => {
    const selected = u.graphSelection;
    if (selected?.type === "node") personaModal(selected.id);
    if (selected?.type === "edge") relationModal(selected.id);
  },
  "delete-graph-selection": () => {
    const selected = u.graphSelection;
    if (!selected) return;
    if (selected.type === "node")
      actions["remove-persona"]({ dataset: { id: selected.id } });
    else
      commit(() => {
        net().relations = net().relations.filter((r) => r.id !== selected.id);
        u.graphSelection = null;
      }, "Connection removed. Undo is available.");
  },
  "export-pdf": async (el) => {
    if (!project.scenes.some((s) => s.panels.length))
      throw new Error("Add a panel before exporting.");
    const snapshot = copy(project);
    el.disabled = true;
    try {
      notify("Preparing your manga PDF…");
      const { createStoryboardPDF } = await import("./pdf-export.js");
      const pdf = await createStoryboardPDF(snapshot);
      download(
        "mangamation-manga.pdf",
        pdf.output("arraybuffer"),
        "application/pdf",
      );
    } finally {
      el.disabled = false;
    }
  },
  help: () =>
    openModal(
      "Scenes and relation nets",
      `<div class="help-steps"><div><b>1. Relation net</b><p>Click a persona or edge to select it; double-click or Enter edits it. Drag nodes or use arrow keys to move them. Arrange uses an undoable automatic layout. Use Connect, select the first and second persona (on the canvas or using their name buttons), then label and save their relationship. Escape cancels connecting. Each net starts at a diamond on the timeline.</p></div><div><b>2. Scene stager</b><p>Each diamond starts a relation net that stays active until the next diamond. A scene uses the net at its start, even if the scene extends past another diamond. Selecting a net opens a matching scene, or offers Create scene here if none exists. Tracks allow overlap. Click + Scene or draw a range on a timeline track. Arrange the scene’s personas, background, action, dialogue, visual notes, and sketches. Only personas from the net active at the scene’s start are available.</p></div><div><b>3. Sync</b><p>Sync connects story, graph and manga in one reviewed action. It detects the edited side and offers Story → graph + manga, Graph → story + manga, or both with conflict questions. AI Sync uses your OpenAI account to interpret natural writing, extract evidenced personas and relationships, and plan visual beats. You review before Apply; Undo restores all changes together. Basic Sync works without an API key and only matches explicit names and relationship phrases.</p></div><div><b>4. Manga</b><p>AI Sync plans drawable moments with source passages, action, cast, framing and dialogue. Unillustrated moments show their plan first. Generate artwork uses that plan and can use the previous panel as a design reference. Approved dialogue and captions are lettered by the app. Images are generated separately and API charges apply. Scene scope stays under the Text preview title.</p></div></div><p class="form-help">Drag scenes to change their start time or track; drag their right edge to change duration. A scene moved across a net boundary uses that net’s personas. Select a card header and use arrow keys to move it. Escape cancels a drag. Ctrl/⌘ Z undoes edits outside text fields. Projects save locally; export a project file for backup.</p>`,
    ),
});
const artInput = document.createElement("input");
artInput.type = "file";
artInput.id = "art-file";
artInput.accept = "image/png,image/jpeg,image/webp";
artInput.hidden = true;
document.body.append(artInput);
artInput.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  const id = selectedPanel()?.id,
    sid = u.sceneId,
    pid = projectId;
  if (!file) return;
  try {
    notify("Preparing artwork…");
    const asset = await readArtwork(file);
    if (pid !== projectId)
      throw new Error("The open story changed. Upload the artwork again.");
    const target = project.scenes
      .find((s) => s.id === sid)
      ?.panels.find((p) => p.id === id);
    if (id && !target) throw new Error("This panel no longer exists.");
    closeModal();
    commit(
      () => {
        const assetId = addArtwork(project, asset);
        if (target) {
          target.artwork = assetId;
          target.artworkStale = false;
        }
      },
      target ? "Artwork added." : "Artwork saved to your library.",
    );
    if (!target) artworkModal();
  } catch (error) {
    notify(error.message);
  }
});
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (el) {
    e.preventDefault();
    try {
      Promise.resolve(actions[el.dataset.action]?.(el)).catch((error) =>
        notify(error.message),
      );
    } catch (error) {
      notify(error.message);
    }
  }
});
document.addEventListener("dblclick", (e) => {
  const n = e.target.closest("[data-node]");
  if (n) personaModal(n.dataset.node);
  const bar = e.target.closest("[data-timeline-scene]");
  if (bar) {
    u.sceneId = bar.dataset.timelineScene;
    sceneModal();
  }
});
document.addEventListener("focusin", (e) => {
  if (e.target.id === "draft") draftEditing = false;
});
document.addEventListener("input", (e) => {
  if (e.target.id === "draft") {
    const owner = project.scenes.find((s) => s.id === e.target.dataset.sceneId);
    if (!owner) return;
    if (!draftEditing) {
      history.push(copy(project));
      future = [];
      draftEditing = true;
    }
    owner.draft = e.target.value;
    app
      .querySelector('[data-action="sync"]')
      ?.classList.toggle("pending", needsSync(project, owner));
    const status = app.querySelector(".sync-status");
    if (status) status.textContent = syncStatus(project, owner);
    const scopeStatus = app.querySelector(".scene-scope-status");
    if (scopeStatus && owner.storyScope)
      scopeStatus.textContent =
        owner.storyScope.source === storyFingerprint(project, owner)
          ? "AI-assisted"
          : "Changed · Sync to refresh";
    persist();
    const count = app.querySelector(".draft-meta span");
    if (count)
      count.textContent = `${e.target.value.trim() ? e.target.value.trim().split(/\s+/).length : 0} words`;
    app.querySelector('[data-action="undo"]').disabled = false;
  }
});
document.addEventListener("focusout", (e) => {
  if (e.target.id === "draft") {
    draftEditing = false;
    const value = e.target.value,
      s = project.scenes.find((s) => s.id === e.target.dataset.sceneId);
    if (s && s.draft !== value) {
      history.push(copy(project));
      future = [];
      s.draft = value;
      persist();
      const count = app.querySelector(".draft-meta span");
      if (count)
        count.textContent = `${value.trim() ? value.trim().split(/\s+/).length : 0} words`;
      app.querySelector('[data-action="undo"]').disabled = false;
    }
  }
});
document.getElementById("import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 45_000_000)
      throw new Error("Choose a project smaller than 45 MB.");
    const incoming = validateProject(JSON.parse(await file.text()));
    await createStory(incoming);
    notify("Imported as a separate story.");
  } catch (error) {
    notify(error.message);
  }
});
document.addEventListener("keydown", (e) => {
  const editing = e.target.matches("input,textarea,select,[contenteditable]");
  if (e.key === "Escape") {
    if (drag) {
      if (drag.before) project = drag.before;
      drag = null;
      document.body.classList.remove("dragging");
      render();
      return;
    }
    if (modalRoot.innerHTML) closeModal();
    else {
      u.tool = "select";
      u.connectFrom = null;
      u.graphSelection = null;
      render();
    }
    return;
  }
  if (modalRoot.innerHTML && e.key === "Tab") {
    const focus = [
      ...modalRoot.querySelectorAll(
        "button:not([disabled]),input:not([readonly]),textarea,select,a[href]",
      ),
    ];
    if (e.shiftKey && document.activeElement === focus[0]) {
      e.preventDefault();
      focus.at(-1)?.focus();
    } else if (!e.shiftKey && document.activeElement === focus.at(-1)) {
      e.preventDefault();
      focus[0]?.focus();
    }
  }
  if (editing || modalRoot.innerHTML) return;
  const cardHandle = e.target.closest("[data-card-handle]");
  if (
    cardHandle &&
    scene() &&
    ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
  ) {
    e.preventDefault();
    const key = cardHandle.dataset.cardHandle,
      step = e.shiftKey ? 5 : 1;
    commit(() => {
      const pos = scene().cards[key];
      pos[0] = clamp(
        pos[0] +
          (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
        4,
        68,
      );
      pos[1] = clamp(
        pos[1] +
          (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0),
        3,
        78,
      );
    });
    document.querySelector(`[data-card-handle="${key}"]`)?.focus();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    actions[e.shiftKey ? "redo" : "undo"]();
  }
  if (e.key === "Enter") {
    const b = e.target.closest("[data-timeline-scene]");
    if (b) {
      u.sceneId = b.dataset.timelineScene;
      u.netId = null;
      render();
    }
    const n = e.target.closest("[data-node]");
    if (n) personaModal(n.dataset.node);
  }
});
// A pointer gesture records a single undo step, regardless of its move events.
document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || modalRoot.innerHTML) return;
  const draft = document.getElementById("draft");
  const draftOwner = project.scenes.find(
    (s) => s.id === draft?.dataset.sceneId,
  );
  if (
    draft &&
    e.target !== draft &&
    draftOwner &&
    draft.value !== draftOwner.draft
  ) {
    history.push(copy(project));
    future = [];
    draftOwner.draft = draft.value;
    persist();
  }
  const node = e.target.closest("[data-node]"),
    handle = e.target.closest("[data-card-handle]"),
    bar = e.target.closest("[data-timeline-scene]"),
    marker = e.target.closest("[data-net]"),
    track = e.target.closest("[data-track]"),
    sketch = e.target.closest("#sketch-layer");
  if (handle && !e.target.closest("button") && u.tool !== "sketch") {
    drag = {
      type: "card",
      id: handle.dataset.cardHandle,
      rect: document.getElementById("stage-board").getBoundingClientRect(),
      initial: [...scene().cards[handle.dataset.cardHandle]],
      before: copy(project),
      x: e.clientX,
      y: e.clientY,
    };
  } else if (sketch && u.tool === "sketch") {
    const rect = sketch.getBoundingClientRect(),
      point = [
        clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100),
        clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100),
      ];
    if (scene().strokes.length >= 300) {
      notify("Clear some sketch strokes before adding more.");
      return;
    }
    drag = {
      type: "sketch",
      rect,
      before: copy(project),
      x: e.clientX,
      y: e.clientY,
    };
    scene().strokes.push([point]);
  } else if (bar) {
    const s = project.scenes.find((s) => s.id === bar.dataset.timelineScene);
    drag = {
      type: e.target.closest("[data-resize]") ? "resize" : "scene",
      id: s.id,
      initial: s.start,
      duration: s.duration,
      track: s.track,
      before: copy(project),
      x: e.clientX,
      y: e.clientY,
    };
  } else if (marker) {
    const n = project.nets.find((n) => n.id === marker.dataset.net);
    drag = {
      type: "net",
      id: n.id,
      initial: n.time,
      before: copy(project),
      x: e.clientX,
      y: e.clientY,
    };
  } else if (track) {
    const rect = track.getBoundingClientRect();
    drag = {
      type: "create",
      track: Number(track.dataset.track),
      start: Math.max(
        0,
        Math.round(((e.clientX - rect.left) / u.timeScale) * 4) / 4,
      ),
      x: e.clientX,
      y: e.clientY,
    };
  }
  if (drag) {
    drag.moved = false;
    e.preventDefault();
    document.body.classList.add("dragging");
  }
});
document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
  const snap = (v) => Math.round(v * 4) / 4;
  if (drag.type === "card") {
    const pos = [
      clamp(drag.initial[0] + (dx / drag.rect.width) * 100, 4, 68),
      clamp(drag.initial[1] + (dy / drag.rect.height) * 100, 3, 78),
    ];
    scene().cards[drag.id] = pos;
    const elem = document.querySelector(`[data-card="${drag.id}"]`);
    elem.style.left = pos[0] + "%";
    elem.style.top = pos[1] + "%";
  } else if (drag.type === "sketch") {
    const st = scene().strokes.at(-1);
    if (st.length < 3000)
      st.push([
        clamp(((e.clientX - drag.rect.left) / drag.rect.width) * 100, 0, 100),
        clamp(((e.clientY - drag.rect.top) / drag.rect.height) * 100, 0, 100),
      ]);
    document.getElementById("sketch-layer").innerHTML = scene()
      .strokes.map(
        (st) =>
          `<polyline points="${st.map((p) => p.join(",")).join(" ")}" fill="none" stroke="#3c514a" stroke-width=".35" stroke-linecap="round"/>`,
      )
      .join("");
  } else if (drag.type === "scene" || drag.type === "resize") {
    const s = project.scenes.find((s) => s.id === drag.id),
      el = document.querySelector(`[data-timeline-scene="${s.id}"]`);
    if (drag.type === "scene") {
      s.start = clamp(snap(drag.initial + dx / u.timeScale), 0, 1000);
      s.track = clamp(drag.track + Math.round(dy / 42), 0, 3);
      el.style.left = s.start * u.timeScale + "px";
      el.style.transform = `translateY(${(s.track - drag.track) * 42}px)`;
    } else {
      s.duration = clamp(snap(drag.duration + dx / u.timeScale), 0.25, 100);
      el.style.width = s.duration * u.timeScale + "px";
    }
  } else if (drag.type === "net" && drag.initial !== 0) {
    const n = project.nets.find((n) => n.id === drag.id);
    n.time = clamp(snap(drag.initial + dx / u.timeScale), 0.25, 1000);
    document.querySelector(`[data-net="${n.id}"]`).style.left =
      n.time * u.timeScale + "px";
  }
});
document.addEventListener("pointerup", (e) => {
  if (!drag) return;
  const d = drag;
  drag = null;
  document.body.classList.remove("dragging");
  if (d.type === "create") {
    if (Math.abs(e.clientX - d.x) < 12) return;
    const end = d.start + (e.clientX - d.x) / u.timeScale,
      start = clamp(Math.round(Math.min(d.start, end) * 4) / 4, 0, 1000),
      duration = clamp(Math.round(Math.abs(end - d.start) * 4) / 4, 0.25, 100);
    commit(() => {
      if (project.scenes.length >= 200)
        throw new Error("This project supports up to 200 scenes.");
      if (start > 1000)
        throw new Error("Adjust the timeline before adding another scene.");
      const s = makeScene(
        start,
        d.track,
        activeNet(project, start).personaIds.slice(0, 2),
      );
      s.duration = duration;
      project.scenes.push(s);
      Object.assign(u, { sceneId: s.id, mode: "stage", netId: null });
    });
    return;
  }
  if (d.type === "scene" || d.type === "resize") {
    u.sceneId = d.id;
    u.netId = null;
    if (d.moved) reconcileScenes(project);
  }
  if (d.type === "net") {
    u.netId = d.id;
    u.mode = "graph";
    if (d.moved) {
      const n = net();
      if (project.nets.some((v) => v.id !== n.id && v.time === n.time)) {
        project = d.before;
        notify("A net already exists at this moment.");
        render();
        return;
      }
      project.nets.sort((a, b) => a.time - b.time);
      reconcileScenes(project);
    }
  }
  if (d.moved || d.type === "sketch") record(d.before);
  else {
    project = d.before;
    render();
  }
});
document.addEventListener("pointercancel", () => {
  if (drag?.before) project = drag.before;
  drag = null;
  document.body.classList.remove("dragging");
  render();
});
window.addEventListener("beforeunload", (e) => {
  if (dirty || savingPromise) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave().catch(() => {});
});
const imageTools = createImageTools({
  getContext: () => ({
    projectId,
    project,
    scene: scene(),
    panel: selectedPanel(),
  }),
  render,
  notify,
  openModal,
  closeModal,
  applyArtwork: (asset, owner) => {
    let applied = false;
    commit(() => {
      const panel = project.scenes
        .find((s) => s.id === owner.sceneId)
        ?.panels.find((p) => p.id === owner.panelId);
      if (!panel || projectId !== owner.projectId)
        throw new Error("This panel is no longer available.");
      panel.artwork = addArtwork(project, asset);
      panel.artworkStale = false;
      panel.illustration = false;
      applied = true;
    });
    return applied;
  },
});
Object.assign(actions, imageTools.actions);
const storyTools = createStoryTools({
  onConnectionChanged: imageTools.refreshStatus,
  basicSync: syncSelected,
  getContext: () => ({ projectId, project, scene: scene() }),
  openModal,
  closeModal,
  saveModal,
  notify,
  applyProject: (result) => {
    project = result.project;
    u.netId = result.netId;
    u.graphSelection = null;
  },
});
Object.assign(actions, storyTools.actions);
await boot();
await imageTools.refreshStatus();
render();
