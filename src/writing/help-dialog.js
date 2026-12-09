import { el, modal } from "./writing-dom.js";
import { exportLog, summary } from "./study-log.js";

export function openHelp({ onClose } = {}) {
  const steps = [
    ["Start with relationships", "Add your characters to the graph, then connect them. Relation nets record how those relationships change over story time."],
    ["Make scenes on the timeline", "Drag a time range to add a scene. Ten time units start with ten panels; crowded text adds panels so the artwork stays clear. Open a scene in Stager, or use the previous and next buttons. Collapse the timeline when you need more room."],
    ["Stage the scene", "Choose characters from the graph in Cast. Drag a note’s connection handle to a character, or a character’s handle to a note. You can also click one handle and then the other. Use Dialogue and Details to describe what happens. Upload drawings for characters or the background; label sketches to guide their poses and positions."],
    ["Sync in the direction you want", "Hover or focus Sync to preview the affected scenes. The right arrow weaves graph changes, actions, selected expressions, and connected notes into the writing; the left arrow updates the graph from the writing. Conflicts open a review, with the chosen direction taking priority. AI revises whole scenes and dialogue with the surrounding story. Failed updates are not applied."],
    ["Read and build your manga", "Manga is a book that reads left to right. Turn pages with the arrows, page edges, or page slider; Full screen gives you a larger view. Build manga can generate a scene, the cover, missing drawings, or the whole book. Whole-book builds include the cover after the panels. The inspector shows its prompt and visual references. Rebuilding one scene keeps the other scenes’ artwork."],
  ];
  let dialog;
  const close = el("button", { type: "button", class: "w-btn w-help-close", onclick: () => dialog.close() }, "Close");
  const counts = summary();
  const content = el("div", { class: "w-help-content" },
    el("header", { class: "w-help-header" },
      el("div", {}, el("h2", {}, "Make a story in Mangamation"), el("p", {}, "Characters, scenes, writing, and manga share one story.")), close),
    el("div", { class: "w-help-body", tabIndex: 0, "aria-label": "Mangamation guide" },
      el("ol", { class: "w-help-steps" }, ...steps.map(([title, text], index) =>
        el("li", { class: "w-help-step" }, el("span", { class: "w-help-number", "aria-hidden": true }, index + 1),
          el("div", {}, el("h3", {}, title), el("p", {}, text))))),
      el("section", { class: "w-help-tips" }, el("h3", {}, "Move, select, and undo"),
        el("p", {}, "Drag empty canvas to pan. Drag a character to place it, or the Stage handle to move the stage and its cast together. Pinch or Ctrl-scroll to zoom; Fit shows all your content. Corner handles resize cards, characters, or the stage. Escape cancels a drag; Undo reverses a completed move. Materials includes characters, sticky notes, and images. Right-click for more actions. Delete removes a selected item; Undo restores it. Use the eraser for strokes and the area selector for sketch groups.")),
      el("section", { class: "w-help-tips" }, el("h3", {}, "Arrange and download the comic"),
        el("p", {}, "Speaker names identify dialogue and written thoughts. Drag a speech or thought bubble over the picture; its complete shape stays inside its panel. Click to edit its words or speaker. Arrow keys move a focused bubble, Home or Reset position restores automatic placement, and Undo restores a move. Captions keep their top or bottom positions. Download saves the whole book as HTML or the current page as PNG or SVG. Open the HTML book to print or save as PDF.")),
      el("section", { class: "w-help-tips" }, el("h3", {}, "Try a starting point"),
        el("p", {}, "Click the story title to open Mind the Gulf, a short classroom comedy, or The Night Train Letter test story. You can also generate a story from a premise. Edit its outline before generating scenes; Stop, Retry, and Continue keep you in control.")),
      el("section", { class: "w-help-tips" }, el("h3", {}, "Local study log"),
        el("p", {}, `${counts.text_edits} writing edits · ${counts.graph_edits} graph edits · ${counts.syncs_applied + counts.arrows_applied} syncs. Interaction counts stay in this browser and are separate from your project.`),
        el("button", { type: "button", class: "w-btn w-help-export", onclick: exportLog }, "Export study log (JSON)"))),
    el("footer", { class: "w-help-footer" }, "Stories save in this browser. More → Export makes a portable backup. Connect a key to use AI Sync and Draw with AI."));
  dialog = modal(content, { label: "Mangamation help", className: "w-help-dialog", onClose });
  close.focus();
  return dialog;
}
