// Background extension geometry and local compositing. The model supplies
// outside scenery only; the complete original is painted back over its result.
const MAX_DATA = 4_000_000;
const SIZES = [[1024, 1024], [1536, 1024], [1024, 1536]];
const validNumber = n => typeof n === "number" && Number.isFinite(n) && n > 0;
const raster = value => typeof value === "string" && value.length <= MAX_DATA &&
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
const contain = (width, height, rect) => {
  const scale = Math.min(rect.w / width, rect.h / height), w = width * scale, h = height * scale;
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h };
};
const throwIfAborted = signal => { if (signal?.aborted) throw signal.reason || new DOMException("Image fitting cancelled.", "AbortError"); };

/** Rasterize the target proportions to the nearest pixel, then contain the
 * entire source without cropping. API-sized guides contain that target region
 * too, so only generated background outside it is discarded on the way back. */
export function imageFitGeometry(sourceWidth, sourceHeight, targetWidth, targetHeight, { maxDimension = 1536, tolerance = .005 } = {}) {
  if (![sourceWidth, sourceHeight, targetWidth, targetHeight].every(validNumber) ||
      !Number.isInteger(maxDimension) || maxDimension < 32 || maxDimension > 2048 ||
      !Number.isFinite(tolerance) || tolerance < 0 || tolerance > .1)
    throw new Error("This panel has no usable image size.");
  const scale = maxDimension / Math.max(targetWidth, targetHeight);
  const width = Math.max(1, Math.round(targetWidth * scale)), height = Math.max(1, Math.round(targetHeight * scale));
  const target = { x: 0, y: 0, w: width, h: height }, source = contain(sourceWidth, sourceHeight, target);
  const aspect = width / height;
  const [requestWidth, requestHeight] = SIZES.reduce((best, size) =>
    Math.abs(Math.log(size[0] / size[1] / aspect)) < Math.abs(Math.log(best[0] / best[1] / aspect)) ? size : best);
  const requestTarget = contain(width, height, { x: 0, y: 0, w: requestWidth, h: requestHeight });
  const requestSource = contain(sourceWidth, sourceHeight, requestTarget);
  const uncovered = Math.max(0, 1 - source.w * source.h / (width * height));
  return { width, height, sourceWidth, sourceHeight, source, uncovered, needsExtension: uncovered > tolerance,
    requestSize: `${requestWidth}x${requestHeight}`,
    request: { width: requestWidth, height: requestHeight, target: requestTarget, source: requestSource } };
}

function checkGeometry(value) {
  if (!value || typeof value !== "object") throw new Error("This panel has no usable image size.");
  const canonical = imageFitGeometry(value.sourceWidth, value.sourceHeight, value.width, value.height,
    { maxDimension: Math.max(value.width, value.height), tolerance: 0 });
  // Only geometry produced by the planner may control canvas allocations or
  // source placement. Do not trust arbitrary imported rectangles.
  for (const key of ["width", "height", "requestSize"])
    if (value[key] !== canonical[key]) throw new Error("The image-fit geometry is invalid.");
  const sameRect = (a, b) => a && ["x", "y", "w", "h"].every(key => Number.isFinite(a[key]) && Math.abs(a[key] - b[key]) < .000001);
  if (!sameRect(value.source, canonical.source) || !sameRect(value.request?.source, canonical.request.source) ||
      !sameRect(value.request?.target, canonical.request.target) || value.request?.width !== canonical.request.width ||
      value.request?.height !== canonical.request.height) throw new Error("The image-fit geometry is invalid.");
  return canonical;
}

async function loadImage(data, signal) {
  throwIfAborted(signal);
  if (!raster(data)) throw new Error("Choose a PNG, JPEG, or WebP image under 3 MB.");
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      const clear = () => { image.onload = null; image.onerror = null; signal?.removeEventListener("abort", abort); };
      const abort = () => { clear(); image.src = ""; reject(signal.reason || new DOMException("Image fitting cancelled.", "AbortError")); };
      image.onload = () => { clear(); resolve(); };
      image.onerror = () => { clear(); reject(new Error("This image could not be read.")); };
      signal?.addEventListener("abort", abort, { once: true });
      image.src = data;
    });
    throwIfAborted(signal);
    if (!validNumber(image.naturalWidth) || !validNumber(image.naturalHeight)) throw new Error("This image could not be read.");
    return image;
  } catch (error) { image.src = ""; throw error; }
}

export async function readImageDimensions(data, { signal } = {}) {
  const image = await loadImage(data, signal);
  try { return { width: image.naturalWidth, height: image.naturalHeight }; }
  finally { image.src = ""; }
}

function canvasFor(width, height) {
  const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable.");
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
  return { canvas, context };
}
function verifySource(image, geometry) {
  const actual = image.naturalWidth / image.naturalHeight, expected = geometry.sourceWidth / geometry.sourceHeight;
  if (Math.abs(Math.log(actual / expected)) > .00001)
    throw new Error("The original image changed size. Fit this panel again.");
}

/** Transparent margins tell the image model which scenery needs extending.
 * The separate source reference remains available at its original quality. */
export async function buildFitGuide(originalData, geometry, { signal } = {}) {
  const fit = checkGeometry(geometry), image = await loadImage(originalData, signal);
  try {
    verifySource(image, fit);
    for (const scale of [1, .75, .5]) {
      throwIfAborted(signal);
      const { canvas, context } = canvasFor(fit.request.width * scale, fit.request.height * scale);
      const box = fit.request.source;
      context.drawImage(image, box.x * scale, box.y * scale, box.w * scale, box.h * scale);
      const data = canvas.toDataURL("image/png");
      throwIfAborted(signal);
      if (raster(data) && data.startsWith("data:image/png;")) return data;
    }
    throw new Error("This image is too detailed to prepare its background. Try a smaller source image.");
  } finally { image.src = ""; }
}

/** Discard only generated pixels outside the requested target. Clear the
 * source rectangle before restoring the entire source, including its alpha.
 * No generated face or redraw can replace pixels inside the original picture. */
export async function mergeExtendedArtwork(originalData, generatedData, geometry, { signal } = {}) {
  const fit = checkGeometry(geometry), original = await loadImage(originalData, signal);
  let generated;
  try {
    verifySource(original, fit);
    generated = await loadImage(generatedData, signal);
    if (Math.abs(Math.log((generated.naturalWidth / generated.naturalHeight) / (fit.request.width / fit.request.height))) > .005)
      throw new Error("The extended image has an unexpected size. Nothing was replaced.");
    throwIfAborted(signal);
    const { canvas, context } = canvasFor(fit.width, fit.height), crop = fit.request.target;
    const sx = generated.naturalWidth / fit.request.width, sy = generated.naturalHeight / fit.request.height;
    context.drawImage(generated, crop.x * sx, crop.y * sy, crop.w * sx, crop.h * sy, 0, 0, fit.width, fit.height);
    const source = fit.source;
    context.clearRect(source.x, source.y, source.w, source.h);
    context.drawImage(original, source.x, source.y, source.w, source.h);
    for (const quality of [.95, .9, .85, .8, .72]) {
      throwIfAborted(signal);
      const data = canvas.toDataURL("image/webp", quality);
      throwIfAborted(signal);
      if (raster(data)) return data;
    }
    throw new Error("The extended picture is too detailed to save. Nothing was replaced.");
  } finally { original.src = ""; if (generated) generated.src = ""; }
}
