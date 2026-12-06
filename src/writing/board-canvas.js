const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const canvasSpace = (scene, width = 1000, height = 760) => ({
  width: scene?.board?.space?.width || clamp(width, 64, 20000),
  height: scene?.board?.space?.height || clamp(height, 64, 20000),
});
/** Legacy scenes acquire one reference space per session, before their first edit. */
export function createCanvasSpaceResolver() {
  const spaces = new Map();
  return (scene, width, height) => {
    if (scene?.board?.space) return canvasSpace(scene);
    if (scene?.id && spaces.has(scene.id)) return { ...spaces.get(scene.id) };
    const space = canvasSpace(scene, Math.max(200, width || 1000), Math.max(760, height || 760));
    if (scene?.id && width > 0 && height > 0) spaces.set(scene.id, space);
    return { ...space };
  };
}
export const canvasPosition = (item, space) => ({ x: finite(item?.x, 0) * space.width / 100,
  y: finite(item?.y, 0) * space.height / 100 });
export const canvasPercent = (point, space) => ({ x: clamp(point.x / space.width * 100, -100000, 100000),
  y: clamp(point.y / space.height * 100, -100000, 100000) });
export const stageRectangle = (scene, space) => scene?.board?.stage || { x: 0, y: 0, width: space.width, height: space.height };
/** Keep the grabbed point of a character beneath the pointer, including after panning. */
export const stageGrabOffset = (rect, position, pointer) => ({
  x: (pointer.clientX - rect.left) / rect.width * 100 - position.x,
  y: (pointer.clientY - rect.top) / rect.height * 100 - position.y,
});
export const stageDragPosition = (rect, offset, pointer) => ({
  x: clamp((pointer.clientX - rect.left) / rect.width * 100 - offset.x, 5, 95),
  y: clamp((pointer.clientY - rect.top) / rect.height * 100 - offset.y, 10, 90),
});
export function canvasBounds(rectangles, margin = 0) {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const r of rectangles) {
    bounds.left = Math.min(bounds.left, r.x); bounds.top = Math.min(bounds.top, r.y);
    bounds.right = Math.max(bounds.right, r.x + r.width); bounds.bottom = Math.max(bounds.bottom, r.y + r.height);
  }
  return { left: bounds.left - margin, top: bounds.top - margin, right: bounds.right + margin, bottom: bounds.bottom + margin };
}
export const unionCanvasBounds = (a, b) => !a ? { ...b } : ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
/** Pointer deltas are screen pixels; stored dimensions remain unscaled world pixels. */
export function resizeCanvasBox(rect, dx, dy, scale, { minWidth = 160, minHeight = 100, maxWidth = 4000, maxHeight = 4000 } = {}) {
  const zoom = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { ...rect, width: Math.round(clamp(rect.width + dx / zoom, minWidth, maxWidth)),
    height: Math.round(clamp(rect.height + dy / zoom, minHeight, maxHeight)) };
}
