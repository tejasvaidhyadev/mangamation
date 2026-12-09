// A shared page plan for drawing and reading. Frame rectangles tile the page;
// adapting existing pictures to these rectangles is a separate image operation.
const finite = value => Number.isFinite(value) && value >= 0;
const positive = value => Number.isFinite(value) && value > 0;
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const importance = beat => ({ establish: 1.4, reveal: 1.5, action: 1.3, away: 1.15, setting: 1.1 }[beat.kind] || 1);
const fallbackAspect = beat => importance(beat) > 1 ? 1.5 : beat.kind === "close" ? 2 / 3 : 1;

/** Allocate every available pixel without making any frame shorter than its
 * readable minimum. Weighted surplus makes the final sum exact. */
function heights(total, minimums, wanted) {
  const minimum = minimums.reduce((sum, value) => sum + value, 0);
  if (minimum > total + .000001) return null;
  const extras = wanted.map((value, i) => Math.max(0, value - minimums[i]));
  const weight = extras.reduce((sum, value) => sum + value, 0);
  const spare = Math.max(0, total - minimum);
  const result = minimums.map((value, i) => value + spare * (weight ? extras[i] / weight : 1 / minimums.length));
  result[result.length - 1] = total - result.slice(0, -1).reduce((sum, value) => sum + value, 0);
  return result;
}

function templates(count, remaining = 3) {
  if (!count) return [[]];
  if (!remaining) return [];
  const out = [];
  for (const shape of ["one", "two", "tall-first", "tall-last"]) {
    const size = shape === "one" ? 1 : shape === "two" ? 2 : 3;
    if (size > count) continue;
    for (const tail of templates(count - size, remaining - 1)) out.push([{ shape, count: size }, ...tail]);
  }
  return out;
}

/**
 * Tile the entire usable page with ordered frames and narrow gutters.
 *
 * layoutAspect (then requestedAspect) is the frozen width/height preference for
 * each picture; live artwork is deliberately ignored. If neither is supplied,
 * the shot type provides a stable default. Callers may freeze current image
 * ratios into layoutAspect before choosing the shared generation/reading plan.
 * Moving a speech/thought bubble cannot affect this plan: callbacks receive no
 * position maps or live artwork, but retain an explicit fitOverlays snapshot.
 *
 * measure returns minimum readable frame height; lettering returns fixed-size
 * text-lane height; illustrationWidth accounts for a separate visual thought.
 * All returned frames leave at least 120px for the illustration. The function
 * never crops, stretches, regenerates or duplicates a picture. Return null if
 * no full-page tiling satisfies the caller's text requirements.
 */
export function filledComicPages(beats, {
  page, rtl = false, measure = () => 120, lettering = () => 0,
  illustrationWidth = (_beat, width) => width, maxPanels = 6,
} = {}) {
  if (!Array.isArray(beats)) return null;
  if (!beats.length) return [];
  if (!page) return null;
  const { w, h, side, top, bottom, gx, gy } = page;
  if (![w, h, side, top, bottom, gx, gy].every(finite)) return null;
  const width = w - side * 2, height = h - top - bottom;
  if (width <= 0 || height <= 0) return null;
  const limit = Math.max(1, Math.min(6, Number.isInteger(maxPanels) ? maxPanels : 6));
  const canonical = beats.map(({ artwork, speechPositions, thoughtPositions, ...beat }) => beat);
  const aspects = canonical.map(beat => positive(beat.layoutAspect) ? beat.layoutAspect
    : positive(beat.requestedAspect) ? beat.requestedAspect : fallbackAspect(beat));
  const measured = new Map(), groups = new Map();
  const templateCache = Array.from({ length: limit + 1 }, (_, count) => templates(count));

  function metrics(index, panelWidth) {
    const key = `${index}:${panelWidth.toFixed(5)}`;
    if (measured.has(key)) return measured.get(key);
    const beat = canonical[index], minimum = measure(beat, panelWidth);
    const letters = lettering(beat, panelWidth, height);
    const artWidth = illustrationWidth(beat, panelWidth, height);
    const valid = [minimum, letters, artWidth].every(finite) && artWidth > 0 && artWidth <= panelWidth + .001;
    const value = valid ? { minimum: Math.max(minimum, letters + 120), letters, artWidth,
      natural: Math.max(minimum, letters + 120, letters + artWidth / aspects[index]) } : null;
    measured.set(key, value); return value;
  }

  function variants(start, shape) {
    const key = `${start}:${shape}`;
    if (groups.has(key)) return groups.get(key);
    const count = shape === "one" ? 1 : shape === "two" ? 2 : 3;
    const result = [];
    if (start + count > beats.length) return result;
    // Scene entries remain separate groups, while consecutive scenes may
    // share a page. Their caption/title measurements remain ordinary content.
    if (count > 1 && canonical.slice(start + 1, start + count)
      .some(beat => beat.sceneId !== canonical[start].sceneId || beat.sceneTitle)) return result;
    const available = width - gx;
    const widths = count === 1 ? [width] : available < 440 ? []
      : Array.from({ length: 9 }, (_, i) => 220 + (available - 440) * i / 8);
    for (const left of widths) {
      const right = available - left;
      const sizes = shape === "one" ? [left] : shape === "two" ? [left, right]
        : shape === "tall-first" ? [left, right, right] : [left, left, right];
      const values = sizes.map((size, i) => metrics(start + i, size));
      if (values.some(value => !value)) continue;
      const bound = field => shape === "one" ? values[0][field] : shape === "two" ? Math.max(...values.map(value => value[field]))
        : shape === "tall-first" ? Math.max(values[0][field], values[1][field] + gy + values[2][field])
          : Math.max(values[0][field] + gy + values[1][field], values[2][field]);
      const variant = { start, shape, count, widths: sizes, values, minimum: bound("minimum"), natural: bound("natural") };
      if (variant.minimum <= height + .001) result.push(variant);
    }
    groups.set(key, result); return result;
  }

  function groupBoxes(variant, groupHeight) {
    const { shape, widths, values } = variant;
    if (groupHeight < variant.minimum - .001) return null;
    if (shape === "one") return [{ x: 0, y: 0, w: width, h: groupHeight }];
    if (shape === "two") return [{ x: 0, y: 0, w: widths[0], h: groupHeight },
      { x: widths[0] + gx, y: 0, w: widths[1], h: groupHeight }];
    const first = shape === "tall-first", stack = first ? values.slice(1) : values.slice(0, 2);
    const split = heights(groupHeight - gy, stack.map(value => value.minimum), stack.map(value => value.natural));
    if (!split) return null;
    return first ? [{ x: 0, y: 0, w: widths[0], h: groupHeight },
      { x: widths[0] + gx, y: 0, w: widths[1], h: split[0] },
      { x: widths[0] + gx, y: split[0] + gy, w: widths[2], h: split[1] }]
      : [{ x: 0, y: 0, w: widths[0], h: split[0] },
        { x: 0, y: split[0] + gy, w: widths[1], h: split[1] },
        { x: widths[0] + gx, y: 0, w: widths[2], h: groupHeight }];
  }

  function fit(variant, groupHeight, exact = false) {
    const boxes = groupBoxes(variant, groupHeight);
    if (!boxes) return null;
    let score = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i], index = variant.start + i, value = variant.values[i];
      const letters = exact ? lettering(canonical[index], box.w, box.h) : value.letters;
      const artWidth = exact ? illustrationWidth(canonical[index], box.w, box.h) : value.artWidth;
      if (!finite(letters) || !positive(artWidth) || artWidth > box.w + .001 ||
          box.h < Math.max(value.minimum, letters + 120) - .001) return null;
      const artHeight = box.h - letters, ratio = artWidth / artHeight;
      // This is the exact fraction of the target illustration rectangle that
      // would need extension when fitting the complete source without a crop.
      const fill = Math.min(ratio / aspects[index], aspects[index] / ratio);
      const artArea = artWidth * artHeight;
      score += (1 - fill) * artArea / (width * height) * 9;
      // Establishing/reveal/action images prefer meaningful area, but this
      // soft preference never overrides readable text or source chronology.
      if (importance(canonical[index]) > 1 && box.w * box.h < width * height * .24)
        score += (importance(canonical[index]) - 1) * (.24 - box.w * box.h / (width * height));
      box.letteringHeight = letters;
      box.artAspect = ratio;
    }
    return { variant, boxes, score };
  }

  function pageCandidate(start, count, template) {
    let cursor = start;
    const choices = template.map(group => { const found = variants(cursor, group.shape); cursor += group.count; return found; });
    if (choices.some(values => !values.length)) return null;
    const available = height - gy * (template.length - 1);
    const minimums = choices.map(values => Math.min(...values.map(value => value.minimum)));
    const base = choices.map(values => values.reduce((best, value) => {
      const natural = fit(value, Math.min(height, value.natural));
      return natural && (!best || natural.score < best.score) ? natural : best;
    }, null));
    if (base.some(value => !value)) return null;
    let allocated = heights(available, minimums, base.map(value => value.variant.natural));
    if (!allocated) return null;
    let selected;
    // Two bounded refinements jointly balance row heights and column widths.
    // The final exact pass validates height-sensitive lettering callbacks.
    for (let pass = 0; pass < 3; pass++) {
      selected = choices.map((values, i) => values.reduce((best, value) => {
        const candidate = fit(value, allocated[i], pass === 2);
        return candidate && (!best || candidate.score < best.score - .000001) ? candidate : best;
      }, null));
      if (selected.some(value => !value)) return null;
      if (pass < 2) allocated = heights(available, selected.map(value => value.variant.minimum), selected.map(value => value.variant.natural));
      if (!allocated) return null;
    }
    const cells = [];
    let y = top;
    selected.forEach((group, groupIndex) => {
      group.boxes.forEach((box, i) => cells.push({ beat: beats[group.variant.start + i],
        pts: rect(side + (rtl ? width - box.x - box.w : box.x), y + box.y, box.w, box.h),
        artAspect: box.artAspect, letteringHeight: box.letteringHeight }));
      y += allocated[groupIndex] + gy;
    });
    const score = selected.reduce((sum, group) => sum + group.score, 0);
    return { cells, beats: beats.slice(start, start + count), splash: false, compact: true, filled: true,
      signature: template.map(group => group.shape).join("/"), score };
  }

  const solutions = new Array(beats.length + 1);
  solutions[beats.length] = { score: 0, pages: 0 };
  for (let start = beats.length - 1; start >= 0; start--) {
    let best = null;
    for (let count = 1; count <= limit && start + count <= beats.length; count++) {
      const suffix = solutions[start + count];
      if (!suffix) continue;
      for (const template of templateCache[count]) {
        const candidate = pageCandidate(start, count, template);
        if (!candidate) continue;
        // Rebalance the final pages rather than leaving one ordinary reply
        // alone. A one-panel story or an authored final reveal stays possible.
        const solo = count === 1 && beats.length > 1 ? importance(canonical[start]) > 1.3 ? 1.2 : 3 : 0;
        const score = 1.6 + candidate.score + solo + suffix.score, pages = 1 + suffix.pages;
        if (!best || score < best.score - .000001 || Math.abs(score - best.score) < .000001 && pages < best.pages)
          best = { score, pages, page: candidate, next: start + count };
      }
    }
    solutions[start] = best;
  }
  if (!solutions[0]) return null;
  const output = [];
  for (let start = 0; start < beats.length; start = solutions[start].next) {
    const { score, ...pageResult } = solutions[start].page;
    output.push(pageResult);
  }
  return output;
}
