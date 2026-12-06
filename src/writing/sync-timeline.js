// A reviewed timeline also remembers net identity and timing. Relationship-only
// diffs cannot detect a deleted net or a transition moved within one scene.
export function normalizeSyncTimeline(value) {
  if (!Array.isArray(value) || !value.length || value.length > 100) return null;
  const ids = new Set(), times = new Set();
  const result = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
      typeof item.id !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(item.id) ||
      ids.has(item.id) || typeof item.time !== "number" || !Number.isFinite(item.time) ||
      item.time < 0 || item.time > 1000 || times.has(item.time)) return null;
    ids.add(item.id); times.add(item.time);
    result.push({ id: item.id, time: item.time });
  }
  return result.sort((a, b) => a.time - b.time);
}

const snapshot = project => project.nets.map(({ id, time }) => ({ id, time })).sort((a, b) => a.time - b.time);

export function initializeSyncTimeline(project) {
  project.writing ??= {};
  if (!normalizeSyncTimeline(project.writing.syncTimeline))
    project.writing.syncTimeline = snapshot(project);
}

export function settleSyncTimeline(project) {
  project.writing ??= {};
  project.writing.syncTimeline = snapshot(project);
}

export function syncTimelineChanges(project) {
  const before = normalizeSyncTimeline(project.writing?.syncTimeline);
  if (!before) return { count: 0, sceneIds: [] };
  const after = snapshot(project);
  const oldTimes = new Map(before.map(n => [n.id, n.time]));
  const newTimes = new Map(after.map(n => [n.id, n.time]));
  const changed = [...new Set([...oldTimes.keys(), ...newTimes.keys()])]
    .filter(id => oldTimes.get(id) !== newTimes.get(id));
  if (!changed.length) return { count: 0, sceneIds: [] };
  const activeId = (nets, time) => nets.findLast(n => n.time <= time)?.id || nets[0]?.id;
  const boundaries = [...new Set([0, ...before.map(n => n.time), ...after.map(n => n.time)])].sort((a, b) => a - b);
  const intervals = boundaries.flatMap((start, i) => activeId(before, start) === activeId(after, start)
    ? [] : [{ start, end: boundaries[i + 1] ?? Infinity }]);
  const sceneIds = project.scenes.filter(scene => intervals.some(interval =>
    scene.start < interval.end && scene.start + scene.duration > interval.start)).map(scene => scene.id);
  return { count: changed.length, sceneIds };
}
