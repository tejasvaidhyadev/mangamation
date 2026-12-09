import { MAX_MANGA_ART_PER_SCENE } from "../model.js";
import { chapterBeats } from "./manga-render.js";
import { mangaLetteringEntries } from "./manga-lettering-display.js";
import { normalizeBubblePosition } from "./manga-bubble-anchor.js";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = value => typeof value === "number" && Number.isFinite(value);
const positionValue = value => normalizeBubblePosition(value, { rejectInvalidAnchor: true }) !== null;
const panelKey = value => typeof value === "string" && /^[a-z0-9]{1,16}$/.test(value) &&
  !["constructor", "prototype"].includes(value);

/** Index in the panel's complete, ordered lettering entries—not its thinker. */
export function thoughtPositionKey(index) {
  if (typeof index === "string") {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(index)) return null;
    index = Number(index);
  }
  return Number.isInteger(index) && index >= 0 && index <= 255 ? `t${index}` : null;
}

/** Normalized travel makes the same placement fit a strip, page or full screen.
 * Missing/invalid placement retains the automatic coordinates, bounded inward. */
export function clampThoughtPlacement(bounds, bubble, position) {
  const value = (n, fallback = 0) => finite(n) ? n : fallback;
  const x0 = value(bounds?.x), y0 = value(bounds?.y);
  const width = Math.max(0, value(bounds?.w)), height = Math.max(0, value(bounds?.h));
  const w = Math.min(width, Math.max(0, value(bubble?.w)));
  const h = Math.min(height, Math.max(0, value(bubble?.h)));
  const bound = (n, start, span) => Math.max(start, Math.min(start + span, n));
  return {
    x: positionValue(position) ? x0 + position.x * (width - w) : bound(value(bubble?.x, x0), x0, width - w),
    y: positionValue(position) ? y0 + position.y * (height - h) : bound(value(bubble?.y, y0), y0, height - h),
    w, h,
  };
}

/** Save only a current thought's display position. Call inside the app's commit
 * so an entire drag has one Undo entry; this never edits writing or artwork. */
export function setMangaThoughtPosition(project, target = {}, position) {
  if (!record(target)) return false;
  const key = thoughtPositionKey(target.thoughtIndex);
  if (!key || !panelKey(target.panel) || position !== null && !positionValue(position)) return false;
  const scene = project.scenes.find(value => value.id === target.scene);
  if (!scene) return false;
  const beat = chapterBeats(project).find(value => value.sceneId === target.scene && value.key === target.panel);
  const entry = beat && mangaLetteringEntries(beat, { personas: project.personas })[Number(target.thoughtIndex)];
  if (!entry || entry.kind !== "thought" ||
      target.speaker && target.speaker !== (entry.thinkerId || entry.line?.speakerId)) return false;
  const positions = scene.mangaThoughtPositions;
  const hasPanel = positions && Object.hasOwn(positions, target.panel);
  if (positions !== undefined && !record(positions) || hasPanel && !record(positions[target.panel])) return false;
  if (position === null) {
    // Fit pages can retire a moved bubble's original text lane. Reset restores
    // its automatic lane too, so the returned text never covers the artwork.
    const fitted = scene.mangaFitOverlays;
    if (record(fitted) && Object.hasOwn(fitted, target.panel) && Array.isArray(fitted[target.panel])) {
      const remaining = fitted[target.panel].filter(value => value !== key);
      if (remaining.length) fitted[target.panel] = remaining;
      else delete fitted[target.panel];
      if (!Object.keys(fitted).length) delete scene.mangaFitOverlays;
    }
    if (hasPanel) {
      delete positions[target.panel][key];
      if (!Object.keys(positions[target.panel]).length) delete positions[target.panel];
      if (!Object.keys(positions).length) delete scene.mangaThoughtPositions;
    }
    return true;
  }
  if (!hasPanel && Object.keys(positions || {}).length >= MAX_MANGA_ART_PER_SCENE) return false;
  if (hasPanel && !Object.hasOwn(positions[target.panel], key) && Object.keys(positions[target.panel]).length >= 60) return false;
  scene.mangaThoughtPositions ??= {};
  if (!hasPanel) scene.mangaThoughtPositions[target.panel] = {};
  scene.mangaThoughtPositions[target.panel][key] = normalizeBubblePosition(position);
  return true;
}
