/** Reserve a separate column so image thoughts never cover the source picture.
 * Face coordinates are normalized to the art region; drawings can supply their
 * measured head height, while generated pictures retain the intended position. */
export function visualThoughtLayout(rect, count, thinkerX = .5, thinkerY = .42) {
  if (!count) return { art: { ...rect }, clouds: [] };
  const gap = Math.min(24, rect.w * .065), padding = Math.min(6, rect.w * .02);
  const mainWidth = rect.w * .54, cloudWidth = rect.w - mainWidth - gap;
  const left = thinkerX > .5;
  const art = { ...rect, x: rect.x + (left ? cloudWidth + gap : 0), w: mainWidth };
  const columnX = left ? rect.x : rect.x + mainWidth + gap;
  const rowHeight = rect.h / count;
  const clouds = Array.from({ length: count }, (_, index) => {
    const w = Math.max(1, cloudWidth - padding * 2);
    const h = Math.max(1, Math.min(rowHeight - padding * 2, w * .9));
    const cy = count === 1
      ? Math.max(rect.y + padding + h / 2, Math.min(rect.y + rect.h - padding - h / 2, rect.y + rect.h * thinkerY))
      : rect.y + rowHeight * (index + .5);
    const x = columnX + padding, y = cy - h / 2;
    const gapLeft = left ? columnX + cloudWidth : art.x + art.w;
    const dots = [0, 1, 2].map(i => ({
      x: gapLeft + gap * (i + 1) / 4,
      y: cy,
      r: Math.max(.01, Math.min(3.4, gap / 4 - .5)) * (left ? 1 - i * .2 : .6 + i * .2),
    }));
    return { x, y, w, h, dots };
  });
  return { art, clouds };
}

/** Smooth scallops remain inside the rectangle, including control points. */
export function thoughtCloudPath({ x, y, w, h }) {
  const inset = Math.min(2, w * .08, h * .08), cx = x + w / 2, cy = y + h / 2;
  const rx = Math.max(.1, w / 2 - inset), ry = Math.max(.1, h / 2 - inset);
  const points = Array.from({ length: 120 }, (_, i) => {
    const t = Math.PI * 2 * i / 120, r = .93 + .07 * Math.cos(t * 12);
    return [cx + rx * r * Math.cos(t), cy + ry * r * Math.sin(t)];
  });
  const point = value => value.map(n => n.toFixed(3)).join(" ");
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return `M${point(mid(points.at(-1), points[0]))}` + points.map((p, i) =>
    `Q${point(p)} ${point(mid(p, points[(i + 1) % points.length]))}`).join("") + "Z";
}
