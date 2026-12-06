import { copy, reconcileScenes } from "../model.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const tenth = value => Math.round(value * 10) / 10;
const stableNumber = value => Number(value.toPrecision(15));

/** Undo/Redo follows an anchored scene, without overriding an independent scrub. */
export function scenePlayheadAfterTiming(playhead, previous, current) {
  return previous && current && previous.id === current.id && previous.start !== current.start &&
    Math.abs(playhead - previous.start) < 1e-6 ? current.start : playhead;
}

/** A drag is always measured from its original range, not the previous frame. */
export function sceneTimingAt(original, kind, delta) {
  if (!Number.isFinite(delta)) return { start: original.start, duration: original.duration };
  if (kind === "move") return { start: clamp(tenth(original.start + delta), 0, 1000), duration: original.duration };
  if (kind === "resize-end") return { start: original.start, duration: clamp(tenth(original.duration + delta), .25, 100) };
  if (kind === "resize-start") {
    const end = original.start + original.duration;
    const start = clamp(tenth(original.start + delta), Math.max(0, end - 100), Math.min(1000, end - .25));
    return { start, duration: stableNumber(end - start) };
  }
  return { start: original.start, duration: original.duration };
}

/** Re-evaluate availability while dragging, without cumulatively losing the old cast. */
export function applySceneTiming(project, id, timing, original = null) {
  const scene = project.scenes.find(item => item.id === id);
  if (!scene) return null;
  scene.start = timing.start;
  scene.duration = timing.duration;
  if (original) {
    scene.cast = [...original.cast];
    scene.placements = copy(original.placements);
    for (const panel of scene.panels || []) {
      const prior = original.panels?.find(item => item.id === panel.id);
      if (prior?.cast) panel.cast = [...prior.cast];
      if (prior) panel.focus = prior.focus;
    }
  }
  reconcileScenes(project);
  return scene;
}

/** Cancellation restores timeline-owned fields, preserving unrelated edits/artwork. */
export function restoreTimelineEdit(project, gesture) {
  if (!gesture.before) return;
  if (gesture.kind === "net") {
    const net = project.nets.find(item => item.id === gesture.id);
    const old = gesture.before.nets.find(item => item.id === gesture.id);
    if (net && old) net.time = old.time;
  } else {
    const old = gesture.before.scenes.find(item => item.id === gesture.id);
    if (old) applySceneTiming(project, gesture.id, old, old);
  }
}
