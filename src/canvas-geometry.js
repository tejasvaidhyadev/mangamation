// Panzoom uses the element's center as the transform origin.
export function fitTransform(viewport, world, target, padding = 40) {
  const scale = Math.max(
    0.08,
    Math.min(
      1,
      (viewport.width - padding * 2) / Math.max(1, target.width),
      (viewport.height - padding * 2) / Math.max(1, target.height),
    ),
  );
  return {
    scale,
    x:
      (viewport.width / 2 - world.width / 2) / scale +
      world.width / 2 -
      target.x -
      target.width / 2,
    y:
      (viewport.height / 2 - world.height / 2) / scale +
      world.height / 2 -
      target.y -
      target.height / 2,
  };
}
