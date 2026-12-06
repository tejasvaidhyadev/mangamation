import { MAX_MANGA_ART_PER_SCENE } from "../model.js";

/** Display-only correction: never edits prose, staging, Sync or artwork. */
export function setMangaBubbleSide(project, { scene: sceneId, panel, speaker }, side) {
  const scene = project.scenes.find(value => value.id === sceneId);
  if (!scene || !/^[a-z0-9]{1,16}$/.test(panel || "") || !project.personas.some(person => person.id === speaker) ||
      !["auto", "left", "center", "right"].includes(side)) return false;
  const sides = scene.mangaBubbleSides;
  const hasPanel = sides && Object.hasOwn(sides, panel);
  if (side === "auto") {
    if (hasPanel) {
      delete sides[panel][speaker];
      if (!Object.keys(sides[panel]).length) delete sides[panel];
      if (!Object.keys(sides).length) delete scene.mangaBubbleSides;
    }
    return true;
  }
  if (!hasPanel && Object.keys(sides || {}).length >= MAX_MANGA_ART_PER_SCENE) return false;
  scene.mangaBubbleSides ??= {};
  if (!hasPanel) scene.mangaBubbleSides[panel] = {};
  scene.mangaBubbleSides[panel][speaker] = side;
  return true;
}
