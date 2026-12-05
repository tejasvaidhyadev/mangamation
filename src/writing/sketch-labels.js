export const MAX_SKETCH_LABELS = 60;
export const MAX_SKETCH_LABEL = 80;
export const MAX_SKETCH_PROMPT = 800;

export function sketchLabels(scene) {
  return scene?.sketchLabels || [];
}

export function looseStrokeIndices(scene) {
  const labelled = new Set(sketchLabels(scene).flatMap((item) => item.strokes));
  return (scene?.strokes || []).map((_, index) => index).filter((index) => !labelled.has(index));
}

export function strokeBounds(scene, indices) {
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  let found = false;
  for (const index of indices) {
    for (const [x, y] of scene.strokes[index] || []) {
      bounds.left = Math.min(bounds.left, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.max(bounds.bottom, y);
      found = true;
    }
  }
  return found ? bounds : null;
}

// Clip each segment against the selection box. Long strokes remain selectable
// even when no sampled point happens to fall inside the box.
function crossesBox(a, b, box) {
  let start = 0;
  let end = 1;
  const limits = [[box.left, box.right], [box.top, box.bottom]];
  for (let axis = 0; axis < 2; axis++) {
    const [min, max] = limits[axis];
    const delta = b[axis] - a[axis];
    if (!delta) {
      if (a[axis] < min || a[axis] > max) return false;
      continue;
    }
    const t1 = (min - a[axis]) / delta;
    const t2 = (max - a[axis]) / delta;
    start = Math.max(start, Math.min(t1, t2));
    end = Math.min(end, Math.max(t1, t2));
    if (start > end) return false;
  }
  return true;
}

export function selectSketchStrokes(scene, box) {
  return looseStrokeIndices(scene).filter((index) => {
    const stroke = scene.strokes[index];
    return stroke.some((point, i) => crossesBox(stroke[i - 1] || point, point, box));
  });
}

export function deleteSketchDrawing(scene, id) {
  const drawing = sketchLabels(scene).find((item) => item.id === id);
  if (!drawing) return false;
  return eraseSketchStrokes(scene, new Set(drawing.strokes));
}

export function eraseSketchStrokes(scene, remove) {
  const kept = [];
  const nextIndex = new Map();
  scene.strokes.forEach((stroke, index) => {
    if (remove.has(index)) return;
    nextIndex.set(index, kept.length);
    kept.push(stroke);
  });
  if (kept.length === scene.strokes.length) return false;
  scene.strokes = kept;
  const labels = [];
  for (const item of sketchLabels(scene)) {
    const strokes = item.strokes.filter((index) => nextIndex.has(index)).map((index) => nextIndex.get(index));
    if (strokes.length) labels.push({ ...item, strokes });
  }
  if (labels.length) scene.sketchLabels = labels;
  else delete scene.sketchLabels;
  return true;
}
