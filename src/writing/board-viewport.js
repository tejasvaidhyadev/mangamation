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

/** Keep the displayed world origin fixed when moved/resized content grows the
 * surface. Centering margins must become scrollable before compensation would
 * otherwise be clamped to zero (for example, the first Stage move after Fit). */
export function preserveBoardView(view, previous) {
  const bounds = { left: view.worldLeft || 0, top: view.worldTop || 0,
    right: (view.worldLeft || 0) + positive(view.worldWidth), bottom: (view.worldTop || 0) + positive(view.worldHeight) };
  const surfaceAtBounds = () => boardSurface({ ...view, worldLeft: bounds.left, worldTop: bounds.top,
    worldWidth: bounds.right - bounds.left, worldHeight: bounds.bottom - bounds.top });
  let surface = surfaceAtBounds();
  const wantedX = previous.scrollLeft + surface.left - previous.left;
  const wantedY = previous.scrollTop + surface.top - previous.top;
  if (wantedX < 0 || wantedX > surface.width - view.viewportWidth) {
    const left = (previous.scrollLeft - previous.left) / surface.scale;
    bounds.left = Math.min(bounds.left, left);
    bounds.right = Math.max(bounds.right, left + view.viewportWidth / surface.scale);
  }
  if (wantedY < 0 || wantedY > surface.height - view.viewportHeight) {
    const top = (previous.scrollTop - previous.top) / surface.scale;
    bounds.top = Math.min(bounds.top, top);
    bounds.bottom = Math.max(bounds.bottom, top + view.viewportHeight / surface.scale);
  }
  surface = surfaceAtBounds();
  return { bounds, surface,
    scrollLeft: limit(previous.scrollLeft + surface.left - previous.left, 0, Math.max(0, surface.width - view.viewportWidth)),
    scrollTop: limit(previous.scrollTop + surface.top - previous.top, 0, Math.max(0, surface.height - view.viewportHeight)) };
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

/** Extend only the edges approached by an intentional pan, then retain its full delta. */
export function panBoardBy(view, deltaX = 0, deltaY = 0) {
  const before = boardSurface(view), scale = before.scale;
  const dx = Number.isFinite(deltaX) ? deltaX : 0, dy = Number.isFinite(deltaY) ? deltaY : 0;
  const bounds = { left: view.worldLeft || 0, top: view.worldTop || 0,
    right: (view.worldLeft || 0) + positive(view.worldWidth), bottom: (view.worldTop || 0) + positive(view.worldHeight) };
  const left = ((view.scrollLeft || 0) + dx - before.left) / scale;
  const top = ((view.scrollTop || 0) + dy - before.top) / scale;
  const right = left + view.viewportWidth / scale, bottom = top + view.viewportHeight / scale;
  const margin = Math.max(400, view.viewportWidth / scale, view.viewportHeight / scale), edge = 40 / scale;
  if (dx < 0 && left < bounds.left + edge) bounds.left = Math.min(bounds.left, left - margin);
  if (dx > 0 && right > bounds.right - edge) bounds.right = Math.max(bounds.right, right + margin);
  if (dy < 0 && top < bounds.top + edge) bounds.top = Math.min(bounds.top, top - margin);
  if (dy > 0 && bottom > bounds.bottom - edge) bounds.bottom = Math.max(bounds.bottom, bottom + margin);
  const surfaceAtBounds = () => boardSurface({ ...view, worldLeft: bounds.left, worldTop: bounds.top,
    worldWidth: bounds.right - bounds.left, worldHeight: bounds.bottom - bounds.top });
  let after = surfaceAtBounds();
  const wantedX = (view.scrollLeft || 0) + dx + after.left - before.left;
  const wantedY = (view.scrollTop || 0) + dy + after.top - before.top;
  // Fit can leave large centering margins. When an edge grows, retain that
  // visible world area too so losing the margin cannot clamp away part of a pan.
  if (dx && wantedX < 0) bounds.left += wantedX / scale;
  if (dx && wantedX > after.width - view.viewportWidth) bounds.right += (wantedX - after.width + view.viewportWidth) / scale;
  if (dy && wantedY < 0) bounds.top += wantedY / scale;
  if (dy && wantedY > after.height - view.viewportHeight) bounds.bottom += (wantedY - after.height + view.viewportHeight) / scale;
  after = surfaceAtBounds();
  return { bounds, scrollLeft: limit((view.scrollLeft || 0) + dx + after.left - before.left, 0, Math.max(0, after.width - view.viewportWidth)),
    scrollTop: limit((view.scrollTop || 0) + dy + after.top - before.top, 0, Math.max(0, after.height - view.viewportHeight)) };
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
