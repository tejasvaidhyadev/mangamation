import { mangaBuildPlan } from "./manga-render.js";
import { artworkIsCurrent, imageHash } from "./art-job.js";

export function mangaArtworkStatus(project, { rtl = false, plan = mangaBuildPlan(project, { rtl }) } = {}) {
  const items = plan.map(item => ({ ...item, outdated: item.hasArt && !artworkIsCurrent(project, plan, item) }));
  const missing = items.filter(item => !item.hasArt).length;
  const outdated = items.filter(item => item.outdated).length;
  const generated = items.length - missing - outdated;
  const cover = items.find(item => item.kind === "cover") || null;
  const panels = items.filter(item => item.kind !== "cover");
  const panelMissing = panels.filter(item => !item.hasArt).length;
  const panelOutdated = panels.filter(item => item.outdated).length;
  const panelGenerated = panels.length - panelMissing - panelOutdated;
  const parts = [];
  if (panelGenerated) parts.push(`${panelGenerated} generated`);
  if (panelOutdated) parts.push(`${panelOutdated} need updating`);
  if (panelMissing) parts.push(`${panelMissing} not generated`);
  if (cover) parts.push(cover.outdated ? "Cover needs updating" : cover.hasArt ? "Cover generated" : "Cover not generated");
  return { items, total: items.length, generated, outdated, missing, cover, panelCount: panels.length,
    text: parts.join(" · ") || "No pages yet",
    title: `${generated} current generated images; ${outdated} outdated or unverified images; ${missing} without generated art. Saved artwork remains visible when it needs updating. Use Build manga to generate missing or updated images; Drawings shows the built-in preview.` };
}

/** All inputs that can change panels, art status, or request references. */
export function mangaRenderKey(project, { rtl = false, art = true } = {}) {
  return JSON.stringify([rtl, art, project.title, project.subtitle, project.mangaCover, project.mangaCoverSource, project.personas, project.nets, project.readingOrder,
    project.scenes.map(({ sync, ...scene }) => scene),
    Object.entries(project.assets || {}).map(([id, asset]) => [id, asset.name, asset.type, imageHash(project, asset.data)])]);
}
