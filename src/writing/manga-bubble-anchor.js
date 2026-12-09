// Display-only coordinates shared by saved positions, import and dragging.
// Image anchors describe a bubble's center relative to actual fitted pixels;
// the legacy x/y travel fractions remain available when no image can be read.
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value, min, max) => typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
export const validBubbleAnchor = value => record(value) && number(value.x, -4, 5) && number(value.y, -4, 5);

export function normalizeBubblePosition(value, { rejectInvalidAnchor = false } = {}) {
  if (!record(value) || !number(value.x, 0, 1) || !number(value.y, 0, 1) ||
      rejectInvalidAnchor && value.anchor !== undefined && !validBubbleAnchor(value.anchor)) return null;
  return { x: value.x, y: value.y,
    ...(validBubbleAnchor(value.anchor) ? { anchor: { x: value.anchor.x, y: value.anchor.y } } : {}) };
}
