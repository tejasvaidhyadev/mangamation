import { ArtworkJobError, artworkIsCurrent, artworkTarget, targetKey, isCoverTarget, captureArtworkJob, assertArtworkRequestReady } from "./art-job.js";
import { MAX_MANGA_ART_PER_SCENE } from "../model.js";

/** All visible panels must fit saved-art storage before generation starts. */
export function mangaBuildCapacityIssues(project, items, targets = items) {
  const selected = new Set(targets.filter(item => !isCoverTarget(item)).map(item => item.sceneId));
  const counts = new Map();
  for (const item of items) if (!isCoverTarget(item)) counts.set(item.sceneId, (counts.get(item.sceneId) || 0) + 1);
  return [...counts].filter(([id, count]) => selected.has(id) && count > MAX_MANGA_ART_PER_SCENE)
    .map(([id, count]) => `“${project.scenes.find(scene => scene.id === id)?.title || "Untitled scene"}” has ${count} panels. Split it into smaller scenes before generating; each scene can save up to ${MAX_MANGA_ART_PER_SCENE} illustrations.`);
}

/** Predict downstream identity references before the user confirms paid work.
 * Only existing targets in the selected scope may join this run. */
function projectedBuild(project, items, { targets, scope = "missing" } = {}, inspect = false) {
  const known = new Set(items.map(targetKey));
  if (targets?.some(target => !known.has(targetKey(target))))
    throw new ArtworkJobError("A selected panel changed. Open Build manga again to use its current version.");
  const selected = new Set((targets || items.filter(item => item.needsFit || !artworkIsCurrent(project, items, item))).map(targetKey));
  const sceneIds = new Set((targets || []).map(item => item.sceneId));
  const allowed = item => scope === "panel" || scope === "cover" ? selected.has(targetKey(item)) :
    scope === "scene" ? !isCoverTarget(item) && sceneIds.has(item.sceneId) : true;
  const projected = { ...project, assets: { ...project.assets }, scenes: project.scenes.map(scene =>
    ({ ...scene, mangaArt: { ...scene.mangaArt } })) };
  const queue = [];
  for (const item of items) {
    if (!allowed(item) || (!selected.has(targetKey(item)) && artworkIsCurrent(projected, items, item))) continue;
    queue.push(inspect ? { item, job: captureArtworkJob(projected, items, item) } : artworkTarget(item));
    // Fitting keeps the original drawing as the identity reference. It cannot
    // invalidate later faces or the cover like a genuinely new drawing does.
    if (scope === "missing" && item.needsFit && artworkIsCurrent(projected, items, item)) continue;
    // Later referenceFor calls see a different image without copying real media.
    let assetId = `pending-build-${queue.length}`;
    while (projected.assets[assetId]) assetId += "-next";
    projected.assets[assetId] = { data: `pending-image:${targetKey(item)}` };
    if (isCoverTarget(item)) projected.mangaCover = assetId;
    else projected.scenes.find(scene => scene.id === item.sceneId).mangaArt[item.key] = assetId;
  }
  return queue;
}

export function expandMangaBuildTargets(project, items, options) {
  return projectedBuild(project, items, options);
}

/** Include future identity references when checking request counts and limits. */
export function previewMangaBuildRequests(project, items, options) {
  return projectedBuild(project, items, options, true);
}

/** All requests must fit before the first paid call; runtime still rechecks each. */
export function preflightMangaBuild(project, items, options) {
  const targets = expandMangaBuildTargets(project, items, options);
  const capacity = mangaBuildCapacityIssues(project, items, targets);
  if (capacity.length) throw new ArtworkJobError(capacity.join(" ") + " No images were requested.");
  const entries = previewMangaBuildRequests(project, items, options);
  for (const { item, job } of entries) {
    try { assertArtworkRequestReady(job); }
    catch (error) { throw new ArtworkJobError(`${item.label}: ${error.message} No images were requested.`); }
  }
  return entries.map(({ item }) => artworkTarget(item));
}
