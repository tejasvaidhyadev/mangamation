import { esc } from "./art.js";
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
export const field = (label, name, value = "", type = "text", extra = "") =>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
export function renderHeader(p, u) {
  return `<header class="topbar w-topbar w-compact-header">
    <a class="brand" href="" aria-label="Mangamation home">${icon("graph")}</a>
    <span class="w-brand-name">Mangamation</span>
    <div class="project-name">${button("project", esc(p.title), "", "project-button", 'title="Story title, chapter and examples"')}</div>
    <div class="w-header-slot"></div>
    <span class="save-state ${u.saveError ? "error" : ""}" role="status">${u.saveError ? "Save failed" : u.saving ? "Saving…" : "Saved locally"}</span>
    <div class="top-actions">
      <div class="w-action-group w-history" role="group" aria-label="Edit history">${button("undo", "", "undo", "icon-button", (!u.canUndo ? "disabled " : "") + 'aria-label="Undo" title="Undo (⌘/Ctrl Z)"')}${button("redo", "", "redo", "icon-button", 'aria-label="Redo" title="Redo (⌘/Ctrl Shift Z)" ' + (!u.canRedo ? "disabled" : ""))}</div>
      <details class="w-header-more"${u.moreOpen ? " open" : ""}>
        <summary aria-controls="header-more-actions">More <span aria-hidden="true">⌄</span></summary>
        <div id="header-more-actions" class="w-header-more-actions" role="group" aria-label="More story actions">
          ${button("library", "Projects", "book", "", 'title="Open your saved projects"')}
          ${button("export", "Export", "download", "", 'title="Download a project, manga or written draft"')}
        </div>
      </details>
      ${button("build-manga", u.mangaBuild?.running ? `Building ${u.mangaBuild.completed}/${u.mangaBuild.total}…` : "Build manga", "", "w-build", `aria-busy="${!!u.mangaBuild?.running}" title="${u.mangaBuild?.running ? "View manga progress" : "Choose scenes and illustration settings"}"`)}
    </div>
  </header>`;
}
