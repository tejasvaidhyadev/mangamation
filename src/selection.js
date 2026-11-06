import { activeNet, orderedScenes } from "./model.js";

// A selected net may have no scenes. Never pair it with an unrelated draft.
export function workspaceSelection(project, state) {
  const selectedNet = project.nets.find((n) => n.id === state.netId);
  const selectedScene = project.scenes.find((s) => s.id === state.sceneId);
  const scene = selectedNet
    ? [selectedScene, ...orderedScenes(project)].find(
        (s) => s && activeNet(project, s.start).id === selectedNet.id,
      )
    : selectedScene || orderedScenes(project)[0];
  return { sceneId: scene?.id ?? null, netId: selectedNet?.id ?? null };
}

export function availableSceneTrack(project, start, duration = 2) {
  return (
    [0, 1, 2, 3].find(
      (track) =>
        !project.scenes.some(
          (s) =>
            s.track === track &&
            s.start < start + duration &&
            s.start + s.duration > start,
        ),
    ) ?? 0
  );
}
