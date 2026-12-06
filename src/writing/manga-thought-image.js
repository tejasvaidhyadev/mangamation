import { MAX_MANGA_ART_PER_SCENE } from "../model.js";
import { addArtwork, readArtwork } from "../media.js";
import { chapterBeats } from "./manga-render.js";
import { mangaLetteringEntries } from "./manga-lettering-display.js";

const raster = asset => typeof asset?.data === "string" &&
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.data);

/** Reject a stale editor/upload or an ordinary spoken line. */
export function isMangaThoughtTarget(project, { scene: sceneId, panel, speaker } = {}) {
  if (!/^[a-z0-9]{1,16}$/.test(panel || "") || !project.personas.some(person => person.id === speaker)) return false;
  const beat = chapterBeats(project).find(item => item.sceneId === sceneId && item.key === panel);
  return !!beat && mangaLetteringEntries(beat, { personas: project.personas })
    .some(entry => entry.kind === "thought" && (entry.thinkerId || entry.line?.speakerId) === speaker);
}

/** Change only the thought's picture; the original writing remains editable. */
export function setMangaThoughtImage(project, target, assetId) {
  if (!isMangaThoughtTarget(project, target) ||
      assetId !== null && (typeof assetId !== "string" || !Object.hasOwn(project.assets || {}, assetId) || !raster(project.assets[assetId]))) return false;
  const scene = project.scenes.find(value => value.id === target.scene);
  const { panel, speaker } = target, images = scene.mangaThoughtImages;
  const hasPanel = images && Object.hasOwn(images, panel);
  if (assetId === null) {
    if (hasPanel) {
      delete images[panel][speaker];
      if (!Object.keys(images[panel]).length) delete images[panel];
      if (!Object.keys(images).length) delete scene.mangaThoughtImages;
    }
    return true;
  }
  if (!hasPanel && Object.keys(images || {}).length >= MAX_MANGA_ART_PER_SCENE) return false;
  scene.mangaThoughtImages ??= {};
  if (!hasPanel) scene.mangaThoughtImages[panel] = {};
  scene.mangaThoughtImages[panel][speaker] = assetId;
  return true;
}

/** Upload and assignment share one Undo step; late reads cannot replace a newer
 * choice or write into another project. The app supplies rollback on failure. */
export async function uploadMangaThoughtImage(api, target, file, { signal, read = readArtwork } = {}) {
  const owner = api.projectId ?? api.project;
  const assigned = () => api.project.scenes.find(scene => scene.id === target.scene)?.mangaThoughtImages?.[target.panel]?.[target.speaker] ?? null;
  const previous = assigned();
  const check = () => {
    signal?.throwIfAborted();
    if ((api.projectId ?? api.project) !== owner || !isMangaThoughtTarget(api.project, target) || assigned() !== previous)
      throw new Error("This thought changed while its image was loading. Open the current thought and try again.");
  };
  check();
  const asset = await read(file);
  check();
  if (!raster(asset) || asset.data.length > 4_000_000 || typeof asset.name !== "string" || asset.name.length > 200)
    throw new Error("Choose a PNG, JPEG, or WebP image under 4 MB after resizing.");
  let commitError, added;
  const saved = api.commit(() => {
    try {
      check();
      added = addArtwork(api.project, asset);
      if (!setMangaThoughtImage(api.project, target, added))
        throw new Error("This thought’s image could not be assigned. Open the current thought and try again.");
    } catch (error) { commitError = error; throw error; }
  }, null, "Add thought image");
  if (commitError) throw commitError;
  if (!saved && (!added || assigned() !== added)) throw new Error("This thought’s image could not be saved.");
  return true;
}
