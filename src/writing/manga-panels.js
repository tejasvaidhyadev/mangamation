const MAX_DELETED_PANELS = 2000;
import { chapterBeats, beatKey } from "./manga-render.js";

/** Remove one rendered panel without removing its source sentence or dialogue. */
export function deleteMangaPanel(project, { sceneId, key }) {
  const scene = project.scenes.find(s => s.id === sceneId);
  if (!scene || !chapterBeats(project).some(b => b.sceneId === sceneId && b.key === key))
    throw new Error("This panel changed. Open its menu again.");
  const deleted = scene.deletedPanelKeys || [];
  if (deleted.length >= MAX_DELETED_PANELS)
    throw new Error("Restore deleted panels before removing more from this scene.");
  scene.deletedPanelKeys = [...deleted, key];
}

/** The same normal project transaction makes restore, like delete, undoable. */
export function restoreMangaPanels(project) {
  for (const scene of project.scenes) delete scene.deletedPanelKeys;
}

/** Split legacy shared artwork before changing one of several equal panels. */
export function useBuiltinMangaPanel(project, { sceneId, key }) {
  const scene = project.scenes.find(s => s.id === sceneId);
  const beats = chapterBeats(project).filter(b => b.sceneId === sceneId);
  if (!scene || !beats.some(b => b.key === key)) throw new Error("This panel changed. Open its menu again.");
  scene.mangaArt ??= {};
  for (const beat of beats) if (!Object.hasOwn(scene.mangaArt, beat.key)) {
    const shared = scene.mangaArt[beatKey(beat)];
    if (shared) scene.mangaArt[beat.key] = shared;
  }
  scene.mangaArt[key] = null;
}
