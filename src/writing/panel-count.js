/** Timeline units are panel counts; fractional units round up, with 1–100 panels. */
export function scenePanelCount(scene) {
  const duration = Number(scene?.duration);
  return Math.max(1, Math.min(100, Math.ceil(Number.isFinite(duration) ? duration : 1)));
}

/** Preserve source order and every item. Empty groups become silent visual beats. */
export function panelGroups(items, scene) {
  const count = scenePanelCount(scene);
  const groups = Array.from({ length: count }, () => []);
  if (items.length <= count) {
    items.forEach((item, index) => groups[Math.floor(index * count / Math.max(1, items.length))].push(item));
  } else {
    groups.forEach((group, index) => group.push(...items.slice(
      Math.floor(index * items.length / count), Math.floor((index + 1) * items.length / count))));
  }
  return groups;
}
