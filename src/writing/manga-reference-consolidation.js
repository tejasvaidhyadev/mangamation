import { characterReferenceFor, visibleFaceIds } from "./manga-render.js";
import { assignedCharacterReference } from "./identity-references.js";

const QUALITY = { close: 4, two: 3, ots: 2, establish: 1, action: 1, reveal: 1 };
const bitCount = value => {
  let count = 0;
  for (; value; value &= value - 1n) count++;
  return count;
};

/** Keep preferred portraits unless they overflow. Earlier group shots can then
 * supply several generated identities without dropping an uploaded drawing. */
export function consolidatedCharacterReferences(project, plan, item, { limit, fixed = [] }) {
  const ids = [...new Set(item.cast || [])];
  const preferred = new Map(ids.map(id => [id, characterReferenceFor(project, plan, item, id)]));
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const fixedData = new Set(fixed.filter(Boolean));
  const movable = ids.filter(id => {
    const drawing = assignedCharacterReference(project, scene, id);
    if (drawing?.data) fixedData.add(drawing.data);
    return preferred.get(id) && !drawing;
  });
  if (new Set([...fixedData, ...preferred.values()].filter(Boolean)).size <= limit || fixedData.size > limit || !movable.length)
    return preferred;

  const bits = new Map(movable.map((id, index) => [id, 1n << BigInt(index)]));
  const all = (1n << BigInt(movable.length)) - 1n;
  const stop = plan.findIndex(panel => panel.key === item.key && panel.sceneId === item.sceneId);
  const earlier = stop < 0 ? plan : plan.slice(0, stop);
  const byData = new Map();
  earlier.forEach((panel, index) => {
    // Even an explicit faceIds list must not turn a back, hand or shadow shot
    // into a replacement identity. Future panels are never candidates.
    if (!QUALITY[panel.kind] || panel.explicitBack || panel.shadow) return;
    const asset = project.assets?.[project.scenes.find(value => value.id === panel.sceneId)?.mangaArt?.[panel.key]];
    if (!asset?.data) return;
    const mask = visibleFaceIds(panel).reduce((value, id) => value | (bits.get(id) || 0n), 0n);
    if (!mask) return;
    const previous = byData.get(asset.data);
    byData.set(asset.data, { data: asset.data, mask: mask | (previous?.mask || 0n),
      quality: Math.max(previous?.quality || 0, QUALITY[panel.kind]), index });
  });
  const free = [...byData.values()].filter(candidate => fixedData.has(candidate.data));
  const covered = free.reduce((mask, candidate) => mask | candidate.mask, 0n);
  // Equivalent coverage needs only its clearest, latest image. This bounds the
  // search independently of repeated panels with the same visible cast.
  const byMask = new Map();
  for (const candidate of byData.values()) {
    if (fixedData.has(candidate.data)) continue;
    const mask = candidate.mask & ~covered;
    if (!mask) continue;
    const previous = byMask.get(mask);
    if (!previous || candidate.quality > previous.quality || candidate.quality === previous.quality && candidate.index > previous.index)
      byMask.set(mask, { ...candidate, mask });
  }
  const candidates = [...byMask.values()].sort((a, b) => bitCount(b.mask) - bitCount(a.mask) || b.quality - a.quality || b.index - a.index).slice(0, 128);
  let visits = 0;
  const search = (mask, slots, chosen) => {
    if (mask === all) return chosen;
    if (!slots || ++visits > 4096) return null;
    // Branch on the identity with the fewest options, so a rare face is kept.
    let choices = null;
    for (const bit of bits.values()) {
      if (mask & bit) continue;
      const options = candidates.filter(candidate => candidate.mask & bit);
      if (!choices || options.length < choices.length) choices = options;
    }
    for (const candidate of choices || []) {
      const result = search(mask | candidate.mask, slots - 1, [...chosen, candidate]);
      if (result) return result;
      if (visits > 4096) break;
    }
    return null;
  };
  const chosen = search(covered, limit - fixedData.size, []);
  // Failure keeps the original explicit overflow error; never omit a person.
  if (!chosen) return preferred;
  const selected = [...free, ...chosen];
  const result = new Map(preferred);
  for (const id of movable) {
    const options = selected.filter(candidate => candidate.mask & bits.get(id));
    const original = options.find(candidate => candidate.data === preferred.get(id));
    const best = original || options.sort((a, b) => b.quality - a.quality || b.index - a.index)[0];
    if (best) result.set(id, best.data);
  }
  return result;
}
