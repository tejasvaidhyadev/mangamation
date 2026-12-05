import { ArtworkJobError, artworkIsCurrent, artworkTarget, targetKey, isCoverTarget } from "./art-job.js";

/** Predict downstream identity references before the user confirms paid work.
 * Only existing targets in the selected scope may join this run. */
export function expandMangaBuildTargets(project, items, { targets, scope = "missing" } = {}) {
  const known = new Set(items.map(targetKey));
  if (targets?.some(target => !known.has(targetKey(target))))
    throw new ArtworkJobError("A selected panel changed. Open Build manga again to use its current version.");
  const selected = new Set((targets || items.filter(item => !artworkIsCurrent(project, items, item))).map(targetKey));
  const sceneIds = new Set((targets || []).map(item => item.sceneId));
  const allowed = item => scope === "panel" || scope === "cover" ? selected.has(targetKey(item)) :
    scope === "scene" ? !isCoverTarget(item) && sceneIds.has(item.sceneId) : true;
  const projected = { ...project, assets: { ...project.assets }, scenes: project.scenes.map(scene =>
    ({ ...scene, mangaArt: { ...scene.mangaArt } })) };
  const queue = [];
  for (const item of items) {
    if (!allowed(item) || (!selected.has(targetKey(item)) && artworkIsCurrent(projected, items, item))) continue;
    queue.push(artworkTarget(item));
    // Later referenceFor calls see a different image without copying real media.
    let assetId = `pending-build-${queue.length}`;
    while (projected.assets[assetId]) assetId += "-next";
    projected.assets[assetId] = { data: `pending-image:${targetKey(item)}` };
    if (isCoverTarget(item)) projected.mangaCover = assetId;
    else projected.scenes.find(scene => scene.id === item.sceneId).mangaArt[item.key] = assetId;
  }
  return queue;
}
