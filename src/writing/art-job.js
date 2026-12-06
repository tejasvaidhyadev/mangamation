import { addArtwork, ArtworkCapacityError } from "../media.js";
import { MAX_MANGA_ART_PER_SCENE } from "../model.js";
import { artPlan, mangaBuildPlan, chapterBeats, beatKey } from "./manga-render.js";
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

const PANEL_IMAGE_SIZES = ["1024x1024", "1536x1024", "1024x1536"];
const artworkSource = (project, item, request) => "art-v2-" + sourceHash(JSON.stringify([
  request.prompt, request.size, request.references.map(reference => imageHash(project, reference.data)),
  (request.omittedReferences || []).map(reference => [reference.role, reference.label, reference.required, imageHash(project, reference.data)]),
  ...(item.sourceContext ? [item.sourceContext] : []),
]));

/** Capture the exact effective prompt and reference order before an async request. */
export function captureArtworkJob(project, plan, item, options = {}) {
  const scene = project.scenes.find(value => value.id === item.sceneId);
  // A scene can contain people who are off camera in this particular panel.
  // Keep the author's scene sketch, but do not send ghost cast markers.
  const guide = scene ? renderStagingGuide(project, { ...scene, cast: [...(item.cast || [])] }) : null;
  const request = aiRequestFor(project, plan, item, { sketch: guide });
  const source = artworkSource(project, item, request);
  return { ...artworkTarget(item), request, source, options: { ...options },
    previousArt: savedArt(project, item) };
}

export function artworkIsCurrent(project, plan, item) {
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const asset = project.assets?.[savedArt(project, item)];
  if (!asset?.data || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.data)) return false;
  const source = isCoverTarget(item) ? project.mangaCoverSource : scene?.mangaArtSources?.[item.key];
  const job = captureArtworkJob(project, plan, item), pixels = ":" + imageHash(project, asset.data);
  if (source === job.source + pixels) return true;
  // Page reflow can change the preferred raster orientation without changing
  // the illustration. The reader fits saved art without cropping, so reuse it
  // when every authored input and the saved pixels still match. In-flight jobs
  // keep the exact-size source above and are checked strictly by saveArtworkJob.
  return !isCoverTarget(item) && PANEL_IMAGE_SIZES.some(size => size !== job.request.size &&
    source === artworkSource(project, item, { ...job.request, size }) + pixels);
}

/** Synchronous checks also run against the projected whole build before spending. */
export function assertArtworkRequestReady(job) {
  const subject = isCoverTarget(job) ? "cover" : "panel";
  if (job.request.promptOverflow) throw new ArtworkJobError(`This ${subject} exceeds the 8,000-character image prompt limit. ${subject === "cover" ? "Shorten the cover’s story or character descriptions." : "Lengthen the scene on the timeline or shorten its content."} Nothing was sent.`);
  const omitted = (job.request.omittedReferences || []).filter(reference => reference.required);
  if (omitted.length) throw new ArtworkJobError(`This ${subject} cannot fit ${omitted.map(reference => reference.label).join(", ")} within the limit of four visual references. Choose fewer assigned drawings or a simpler scene before generating.`);
}

/** The inspector and generation both use these exact rasterized references. */
export async function prepareArtworkRequest(job, { signal, rasterize = rasterizeStagingGuide, preview = false } = {}) {
  signal?.throwIfAborted();
  if (!preview) assertArtworkRequestReady(job);
  const references = [];
  for (const reference of job.request.references) {
    const data = reference.data.startsWith("<svg") ? await rasterize(reference.data) : reference.data;
    signal?.throwIfAborted();
    references.push({ ...reference, data });
  }
  const sent = { ...job.request, references };
  return { sent, body: serviceBody(sent, job.options) };
}

function protectedArtworkKeys(project) {
  const live = new Map(project.scenes.map(scene => [scene.id, new Set(scene.deletedPanelKeys || [])]));
  for (const beat of chapterBeats(project, { includeDeleted: true })) {
    const keys = live.get(beat.sceneId);
    keys.add(beat.key);
    // Older projects can share a base-key image between equal panels.
    if (!beat.pacingParentKey) keys.add(beatKey(beat));
  }
  return live;
}

/** Keep current/hidden panels and recent obsolete versions within import limits. */
function retainArtworkVersions(project, scene, currentKey) {
  const images = scene.mangaArt || {}, sources = scene.mangaArtSources || {};
  const current = protectedArtworkKeys(project).get(scene.id);
  current.add(currentKey);
  const keys = Object.keys(images);
  const retained = new Set(keys.filter(key => current.has(key)));
  if (retained.size > MAX_MANGA_ART_PER_SCENE)
    throw new ArtworkCapacityError(`This scene has more than ${MAX_MANGA_ART_PER_SCENE} current or hidden panel illustrations. Split it into smaller scenes before generating.`);
  for (const key of keys.toReversed()) {
    if (retained.size >= MAX_MANGA_ART_PER_SCENE) break;
    retained.add(key);
  }
  for (const key of keys) if (!retained.has(key)) delete images[key];
  for (const key of Object.keys(sources)) if (!retained.has(key) || !images[key]) delete sources[key];
}

/** Try storage recovery only after the normal add reaches a capacity limit.
 * Work on a candidate so neither a failed retry nor partial cleanup can erase
 * saved art. A single successful commit keeps the complete previous state for Undo. */
function addGeneratedArtwork(project, job, asset) {
  try { return addArtwork(project, asset); }
  catch (error) { if (!(error instanceof ArtworkCapacityError)) throw error; }

  const candidate = { ...project, assets: { ...project.assets }, scenes: project.scenes.map(scene => ({
    ...scene, ...(scene.mangaArt ? { mangaArt: { ...scene.mangaArt } } : {}),
    ...(scene.mangaArtSources ? { mangaArtSources: { ...scene.mangaArtSources } } : {}),
  })) };
  // The replaced image need not coexist with its replacement unless another
  // panel, portrait, thought, setting or board card still references its bytes.
  if (isCoverTarget(job)) candidate.mangaCover = null;
  else delete candidate.scenes.find(scene => scene.id === job.sceneId).mangaArt?.[job.key];
  let id;
  try { id = addArtwork(candidate, asset); }
  catch (error) {
    if (!(error instanceof ArtworkCapacityError)) throw error;
    const live = protectedArtworkKeys(project);
    for (const scene of candidate.scenes) {
      for (const key of Object.keys(scene.mangaArt || {})) if (!live.get(scene.id).has(key)) {
        delete scene.mangaArt[key];
        if (scene.mangaArtSources) delete scene.mangaArtSources[key];
      }
    }
    id = addArtwork(candidate, asset);
  }
  // Keep the live asset-map identity; the caller installs the new target and
  // its provenance immediately afterwards in this same transaction.
  for (const key of Object.keys(project.assets)) if (!Object.hasOwn(candidate.assets, key)) delete project.assets[key];
  Object.assign(project.assets, candidate.assets);
  for (const scene of project.scenes) {
    const next = candidate.scenes.find(value => value.id === scene.id);
    if (next.mangaArt) scene.mangaArt = next.mangaArt;
    if (next.mangaArtSources) scene.mangaArtSources = next.mangaArtSources;
  }
  return id;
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
  let commitError;
  const saved = api.commit(() => {
    try {
      // commit may flush pending text before invoking its callback.
      check();
      const p = api.project, scene = p.scenes.find(value => value.id === job.sceneId);
      const id = addGeneratedArtwork(p, job, asset), source = job.source + ":" + imageHash(p, asset.data);
      if (isCoverTarget(job)) { p.mangaCover = id; p.mangaCoverSource = source; }
      else {
        // Refresh insertion order so retention evicts genuinely older versions.
        if (scene.mangaArt) delete scene.mangaArt[job.key];
        (scene.mangaArt ??= {})[job.key] = id;
        (scene.mangaArtSources ??= {})[job.key] = source;
        // Manual sides describe this particular picture, not all future
        // compositions of the same moment. Undo restores art and sides together.
        if (id !== job.previousArt && scene.mangaBubbleSides?.[job.key]) {
          delete scene.mangaBubbleSides[job.key];
          if (!Object.keys(scene.mangaBubbleSides).length) delete scene.mangaBubbleSides;
        }
        retainArtworkVersions(p, scene, job.key);
      }
    } catch (error) {
      // The app rolls back failed commits and returns false. Preserve its
      // precise storage or stale-result reason for the persistent build error.
      commitError = error;
      throw error;
    }
  }, null, isCoverTarget(job) ? "Generated book cover" : "AI panel artwork");
  if (commitError) throw commitError;
  if (!saved && api.project.assets?.[savedArt(api.project, job)]?.data !== asset.data)
    throw new ArtworkJobError("The image could not be saved. The build stopped; finished panels are kept.");
}
