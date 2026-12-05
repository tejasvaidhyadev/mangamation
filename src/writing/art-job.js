import { addArtwork } from "../media.js";
import { artPlan, mangaBuildPlan } from "./manga-render.js";
import { aiRequestFor, serviceBody } from "./manga-ai-plan.js";
import { renderStagingGuide, rasterizeStagingGuide } from "./scene-references.js";

export class ArtworkJobError extends Error {}
export const isCoverTarget = item => item?.key === "cover" && !item.sceneId;
export const artworkTarget = item => ({ sceneId: item.sceneId || null, key: item.key });
export const targetKey = item => JSON.stringify([item.sceneId || null, item.key]);
export const findArtworkItem = (items, target) => items.find(item => targetKey(item) === targetKey(target));
const savedArt = (project, item) => isCoverTarget(item) ? project.mangaCover : project.scenes.find(scene => scene.id === item.sceneId)?.mangaArt?.[item.key];
export function useBuiltinCover(project) { project.mangaCover = null; delete project.mangaCoverSource; }

export function sourceHash(text) {
  let a = 2166136261, b = 3339675911;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b ^ text.charCodeAt(i), 2246822519);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}
const hashes = new WeakMap();
export function imageHash(project, data) {
  const asset = Object.values(project.assets || {}).find(value => value.data === data);
  const cached = asset && hashes.get(asset);
  if (cached?.data === data) return cached.hash;
  const hash = sourceHash(data || "");
  if (asset) hashes.set(asset, { data, hash });
  return hash;
}

/** Capture the exact effective prompt and reference order before an async request. */
export function captureArtworkJob(project, plan, item, options = {}) {
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const guide = scene ? renderStagingGuide(project, scene) : null;
  const request = aiRequestFor(project, plan, item, { sketch: guide });
  const source = "art-v2-" + sourceHash(JSON.stringify([
    request.prompt, request.size, request.references.map(reference => imageHash(project, reference.data)),
    (request.omittedReferences || []).map(reference => [reference.role, reference.label, reference.required, imageHash(project, reference.data)]),
    ...(item.sourceContext ? [item.sourceContext] : []),
  ]));
  return { ...artworkTarget(item), request, source, options: { ...options },
    previousArt: savedArt(project, item) };
}

export function artworkIsCurrent(project, plan, item) {
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const asset = project.assets?.[savedArt(project, item)];
  if (!asset?.data || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.data)) return false;
  const source = isCoverTarget(item) ? project.mangaCoverSource : scene?.mangaArtSources?.[item.key];
  return source === captureArtworkJob(project, plan, item).source + ":" + imageHash(project, asset.data);
}

/** The inspector and generation both use these exact rasterized references. */
export async function prepareArtworkRequest(job, { signal, rasterize = rasterizeStagingGuide, preview = false } = {}) {
  signal?.throwIfAborted();
  const subject = isCoverTarget(job) ? "cover" : "panel";
  if (job.request.promptOverflow && !preview) throw new ArtworkJobError(`This ${subject} exceeds the 8,000-character image prompt limit. ${subject === "cover" ? "Shorten the cover’s story or character descriptions." : "Lengthen the scene on the timeline or shorten its content."} Nothing was sent.`);
  const omitted = (job.request.omittedReferences || []).filter(reference => reference.required);
  if (omitted.length && !preview) throw new ArtworkJobError(`This ${subject} cannot fit ${omitted.map(reference => reference.label).join(", ")} within the limit of four visual references. Choose fewer assigned drawings or a simpler scene before generating.`);
  const references = [];
  for (const reference of job.request.references) {
    const data = reference.data.startsWith("<svg") ? await rasterize(reference.data) : reference.data;
    signal?.throwIfAborted();
    references.push({ ...reference, data });
  }
  const sent = { ...job.request, references };
  return { sent, body: serviceBody(sent, job.options) };
}

export function saveArtworkJob(api, owner, job, asset, { rtl = false } = {}) {
  const check = () => {
    if ((api.projectId ?? api.project) !== owner) throw new ArtworkJobError("The project changed. The image was not applied.");
    const items = isCoverTarget(job) ? mangaBuildPlan(api.project, { rtl }) : artPlan(api.project, { rtl });
    const item = findArtworkItem(items, job);
    const current = item && captureArtworkJob(api.project, items, item, job.options);
    if (!current || current.source !== job.source || current.previousArt !== job.previousArt)
      throw new ArtworkJobError(`This ${isCoverTarget(job) ? "cover" : "panel"} changed while its image was drawing. The outdated image was not applied; build the current ${isCoverTarget(job) ? "cover" : "panel"} again.`);
  };
  check();
  const saved = api.commit(() => {
    // commit may flush pending text before invoking its callback.
    check();
    const p = api.project, scene = p.scenes.find(value => value.id === job.sceneId);
    const id = addArtwork(p, asset), source = job.source + ":" + imageHash(p, asset.data);
    if (isCoverTarget(job)) { p.mangaCover = id; p.mangaCoverSource = source; }
    else { (scene.mangaArt ??= {})[job.key] = id; (scene.mangaArtSources ??= {})[job.key] = source; }
  }, null, isCoverTarget(job) ? "Generated book cover" : "AI panel artwork");
  if (!saved && api.project.assets?.[savedArt(api.project, job)]?.data !== asset.data)
    throw new ArtworkJobError("The image could not be saved. The build stopped; finished panels are kept.");
}
