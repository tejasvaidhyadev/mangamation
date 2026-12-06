/** Keep delayed image imports attached to the board that initiated them. */
export function captureBoardImport(api, sceneId, spot, isAlive = () => true) {
  const position = { ...spot, ...(spot?.space ? { space: { ...spot.space } } : {}) };
  const destination = () =>
    isAlive() ? api.project.scenes.find((scene) => scene.id === sceneId) : null;
  return {
    available: () => Boolean(destination()),
    apply(change, label) {
      if (!destination()) return false;
      return api.commit(() => {
        const scene = destination();
        if (scene) {
          const at = { ...position };
          if (position.space) {
            scene.board ??= { notes: [], images: [], pos: {} };
            scene.board.space ??= { ...position.space };
            at.x *= position.space.width / scene.board.space.width;
            at.y *= position.space.height / scene.board.space.height;
            delete at.space;
          }
          change(scene, api.project, at);
        }
      }, null, label);
    },
  };
}
