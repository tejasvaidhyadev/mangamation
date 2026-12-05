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
  if (panelMissing) parts.push(`${panelMissing} built-in drawing${panelMissing === 1 ? "" : "s"}`);
  if (cover) parts.push(cover.outdated ? "Cover needs updating" : cover.hasArt ? "Cover generated" : "Cover built-in");
  return { items, total: items.length, generated, outdated, missing, cover, panelCount: panels.length,
    text: parts.join(" · ") || "No pages yet",
    title: `${generated} current generated images; ${outdated} outdated or unverified images; ${missing} without generated art. Built-in drawings remain available. Build manga offers optional generation.` };
}

/** All inputs that can change panels, art status, or request references. */
export function mangaRenderKey(project, { rtl = false, art = true } = {}) {
  return JSON.stringify([rtl, art, project.title, project.subtitle, project.mangaCover, project.mangaCoverSource, project.personas, project.nets, project.readingOrder,
    project.scenes.map(({ sync, ...scene }) => scene),
    Object.entries(project.assets || {}).map(([id, asset]) => [id, asset.name, asset.type, imageHash(project, asset.data)])]);
}
