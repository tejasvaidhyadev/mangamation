import { orderedScenes } from "./model.js";
export const FRAME_LIMITS = {
  minWidth: 180,
  minHeight: 220,
  maxWidth: 1600,
  maxHeight: 1600,
  minPosition: -1000000,
  maxPosition: 1000000,
};
const bound = (v, min, max) => Math.min(max, Math.max(min, v));
export function constrainFrame(frame) {
  return {
    x: Math.round(bound(frame.x, -1000000, 1000000)),
    y: Math.round(bound(frame.y, -1000000, 1000000)),
    width: Math.round(bound(frame.width, 180, 1600)),
    height: Math.round(bound(frame.height, 220, 1600)),
  };
}
export function moveFrame(frame, dx, dy) {
  return constrainFrame({ ...frame, x: frame.x + dx, y: frame.y + dy });
}
export function resizeFrame(frame, dx, dy, edges) {
  const width = bound(
    frame.width + (edges.right ? dx : edges.left ? -dx : 0),
    180,
    1600,
  );
  const height = bound(
    frame.height + (edges.bottom ? dy : edges.top ? -dy : 0),
    220,
    1600,
  );
  return constrainFrame({
    x: frame.x + (edges.left ? frame.width - width : 0),
    y: frame.y + (edges.top ? frame.height - height : 0),
    width,
    height,
  });
}
export function ensureFrameLayout(project) {
  let changed = false,
    nextY = 64;
  for (const scene of orderedScenes(project)) {
    if (!scene.canvas) {
      scene.canvas = { x: 64, y: nextY };
      changed = true;
    }
    const occupied = scene.panels.filter((p) => p.frame).map((p) => p.frame);
    for (let i = 0; i < scene.panels.length; i++) {
      const panel = scene.panels[i];
      if (panel.frame) continue;
      let slot = i,
        frame;
      do {
        frame = {
          x: scene.canvas.x + (slot % 3) * 320,
          y: scene.canvas.y + 64 + Math.floor(slot / 3) * 360,
          width: 288,
          height: 315,
        };
        slot++;
      } while (
        occupied.some(
          (f) =>
            frame.x < f.x + f.width + 12 &&
            frame.x + frame.width + 12 > f.x &&
            frame.y < f.y + f.height + 12 &&
            frame.y + frame.height + 12 > f.y,
        )
      );
      panel.frame = constrainFrame(frame);
      occupied.push(panel.frame);
      changed = true;
    }
    nextY = Math.max(
      nextY,
      scene.canvas.y + 440,
      ...scene.panels.map((p) => p.frame.y + p.frame.height + 100),
    );
  }
  return changed;
}
export function setPanelFrame(project, id, frame) {
  const panel = project.scenes
    .flatMap((s) => s.panels)
    .find((p) => p.id === id);
  if (!panel) throw new Error("This panel no longer exists.");
  if (!Object.values(frame).every(Number.isFinite))
    throw new Error("Frame values must be numbers.");
  panel.frame = constrainFrame(frame);
}
export function frameStyle(scene, panel) {
  const f = panel.frame;
  return `left:${f.x - scene.canvas.x}px;top:${f.y - scene.canvas.y}px;width:${f.width}px;height:${f.height}px`;
}
