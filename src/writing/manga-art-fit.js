import { imageAspect } from "./image-aspect.js";
import { mangaBuildPlan } from "./manga-render.js";
import { addGeneratedArtwork, captureArtworkJob, findArtworkItem, imageHash, artworkIsCurrent, ArtworkJobError } from "./art-job.js";
import { imageFitGeometry, buildFitGuide, mergeExtendedArtwork } from "./manga-image-fit.js";

const savedAsset = (project, item) => project.scenes.find(scene => scene.id === item.sceneId)?.mangaArt?.[item.key];
export function artworkNeedsFitting(project, item) {
  if (!item.frame || !item.sceneId || !item.hasArt) return false;
  const aspect = imageAspect(project.assets?.[savedAsset(project, item)]?.data);
  return !aspect || Math.abs(Math.log(aspect / item.frame.aspect)) > .004;
}

/** Background-only adaptation: the model never supplies the retained drawing. */
export function captureArtworkFitJob(project, plan, item, options = {}) {
  if (!artworkIsCurrent(project, plan, item))
    throw new ArtworkJobError("Rebuild this changed panel before fitting its background. Its saved artwork no longer matches the story.");
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const currentAsset = savedAsset(project, item), old = scene?.mangaArtFits?.[item.key];
  const sourceAsset = old?.sourceAsset && project.assets?.[old.sourceAsset] ? old.sourceAsset : currentAsset;
  const data = project.assets?.[sourceAsset]?.data, aspect = imageAspect(data);
  if (!data || !aspect || !item.frame?.aspect) throw new ArtworkJobError("This picture cannot be fitted until its image dimensions are readable.");
  const sourceJob = captureArtworkJob(project, plan, item, options);
  return { sceneId: item.sceneId, key: item.key, previousArt: currentAsset, sourceAsset,
    sourceData: data, sourceStamp: old?.sourceStamp || scene.mangaArtSources?.[item.key] || "",
    source: sourceJob.source, targetAspect: item.frame.aspect, options,
    geometry: imageFitGeometry(aspect * 1024, 1024, item.frame.art.w, item.frame.art.h),
    prompt: "Extend only the background of this existing black-and-white manga picture into the empty areas of the supplied canvas. Preserve the exact drawing, characters, faces, clothing, poses, objects, action and style already present. Continue the existing location, perspective, lines, shadows and screentones naturally across the added space. Do not add people, speech bubbles, words, labels, borders, extra panels or a new event. Do not shrink, crop, repeat, mirror or replace the original picture. The first image is the complete original drawing. The second image positions that drawing on the target canvas; fill its transparent empty region with a seamless continuation of the same scene. Return one continuous edge-to-edge illustration." };
}

export async function prepareArtworkFitRequest(job, { signal } = {}) {
  const guide = await buildFitGuide(job.sourceData, job.geometry, { signal });
  const references = [{ role: "original", label: "Original picture — preserved", data: job.sourceData },
    { role: "layout", label: "Exact page frame — extend background", data: guide }];
  return { sent: { prompt: job.prompt, size: job.geometry.requestSize, references },
    body: { ...job.options, prompt: job.prompt, size: job.geometry.requestSize, references: references.map(reference => reference.data) } };
}

export async function finishArtworkFit(job, generatedData, { signal } = {}) {
  const data = await mergeExtendedArtwork(job.sourceData, generatedData, job.geometry, { signal });
  return { name: `Fitted manga panel ${job.key}.webp`, data };
}

export function saveArtworkFit(api, owner, job, asset) {
  const check = () => {
    if ((api.projectId ?? api.project) !== owner) throw new ArtworkJobError("The project changed. The fitted image was not applied.");
    const plan = mangaBuildPlan(api.project, { rtl: false }), item = findArtworkItem(plan, job);
    if (!item || savedAsset(api.project, item) !== job.previousArt || !item.frame ||
        Math.abs(item.frame.aspect - job.targetAspect) > .00001 ||
        captureArtworkJob(api.project, plan, item, job.options).source !== job.source ||
        api.project.assets?.[job.sourceAsset]?.data !== job.sourceData)
      throw new ArtworkJobError("This panel changed while its background was extending. The old picture was kept.");
  };
  check();
  let failure;
  const saved = api.commit(() => {
    try {
      check();
      const p = api.project, scene = p.scenes.find(value => value.id === job.sceneId);
      const oldData = p.assets?.[job.previousArt]?.data || job.sourceData;
      // Protect the untouched source before storage cleanup, and keep it for
      // future refits rather than extending a succession of extended pictures.
      (scene.mangaArtFits ??= {})[job.key] = { sourceAsset: job.sourceAsset, sourceStamp: job.sourceStamp, targetAspect: job.targetAspect };
      const id = addGeneratedArtwork(p, job, asset, { fit: true });
      scene.mangaArt[job.key] = id;
      (scene.mangaArtSources ??= {})[job.key] = job.source + ":" + imageHash(p, asset.data);
      // Image-relative bubble centers follow the original drawing's new inset.
      // Convert through the old and new contain boxes; never change wording.
      const oldAspect = imageAspect(oldData) || imageAspect(job.sourceData);
      const oldBox = imageFitGeometry(imageAspect(job.sourceData) * 1024, 1024, oldAspect * 1024, 1024).source;
      const oldGeometry = imageFitGeometry(imageAspect(job.sourceData) * 1024, 1024, oldAspect * 1024, 1024);
      const next = job.geometry;
      for (const field of ["mangaSpeechPositions", "mangaThoughtPositions"]) {
        const entries = scene[field]?.[job.key];
        for (const position of Object.values(entries || {})) if (position.anchor) {
          const x = (position.anchor.x * oldGeometry.width - oldBox.x) / oldBox.w;
          const y = (position.anchor.y * oldGeometry.height - oldBox.y) / oldBox.h;
          position.anchor = { x: (next.source.x + x * next.source.w) / next.width,
            y: (next.source.y + y * next.source.h) / next.height };
        }
      }
    } catch (error) { failure = error; throw error; }
  }, null, "Fit picture to manga page");
  if (failure) throw failure;
  if (saved === false) throw new ArtworkJobError("The fitted picture could not be saved. Previous artwork was kept.");
}
