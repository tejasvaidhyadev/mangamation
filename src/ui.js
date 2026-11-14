import { scopeContent } from "./scope-view.js";
import { storyFingerprint } from "./story-assistant.js";
import { needsSync, syncStatus } from "./sync.js";
import { workspaceSelection } from "./selection.js";
import { renderImageControls } from "./image-ui.js";
import { activeNet, sceneCast, netWindow } from "./model.js";
import { esc, portrait, backgroundSVG, panelSVG } from "./art.js";
const paths = {
  sync: "M20 7A8 8 0 0 0 6 5L3 8M3 3v5h5M4 17a8 8 0 0 0 14 2l3-3M21 21v-5h-5",
  hand: "M8 13V6a2 2 0 0 1 4 0v6-8a2 2 0 0 1 4 0v8-5a2 2 0 0 1 4 0v9c0 4-3 6-7 6-3 0-5-2-6-4l-3-5c-1-3 2-4 4 0z",
  plus: "M12 5v14M5 12h14",
  undo: "M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12",
  redo: "M15 5l5 5-5 5M20 10H10a6 6 0 0 0 0 12",
  graph: "M7 6h10M6 8l6 10M18 8l-6 10M3 3h6v6H3zM15 3h6v6h-6zM9 16h6v6H9z",
  stage: "M3 4h18v15H3zM3 9h18M8 4v15",
  book: "M12 5v15M3 4q5-2 9 1 4-3 9-1v15q-5-2-9 1-4-3-9-1z",
  play: "M7 4l13 8-13 8z",
  download: "M12 3v12M7 10l5 5 5-5M4 16v5h16v-5",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v5h16v-5",
  chevron: "M9 5l7 7-7 7",
  check: "M4 12l5 5L20 6",
  close: "M5 5l14 14M5 19L19 5",
  person: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-3a8 8 0 0 1 16 0v3",
  link: "M8 16l8-8M9 7l2-2a5 5 0 0 1 7 7l-2 2M15 17l-2 2a5 5 0 0 1-7-7l2-2",
  pen: "M4 16L16 4l4 4L8 20l-5 1zM14 6l4 4",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
  copy: "M9 9h12v12H9zM15 9V3H3v12h6",
  spark: "M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z",
  help: "M9 8a3 3 0 0 1 6 0c0 3-3 2-3 6M12 18v1",
  menu: "M4 6h16M4 12h16M4 18h16",
  image: "M3 3h18v18H3zM3 17l6-6 5 5 4-4 3 3M14 7h1",
  clock: "M12 7v5l4 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  arrow: "M4 12h16M14 6l6 6-6 6",
  select: "M5 3l14 10-7 1-3 7z",
  diamond: "M12 3l9 9-9 9-9-9z",
  settings: "M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6",
};
export const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.spark}"/></svg>`;
export const button = (action, label, i = "", cls = "", extra = "") =>
  `<button type="button" class="${cls}" data-action="${action}" ${extra}>${i ? icon(i) : ""}${label}</button>`;
export const time = (v) => Number(v.toFixed(2)).toString();
export const field = (label, name, value = "", type = "text", extra = "") =>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
export const area = (label, name, value = "", extra = "") =>
  `<label class="field"><span>${label}</span><textarea name="${name}" ${extra}>${esc(value)}</textarea></label>`;
export const select = (label, name, values, value) =>
  `<label class="field"><span>${label}</span><select name="${name}">${values
    .map((v) => {
      const id = typeof v === "string" ? v : v.id,
        l = typeof v === "string" ? v : v.name;
      return `<option value="${esc(id)}" ${id === value ? "selected" : ""}>${esc(l)}</option>`;
    })
    .join("")}</select></label>`;
// Writing view (proposal Figure 1): the header follows the sketch; the body is
// mounted once by src/writing/writing-view.js and preserved across renders.
function writingShell(p, u) {
  return `<header class="topbar w-topbar">
    <a class="brand" href="./" aria-label="Mangamation home">${icon("graph")}</a>
    <span class="w-brand-name">Mangamation</span>
    <div class="project-name">${button("project", esc(p.title), "", "project-button", 'title="Story title, chapter and examples"')}</div>
    <div class="w-chapter" aria-label="Chapter">${esc(p.subtitle.split("·")[0].trim() || "Chapter 1")}</div>
    <span class="save-state ${u.saveError ? "error" : ""}" role="status">${u.saveError ? "Save failed" : u.saving ? "Saving…" : "Saved locally"}</span>
    <div class="top-actions">${button("library", "Projects", "", "small")}${button("undo", "Undo", "undo", "small w-undo", (!u.canUndo ? "disabled " : "") + 'aria-label="Undo"')}${button("redo", "", "redo", "icon-button", 'aria-label="Redo" ' + (!u.canRedo ? "disabled" : ""))}${button("view-studio", "Studio", "stage", "small", 'title="Scene boards, artwork, playback and export"')}${button("export", "", "download", "icon-button", 'aria-label="Export"')}${button("build-manga", "Build manga", "", "w-build")}</div>
  </header><div id="writing-root" class="writing-root"></div>`;
}
export function renderUI(p, u) {
  if (u.view === "writing") return writingShell(p, u);
  u = { ...u, ...workspaceSelection(p, u) };
  const s = p.scenes.find((s) => s.id === u.sceneId);
  const n = p.nets.find((n) => n.id === u.netId) || activeNet(p, s?.start || 0);
  return `<header class="topbar">
    ${button("toggle-sidebar", "", "menu", "icon-button", 'aria-label="Toggle scene list"')}
    <a class="brand" href="./" aria-label="Mangamation home">${icon("graph")}</a>
    <div class="project-name">${button("project", esc(p.title), "", "project-button")}</div>
    <span class="save-state ${u.saveError ? "error" : ""}" role="status">${u.saveError ? "Save failed" : u.saving ? "Saving…" : "Saved locally"}</span>
    <div class="top-actions">${button("library", "Projects", "", "small")}${button("undo", "", "undo", "icon-button", 'aria-label="Undo" ' + (!u.canUndo ? "disabled" : ""))}${button("redo", "", "redo", "icon-button", 'aria-label="Redo" ' + (!u.canRedo ? "disabled" : ""))}${button("export", "Export", "download", "secondary small")}</div>
  </header><div class="shell ${u.sidebarHidden ? "hide-sidebar" : ""}"><aside class="sidebar" id="layers-dock">${sidebar(p, u, n)}</aside><main class="studio" id="studio-dock">
    <nav class="workspace-tabs" aria-label="Workspace">${button("view-writing", "Writing", "pen", "", 'title="Chapter draft, relation net and timeline (Figure 1)"')}${button("graph", "Relation net", "graph", u.mode === "graph" ? "active" : "", 'aria-pressed="' + (u.mode === "graph") + '"')}${button("stage", "Scene stager", "stage", u.mode === "stage" ? "active" : "", 'aria-pressed="' + (u.mode === "stage") + '"')}<div class="tab-spacer"></div>${button("help", "", "help", "icon-button", 'aria-label="Help"')}</nav>
    <div class="workspace"><section class="editor-pane" id="editor-pane"><div class="pane-toolbar">${u.mode === "graph" ? button("add-persona", "Persona", "plus", "secondary small") + button("connect-personas", u.tool === "connect" ? "Cancel connection" : "Connect", "link", u.tool === "connect" ? "small active" : "small", 'aria-pressed="' + (u.tool === "connect") + '"') : button("tool", "Select", "select", u.tool !== "sketch" ? "small active" : "small", 'data-tool="select"') + button("tool", "Sketch", "pen", u.tool === "sketch" ? "small active" : "small", 'data-tool="sketch"') + button("clear-sketch", "", "trash", "icon-button", 'aria-label="Clear sketch" ' + (!s?.strokes.length ? "disabled" : "")) + ""}</div>${u.mode === "graph" ? graph(p, u, n) : stage(p, u, s)}</section><section class="preview-pane" id="preview-pane"><div class="pane-toolbar"><div class="segmented">${button("text", "Text", "", u.preview === "text" ? "active" : "", 'aria-label="Text preview"')}${button("manga", "Manga", "", u.preview === "manga" ? "active" : "", 'aria-label="Manga preview"')}</div>${button("sync", "Sync", "sync", "sync-button small" + (needsSync(p, s) ? " pending" : ""), 'title="Sync story, graph and manga with a reviewed proposal" ' + (!s ? "disabled" : ""))}</div>${preview(p, u, s)}</section></div>
    <div class="timeline-dock" aria-label="Story timeline">${timeline(p, u, n)}</div>
  </main></div>`;
}
function sidebar(p, u, n) {
  const scenes = [...p.scenes].sort(
    (a, b) => a.start - b.start || a.track - b.track,
  );
  return `<div class="sidebar-heading"><span>Scenes</span>${button("add-scene", "", "plus", "icon-button", 'aria-label="Add scene"')}</div><div class="sidebar-scroll"><nav class="scene-list" aria-label="Scenes">${scenes.map((s, i) => `<button class="scene-item ${s.id === u.sceneId ? "selected" : ""}" data-action="select-scene" data-id="${s.id}"><span class="scene-no">${String(i + 1).padStart(2, "0")}</span><span><strong>${esc(s.title)}</strong><small>Time ${time(s.start)}–${time(s.start + s.duration)} · Track ${s.track + 1}</small></span></button>`).join("") || '<p class="empty-small">Add a scene or draw a range on the timeline.</p>'}</nav><div class="sidebar-heading"><span>Relation nets</span>${button("add-net", "", "plus", "icon-button", 'aria-label="Add relation net"')}</div><nav class="scene-list" aria-label="Relation nets">${[
    ...p.nets,
  ]
    .sort((a, b) => a.time - b.time)
    .map(
      (v) =>
        `<button class="scene-item ${v.id === n.id ? "selected" : ""}" data-action="select-net" data-id="${v.id}"><span class="scene-no">◆</span><span><strong>${esc(v.label)}</strong><small>Time ${time(v.time)} · ${v.personaIds.length} personas</small></span></button>`,
    )
    .join(
      "",
    )}</nav></div><div class="sidebar-bottom"><p class="empty-small">Scenes use the relation net active at their start time.</p></div>`;
}

function graph(p, u, n) {
  const window = netWindow(p, n);
  // Keep the Cytoscape container first: moving it during a DOM patch destroys its renderer.
  const first = p.personas.find((person) => person.id === u.connectFrom)?.name;
  const selected = u.graphSelection?.netId === n.id ? u.graphSelection : null;
  const selectedLabel =
    selected?.type === "node"
      ? p.personas.find((person) => person.id === selected.id)?.name
      : n.relations.find((r) => r.id === selected?.id)?.label;
  return `<div class="canvas-context"><div><h1>${esc(n.label)}</h1><p>Active ${window.end === null ? `from ${time(n.time)} onward` : `from ${time(n.time)} until ${time(window.end)}`} · ${n.personaIds.length} personas · ${window.sceneIds.length} scene${window.sceneIds.length === 1 ? "" : "s"}</p></div>${button("net-settings", "", "settings", "icon-button", 'aria-label="Edit relation net"')}</div><div class="graph-board dotted"><div id="cy-graph" tabindex="0" aria-label="Relationship graph. Select a persona, then use arrow keys to move, Enter to edit, or Delete to remove."></div>${!n.personaIds.length ? `<div class="canvas-empty"><h2>Start with your personas.</h2>${button("add-persona", "Add a persona", "plus", "primary")}</div>` : ""}<div class="canvas-bottom">${u.tool === "connect" ? `<div class="connection-guide" role="status">${first ? `2. Connect <strong>${esc(first)}</strong> to another persona` : "1. Choose the first persona"}<small>Click a node or its name below. Escape cancels.</small></div>` : selectedLabel ? `<div class="graph-selection"><strong>${esc(selectedLabel)}</strong>${button("edit-graph-selection", "Edit", "pen", "small")}${selected.type === "node" ? button("connect-personas", "Connect", "link", "small") : button("delete-graph-selection", "Remove", "trash", "small")}</div>` : "<span>Drag to move · Click to select · Double-click to edit</span>"}${button("arrange-graph", "Arrange", "", "small", 'aria-label="Arrange graph" title="Arrange personas with Cytoscape"')}${button("fit-graph", "Fit", "", "small", 'aria-label="Fit graph"')}</div></div><details class="graph-list"><summary>Personas & relationships</summary><div class="graph-access"><span>Personas:</span>${n.personaIds
    .map((id) => {
      const c = p.personas.find((v) => v.id === id);
      return button(
        "graph-persona",
        esc(c.name),
        "person",
        u.connectFrom === id ? "small connecting" : "small",
        `data-id="${id}"`,
      );
    })
    .join(
      "",
    )}<span>Relationships:</span>${n.relations.map((r) => button("edit-relation", esc(p.personas.find((p) => p.id === r.from).name) + " ↔ " + esc(p.personas.find((p) => p.id === r.to).name) + ": " + esc(r.label), "", "small", `data-id="${r.id}"`)).join("") || "<small>Connect two characters to begin.</small>"}</div></details>`;
}

function stage(p, u, s) {
  if (!s)
    return `<div class="preview-empty"><h2>Stage a scene</h2><p>Add a scene, or draw its duration on the timeline.</p>${button("add-scene", "Add scene", "plus", "primary")}</div>`;
  const n = activeNet(p, s.start),
    cast = sceneCast(p, s);
  const card = (key, title, content, cls = "") =>
    `<div class="stage-card ${cls}" id="stage-card-${key}" data-card="${key}" style="left:${s.cards[key][0]}%;top:${s.cards[key][1]}%"><div class="card-handle" tabindex="0" role="group" aria-label="Move ${title}" data-card-handle="${key}"><span>${title}</span>${button("edit-card", "", "pen", "icon-button", `data-card-key="${key}" aria-label="Edit ${title}"`)}</div>${content}</div>`;
  return `<div class="canvas-context"><div><span class="eyebrow">SCENE STAGER</span><h1>${esc(s.title)}</h1><p>${icon("clock")} ${time(s.start)} — ${time(s.start + s.duration)} <span>·</span> ${esc(n.label)}</p></div>${button("scene-settings", "", "settings", "icon-button", 'aria-label="Edit scene"')}</div><div class="stage-board dotted ${u.tool === "sketch" ? "sketching" : ""}" id="stage-board">${card("cast", "Personas", `<div class="stage-cast">${cast.map((c) => `<div><div class="stage-portrait">${portrait(c, { full: true })}</div><span>${esc(c.name)}</span></div>`).join("") || "<p>Choose personas from the active net.</p>"}</div>`, "cast-card")}${card("background", "Background", `<div class="stage-scenery">${backgroundSVG(s.background)}</div><span class="background-label">${esc(s.background)}</span>`, "background-card")}${card("action", "What happens", `<p>${esc(s.action) || "What changes in this scene?"}</p>`, "note-card yellow")}${card("dialogue", "Dialogue", `<p>${esc(s.dialogue) || "Give your personas something to say."}</p>`, "note-card dialogue-card")}${card("notes", "Visual note", `<p>${esc(s.notes) || "Frame the moment. Describe a shot or a detail."}</p>`, "note-card mint")}<svg class="sketch-layer" id="sketch-layer" viewBox="0 0 100 100" preserveAspectRatio="none">${s.strokes.map((st) => `<polyline points="${st.map((p) => p.join(",")).join(" ")}" fill="none" stroke="#3c514a" stroke-width=".35" stroke-linecap="round"/>`).join("")}</svg><div class="canvas-bottom"><span>${u.tool === "sketch" ? "Draw on the board. Sketches appear in your panels." : "Drag card headers to arrange your scene."}</span>${button("composition", "Panel composition", "settings", "small")}</div></div>`;
}
function preview(p, u, s) {
  if (!s)
    return `<div class="preview-empty"><h2>No scene uses this net yet</h2><p>Create a scene at time ${time(p.nets.find((n) => n.id === u.netId)?.time || 0)} to write its text and manga.</p>${button("add-scene", "Create scene here", "plus", "secondary", `data-start="${p.nets.find((n) => n.id === u.netId)?.time || 0}"`)}</div>`;
  const n = activeNet(p, s.start);
  return `<div class="preview-content ${u.preview === "text" ? "text-content" : ""}" id="scene-preview-${s.id}-${u.preview}"><div class="preview-heading"><h2>${esc(s.title)}</h2><div class="scene-binding">${time(s.start)}–${time(s.start + s.duration)} · ${button("show-scene-net", esc(n.label), "diamond", "binding-link", 'aria-label="Show this scene’s relation net"')}</div><p class="sync-status" role="status">${esc(syncStatus(p, s))}</p></div>${u.preview === "text" ? `${sceneScope(p, s)}<label class="sr-only" for="draft">Scene draft</label><textarea id="draft" data-scene-id="${s.id}" maxlength="20000" class="draft-editor" aria-describedby="draft-help" spellcheck="true" placeholder="Write your scene here, then Sync to update its graph and manga.">${esc(s.draft)}</textarea><p class="draft-help" id="draft-help">Write naturally. Sync reviews changes to your graph and manga.</p>` : `<p class="manga-preview-note">${s.panels.some((p) => !p.artwork) ? (s.panels.some((p) => p.visual) ? "Manga plan · Review each moment, then generate its artwork." : "Layout preview · Sync with AI to plan visual moments.") : "Scene artwork · Based on the synced text and graph."}</p><div class="manga-panels">${s.panels.map((v, i) => mangaPanel(p, u, s, v, i)).join("") || '<div class="panel-empty"><p>Write your scene, then Sync to create its manga preview.</p></div>'}</div>`}</div>${u.preview === "manga" ? `<div class="preview-footer compact">${button("play", "Play scene animation", "play", "small", !s.panels.length ? "disabled" : "")}</div>` : ""}`;
}
function mangaPanel(p, u, s, v, i) {
  const planned = v.visual && !v.artwork;
  return `<article class="panel-card ${planned ? "planned-panel" : ""}">${!planned ? `<button class="panel-art-button" data-action="edit-panel" data-id="${v.id}" aria-label="Edit panel ${i + 1}">${panelSVG(p, s, v, i)}</button>` : ""}<div class="panel-meta"><span>${String(i + 1).padStart(2, "0")} · ${esc(v.shot)}</span>${planned ? button("edit-panel", "Edit plan", "", "small", `data-id="${v.id}" aria-label="Edit panel ${i + 1}"`) : ""}${button("panel-artwork", v.artwork ? "Artwork" : "Generate artwork", "image", "small", `data-id="${v.id}"`)}</div>${v.visual ? `<div class="panel-direction"><strong>${esc(v.beat || "Visual moment")}</strong><p>${esc(v.visual)}</p><details><summary>Source passage</summary><p>${esc(v.source || "")}</p></details></div>` : ""}${v.caption || v.dialogue ? `<p class="panel-story">${esc([v.caption, v.dialogue].filter(Boolean).join("\n"))}</p>` : ""}${v.artwork && v.artworkStale ? '<p class="artwork-stale">Story changed. Refresh artwork when ready.</p>' : ""}${u.panelId === v.id ? `<div class="scene-image-editor">${button("upload-art", "Upload image", "upload", "secondary small")}${button("choose-art", "Saved artwork", "image", "small")}${renderImageControls(p, u, s, v)}</div>` : ""}</article>`;
}
function sceneScope(p, s) {
  const scope = s.storyScope;
  const status = scope
    ? scope.source === storyFingerprint(p, s)
      ? "AI-assisted"
      : "Changed · Sync to refresh"
    : "Not defined";
  return `<details class="scene-scope" data-scene-id="${s.id}"><summary>Scene scope <span class="scene-scope-status">${status}</span></summary><div class="scope-body">${scope ? scopeContent(scope) : "<p>Sync with AI to suggest this scene’s purpose, conflict, key beats and ending from your text and graph.</p>"}</div></details>`;
}
function timeline(p, u, n) {
  const end = Math.max(
      10,
      ...p.scenes.map((s) => s.start + s.duration + 1),
      ...p.nets.map((n) => n.time + 1),
    ),
    ticks = Math.ceil(end),
    width = ticks * u.timeScale,
    tracks = Math.max(2, ...p.scenes.map((s) => s.track + 1));
  const interval = netWindow(p, n);
  return `<section class="timeline"><div class="timeline-top"><div><h2>Story timeline</h2></div><div>${button("timeline-zoom-out", "−", "", "icon-button", 'aria-label="Zoom timeline out"')}${button("timeline-zoom-in", "+", "", "icon-button", 'aria-label="Zoom timeline in"')}</div></div><div class="timeline-body"><div class="track-labels"><div>STORY TIME</div><div>${icon("diamond")} Relation nets</div>${Array.from({ length: tracks }, (_, i) => `<div><span class="track-dot track-${i}"></span>Scene track ${i + 1}</div>`).join("")}</div><div class="timeline-scroll"><div class="timeline-grid" style="width:${width}px;--unit:${u.timeScale}px"><div class="ruler">${Array.from({ length: ticks + 1 }, (_, i) => `<span style="left:${i * u.timeScale}px">${i}</span>`).join("")}</div><div class="net-track"><div class="net-interval" style="left:${n.time * u.timeScale}px;width:${((interval.end ?? ticks) - n.time) * u.timeScale}px" title="${esc(n.label)} is active from ${n.time}${interval.end === null ? " onward" : " until " + interval.end}"></div>${p.nets.map((v, i) => `<button class="net-marker ${v.id === n.id ? "active" : ""}" data-action="select-net" data-id="${v.id}" data-net="${v.id}" aria-label="${esc(v.label)} at time ${v.time}" style="left:${v.time * u.timeScale}px" title="${esc(v.label)} · Time ${v.time}"><span>◆</span><small>N${i + 1}</small></button>`).join("")}</div>${Array.from(
    { length: tracks },
    (_, i) =>
      `<div class="scene-track" data-track="${i}">${p.scenes
        .filter((s) => s.track === i)
        .map(
          (s) =>
            `<div class="timeline-scene ${s.id === u.sceneId ? "selected" : ""} track-${i}" role="button" tabindex="0" data-timeline-scene="${s.id}" style="left:${s.start * u.timeScale}px;width:${s.duration * u.timeScale}px" data-active-net="${activeNet(p, s.start).id}" title="${esc(s.title)} · ${s.start}–${s.start + s.duration} · Uses ${esc(activeNet(p, s.start).label)}"><span class="scene-grip">⋮</span><span>${esc(s.title)}</span><span class="resize-handle" data-resize="${s.id}" title="Drag to resize">Ⅱ</span></div>`,
        )
        .join("")}</div>`,
  ).join(
    "",
  )}</div></div></div><div class="timeline-caption"><span>◆ Relation net · Bars are scenes</span><span>Drag to move · Edge to resize</span></div></section>`;
}
