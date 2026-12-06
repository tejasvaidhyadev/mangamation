import { sceneAt, sceneEnd, scenesByTime } from "./writing-model.js";

/** Workspace tabs keep the selected scene; the explicit writing arrow follows the draft. */
export function stagerNavigation(project, state, { sceneId, fromWriting = false } = {}) {
  const requested = sceneId ?? (fromWriting ? state.rightSceneId : state.sceneId);
  const scene = project.scenes.find(item => item.id === requested) ||
    project.scenes.find(item => item.id === state.sceneId) || sceneAt(project, state.playhead) || scenesByTime(project)[0];
  if (!scene) return {};
  // Scene intervals are [start, end), matching sceneAt and activeNet boundaries.
  const inside = state.playhead >= scene.start && state.playhead < sceneEnd(scene);
  return { sceneId: scene.id, playhead: inside ? state.playhead : scene.start };
}
