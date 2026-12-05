/** Board zoom is view state. These conversions never change story coordinates. */
export const BOARD_ZOOM_MIN = 0.05;
export const BOARD_ZOOM_MAX = 2;
const limit = (value, min, max) => Math.min(max, Math.max(min, value));
const positive = value => Number.isFinite(value) && value > 0 ? value : 1;
export const clampBoardZoom = value => limit(Number.isFinite(value) ? value : 1, BOARD_ZOOM_MIN, BOARD_ZOOM_MAX);

export function boardSurface({ worldWidth, worldHeight, worldLeft = 0, worldTop = 0, viewportWidth, viewportHeight, scale, padding = 24 }) {
  const zoom = clampBoardZoom(scale);
  const contentWidth = positive(worldWidth) * zoom, contentHeight = positive(worldHeight) * zoom;
  const width = Math.max(positive(viewportWidth), contentWidth + padding * 2);
  const height = Math.max(positive(viewportHeight), contentHeight + padding * 2);
  return { width, height, left: (width - contentWidth) / 2 - worldLeft * zoom,
    top: (height - contentHeight) / 2 - worldTop * zoom, scale: zoom };
}

/** Preserve the world point under the cursor, except where scrolling hits an edge. */
export function zoomBoardAt(view, requestedScale) {
  const before = boardSurface(view);
  const after = boardSurface({ ...view, scale: requestedScale });
  const cursorX = limit(view.cursorX, 0, view.viewportWidth);
  const cursorY = limit(view.cursorY, 0, view.viewportHeight);
  const x = ((view.scrollLeft + cursorX - before.left) / before.scale) * after.scale + after.left - cursorX;
  const y = ((view.scrollTop + cursorY - before.top) / before.scale) * after.scale + after.top - cursorY;
  return { scale: after.scale,
    scrollLeft: limit(x, 0, Math.max(0, after.width - view.viewportWidth)),
    scrollTop: limit(y, 0, Math.max(0, after.height - view.viewportHeight)) };
}

export function fitBoardZoom(worldWidth, worldHeight, viewportWidth, viewportHeight, padding = 24) {
  return clampBoardZoom(Math.min(Math.max(1, viewportWidth - padding * 2) / positive(worldWidth),
    Math.max(1, viewportHeight - padding * 2) / positive(worldHeight)));
}

export function boardPoint(clientX, clientY, rect, scale) {
  const zoom = clampBoardZoom(scale);
  return { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom };
}

/** Stage placement, sketches and selection boxes share screen-to-story percentages. */
export function boardPercent(clientX, clientY, rect) {
  return { x: limit((clientX - rect.left) / positive(rect.width) * 100, 0, 100),
    y: limit((clientY - rect.top) / positive(rect.height) * 100, 0, 100) };
}

export function boardDragPercent(dx, dy, width, height, scale) {
  const zoom = clampBoardZoom(scale);
  return { x: dx / (positive(width) * zoom) * 100, y: dy / (positive(height) * zoom) * 100 };
}
