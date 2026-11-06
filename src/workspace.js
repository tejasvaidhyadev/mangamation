import Sortable from "sortablejs";
import { frameStyle } from "./frame-layout.js";
import { renderImageControls } from "./image-ui.js";
import { orderedScenes, motions } from "./model.js";
import { projectProgress } from "./authoring.js";
import { esc, panelSVG } from "./art.js";
import { button, area, field, select } from "./ui.js";

export function renderBoard(p, u) {
  const progress = projectProgress(p),
    selectedScene = p.scenes.find((s) => s.id === u.sceneId),
    panel = selectedScene?.panels.find((v) => v.id === u.panelId),
    scenes = orderedScenes(p);
  return `<div class="board-heading"><span>Canvas</span><p>${progress.ready} / ${progress.total} ready</p><div class="tab-spacer"></div>${button("add-scene", "Scene", "plus", "small")}${button("toggle-inspector", "", "settings", "icon-button", 'aria-label="Toggle properties" title="Toggle properties"')}</div>
  <div class="board-layout ${u.inspectorHidden ? "hide-inspector" : ""}"><section id="canvas-dock" class="canvas-dock" aria-label="Storyboard canvas"><div id="board-viewport" tabindex="0" aria-label="Pan and zoom storyboard" class="board-viewport dotted"><div id="canvas-world"><div id="scene-order">${scenes.map((s, i) => `<section class="board-scene" data-id="${s.id}" style="left:${s.canvas.x}px;top:${s.canvas.y}px"><header><button class="scene-move panzoom-exclude" aria-label="Move scene ${i + 1} on canvas" title="Drag to move this scene and its frames">⠿</button><span class="scene-index">${String(i + 1).padStart(2, "0")}</span><div><h2>${esc(s.title)}</h2><small>${s.panels.length} panels · ${s.panels.filter((p) => p.status === "ready").length} ready</small></div><div class="scene-board-actions panzoom-exclude">${button("scene-up", "↑", "", "small", `data-id="${s.id}" aria-label="Move ${esc(s.title)} earlier" ${i === 0 ? "disabled" : ""}`)}${button("scene-down", "↓", "", "small", `data-id="${s.id}" aria-label="Move ${esc(s.title)} later" ${i === scenes.length - 1 ? "disabled" : ""}`)}${button("board-scene-settings", "", "settings", "icon-button", `data-id="${s.id}" aria-label="Edit ${esc(s.title)}"`)}${button("add-panel", "Panel", "plus", "small", `data-scene="${s.id}"`)}</div></header><div class="board-panels" data-scene-id="${s.id}">${s.panels.map((v, j) => `<article class="story-panel panzoom-exclude ${v.id === u.panelId ? "selected" : ""}" data-id="${v.id}" data-scene="${s.id}" style="${frameStyle(s, v)}" tabindex="0" aria-label="Panel ${j + 1} in ${esc(s.title)}"><div class="story-panel-top"><span class="frame-grip" aria-hidden="true">⠿</span><span>Panel ${j + 1}</span><span class="status-pill ${v.status === "ready" ? "ready" : ""}">${v.status === "ready" ? "Ready" : "Draft"}</span></div><button class="board-art" data-action="select-panel" data-id="${v.id}" data-scene="${s.id}" aria-label="Edit ${esc(s.title)}, panel ${j + 1}">${panelSVG(p, s, v, j)}</button><div class="panel-copy" data-action="select-panel" data-id="${v.id}" data-scene="${s.id}"><span data-inline-field="caption" title="Double-click to edit caption">${esc(v.caption) || "Double-click to add a caption"}</span><p data-inline-field="dialogue" title="Double-click to edit dialogue">${esc(v.dialogue) || "Add dialogue…"}</p></div><footer><span>${v.duration}s · ${esc(v.motion.replaceAll("-", " "))}</span>${button("select-panel", "Edit", "pen", "small", `data-id="${v.id}" data-scene="${s.id}"`)}</footer><div class="frame-selection" aria-hidden="true"><span class="resize-handle-frame resize-left resize-top corner-nw"></span><span class="resize-handle-frame resize-right resize-top corner-ne"></span><span class="resize-handle-frame resize-left resize-bottom corner-sw"></span><span class="resize-handle-frame resize-right resize-bottom corner-se"></span><span class="resize-handle-frame resize-left edge-w"></span><span class="resize-handle-frame resize-right edge-e"></span><span class="resize-handle-frame resize-top edge-n"></span><span class="resize-handle-frame resize-bottom edge-s"></span><span class="frame-size">${v.frame.width} × ${v.frame.height}</span></div></article>`).join("")}</div>${!s.panels.length ? `<div class="scene-add panzoom-exclude">${button("add-panel", "Add your first panel", "plus", "secondary", `data-scene="${s.id}"`)}</div>` : ""}</section>`).join("")}</div></div></div>
  ${!scenes.length ? `<div class="board-welcome"><div class="welcome-icon">${button("script", "", "book", "icon-button", 'aria-label="Import script"')}</div><h1>A space for your story.</h1><p>Bring in a script, then arrange your panels.</p>${button("script", "Import script", "plus", "primary")}${button("sample-script", "Try an example", "", "small")}</div>` : ""}
  <div class="canvas-toolbar" aria-label="Canvas tools">${button("canvas-select", "", "select", `icon-button ${u.canvasTool === "select" ? "active" : ""}`, 'aria-label="Select tool" title="Select (V)"')}${button("canvas-hand", "", "hand", `icon-button ${u.canvasTool === "hand" ? "active" : ""}`, 'aria-label="Hand tool" title="Hand (H) · Hold Space to pan"')}${button("canvas-frame", "Frame", "stage", u.canvasTool === "frame" ? "active" : "", 'aria-label="Frame tool" title="Draw a frame (F)"')}${button("canvas-text", "Text", "pen", u.canvasTool === "text" ? "active" : "", 'aria-label="Text tool" title="Edit text on canvas (T)"')}${button("upload-art", "Image", "image", "", 'aria-label="Add image" title="Upload an image"')}<span class="toolbar-divider"></span>${button("canvas-zoom-out", "−", "", "icon-button", 'aria-label="Zoom out"')}${button("canvas-reset", `${Math.round((u.canvasView?.scale || 1) * 100)}%`, "", "zoom-level", 'aria-label="Reset zoom to 100 percent"')}${button("canvas-zoom-in", "+", "", "icon-button", 'aria-label="Zoom in"')}${button("canvas-fit", "Fit", "", "small", 'title="Fit all panels (Shift 1)"')}</div><div class="canvas-hint">${u.canvasTool === "frame" ? "Drag on the canvas to create a frame · Esc to cancel" : u.canvasTool === "text" ? "Click a caption or dialogue to edit · Esc to cancel" : "Drag frames to move · Drag handles to resize · Space to pan"}</div></section>
  <aside id="properties-dock" class="panel-inspector" aria-label="Panel editor"><div class="inspector-tabs">${button("inspector-design", "Design", "", u.inspectorTab !== "generate" ? "active" : "")}${button("inspector-generate", "Generate", "spark", u.inspectorTab === "generate" ? "active" : "")}${button("toggle-inspector", "", "close", "icon-button", 'aria-label="Hide properties"')}</div><div class="inspector-body">${panel ? `<div class="inspector-title"><span class="eyebrow">PANEL ${selectedScene.panels.indexOf(panel) + 1}</span><h2>${esc(selectedScene.title)}</h2></div>${u.inspectorTab === "generate" ? renderImageControls(p, u, selectedScene, panel) : `<div class="frame-properties"><span class="eyebrow">POSITION & SIZE</span><div class="form-row">${field("X", "frame-x", panel.frame.x, "number", 'data-frame-field="x" step="1"')}${field("Y", "frame-y", panel.frame.y, "number", 'data-frame-field="y" step="1"')}</div><div class="form-row">${field("W", "frame-width", panel.frame.width, "number", 'data-frame-field="width" min="180" max="1600" step="1"')}${field("H", "frame-height", panel.frame.height, "number", 'data-frame-field="height" min="220" max="1600" step="1"')}</div>${button("canvas-fit-selection", "Zoom to selection", "", "small full", 'title="Shift 2"')}</div><div class="inspector-preview">${panelSVG(p, selectedScene, panel)}</div><div class="artwork-actions">${button("upload-art", "Upload image", "upload", "secondary full")}${button("choose-art", "Saved artwork", "image", "small full")}${panel.artwork ? button("remove-art", "Remove image", "", "small full") : ""}</div><div id="panel-fields" data-scene-id="${selectedScene.id}" data-panel-id="${panel.id}">${area("Description", "caption", panel.caption, 'rows="3" maxlength="20000" data-panel-field')}${area("Dialogue", "dialogue", panel.dialogue, 'rows="3" maxlength="20000" data-panel-field')}<div class="form-row">${field("Duration · seconds", "duration", panel.duration, "number", 'min="0.5" max="30" step="0.5" data-panel-field')}${select("Motion", "motion", motions, panel.motion).replace("<select", "<select data-panel-field")}</div>${select("Progress", "status", ["draft", "ready"], panel.status || "draft").replace("<select", "<select data-panel-field")}</div><div class="inspector-section"><div class="form-row">${button("board-panel-earlier", "← Earlier", "", "small")}${button("board-panel-later", "Later →", "", "small")}</div><div class="form-row">${button("duplicate-panel", "Duplicate", "copy", "small")}${button("remove-board-panel", "Delete", "trash", "danger small")}</div></div>`}` : `<div class="inspector-empty"><span class="eyebrow">STORYBOARD</span><h2>${esc(p.title)}</h2><div class="document-stats"><span>Scenes<b>${scenes.length}</b></span><span>Panels<b>${progress.total}</b></span><span>Ready<b>${progress.ready}</b></span></div><p>Select a panel to edit its text, artwork, and motion.</p>${button("script", "Import script", "upload", "secondary full")}</div>`}</div></aside></div>`;
}

export function mountBoard({ onPanelMove, onSceneOrder }) {
  const instances = [];
  const order = document.querySelector(".scene-list");
  if (order)
    instances.push(
      Sortable.create(order, {
        animation: 150,
        forceFallback: true,
        handle: ".scene-no",
        ghostClass: "sort-ghost",
        onEnd: (e) => {
          if (e.oldIndex !== e.newIndex)
            queueMicrotask(() =>
              onSceneOrder([...order.children].map((v) => v.dataset.id)),
            );
        },
      }),
    );
  for (const element of document.querySelectorAll(".panel-layers"))
    instances.push(
      Sortable.create(element, {
        group: "panels",
        animation: 150,
        forceFallback: true,
        handle: ".layer-symbol",
        ghostClass: "sort-ghost",
        emptyInsertThreshold: 40,
        onEnd: (e) =>
          queueMicrotask(() =>
            onPanelMove(
              e.from.dataset.sceneId,
              e.to.dataset.sceneId,
              e.item.dataset.id,
              e.newIndex,
            ),
          ),
      }),
    );
  return () => instances.splice(0).forEach((s) => s.destroy());
}
