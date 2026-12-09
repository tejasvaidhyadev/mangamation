import { MAX_MANGA_ART_PER_SCENE, MAX_MANGA_PAGE_FIT_PANELS } from "../model.js";
import { chapterBeats, captureMangaBubbleAnchors, captureMangaPageAspects } from "./manga-render.js";
import { mangaLetteringEntries } from "./manga-lettering-display.js";
import { normalizeBubblePosition } from "./manga-bubble-anchor.js";

const panelKey = value => typeof value === "string" && /^[a-z0-9]{1,16}$/.test(value) &&
  !["constructor", "prototype"].includes(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const validAspect = value => typeof value === "number" && Number.isFinite(value) && value >= .01 && value <= 100;

/** Snapshot moved text bubbles for the reader's next page fit. Invoke inside
 * one app commit so layout and legacy image anchors share one Undo entry.
 * Later drags change positions but never this explicit packing snapshot. */
export function fitMangaPages(project) {
  if (!project || !Array.isArray(project.scenes)) return false;
  const currentAspects = captureMangaPageAspects(project), aspects = {};
  const previousAspects = project.mangaPageFit?.version === 1 ? project.mangaPageFit.aspects : null;
  let aspectCount = 0;
  for (const scene of project.scenes) {
    const entries = Object.entries(currentAspects?.[scene.id] || {});
    if (entries.length > MAX_MANGA_ART_PER_SCENE || (aspectCount += entries.length) > MAX_MANGA_PAGE_FIT_PANELS) return false;
    const values = {};
    for (const [key, ratio] of entries) {
      if (!panelKey(key) || !validAspect(ratio)) return false;
      const previous = previousAspects?.[scene.id]?.[key];
      values[key] = validAspect(previous) ? previous : ratio;
    }
    if (entries.length) aspects[scene.id] = values;
  }
  const snapshots = new Map(project.scenes.map(scene => [scene.id, {}]));
  for (const beat of chapterBeats(project)) {
    if (!panelKey(beat.key)) continue;
    const entries = mangaLetteringEntries(beat, { personas: project.personas });
    const moved = entries.flatMap((entry, index) => {
      if (index > 255) return [];
      const thought = entry.kind === "thought";
      if (entry.kind !== "dialogue" && !thought) return [];
      const thinker = entry.thinkerId || entry.line?.speakerId;
      if (thought && beat.thoughtImages?.[thinker]?.data) return [];
      const key = `${thought ? "t" : "s"}${index}`;
      const position = (thought ? beat.thoughtPositions : beat.speechPositions)?.[key];
      return normalizeBubblePosition(position) ? [key] : [];
    });
    if (!moved.length) continue;
    const snapshot = snapshots.get(beat.sceneId);
    if (!snapshot || moved.length > 60 || !Object.hasOwn(snapshot, beat.key) &&
        Object.keys(snapshot).length >= MAX_MANGA_ART_PER_SCENE) return false;
    snapshot[beat.key] = moved;
  }
  // Capture against the current book before replacing its fit snapshot. Keep
  // every explicit image anchor, so fitting cannot move a bubble to a new face.
  const anchors = captureMangaBubbleAnchors(project);
  const changes = [];
  const pageFit = { version: 1, aspects };
  if (!same(project.mangaPageFit, pageFit)) changes.push({ scene: project, field: "mangaPageFit", value: pageFit });
  for (const scene of project.scenes) {
    const captured = anchors?.[scene.id];
    for (const [field, key] of [["mangaSpeechPositions", "speechPositions"], ["mangaThoughtPositions", "thoughtPositions"]]) {
      if (!captured?.[key]) continue;
      const value = { ...scene[field] };
      for (const [panel, entries] of Object.entries(captured[key]))
        value[panel] = { ...value[panel], ...entries };
      if (!same(scene[field], value)) changes.push({ scene, field, value });
    }
    const snapshot = snapshots.get(scene.id);
    const value = Object.keys(snapshot).length ? snapshot : undefined;
    if (!same(scene.mangaFitOverlays, value)) changes.push({ scene, field: "mangaFitOverlays", value });
  }
  for (const { scene, field, value } of changes) {
    if (value === undefined) delete scene[field];
    else scene[field] = value;
  }
  return changes.length > 0;
}
