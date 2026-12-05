import { uid } from "./model.js";

/** Decode and re-encode images using the browser so projects contain only raster pixels. */
export async function readArtwork(file) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Choose a PNG, JPEG, or WebP image.");
  if (file.size > 15_000_000) throw new Error("Choose an image under 15 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height)
      throw new Error("This image could not be read.");
    const ratio = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", 0.88);
    if (data.length > 4_000_000)
      throw new Error("This image is too detailed. Try a smaller image.");
    return { name: file.name.slice(0, 200), data };
  } finally {
    bitmap.close();
  }
}
export function addArtwork(project, asset) {
  project.assets ??= {};
  const existing = Object.entries(project.assets).find(
    ([, v]) => v.data === asset.data,
  );
  if (existing) return existing[0];
  if (Object.keys(project.assets).length >= 120)
    throw new Error(
      "This project supports 120 artwork files. Remove unused artwork first.",
    );
  if (
    Object.values(project.assets).reduce((n, a) => n + a.data.length, 0) +
      asset.data.length >
    30_000_000
  )
    throw new Error(
      "Artwork exceeds the 30 MB project limit. Remove unused artwork or start another chapter.",
    );
  const id = uid("asset");
  project.assets[id] = asset;
  return id;
}
export function removeUnusedArtwork(project) {
  const used = new Set(
    project.scenes.flatMap((s) => [
      ...s.panels.map((p) => p.artwork),
      // reference images pinned on the Writing view's stager board
      ...(s.board?.images || []).map((i) => i.asset),
      s.settingImage,
      // AI artwork drawn for panels in the Writing view's manga
      ...Object.values(s.mangaArt || {}),
    ]),
  );
  used.add(project.mangaCover);
  for (const id of Object.keys(project.assets || {}))
    if (!used.has(id)) delete project.assets[id];
}
