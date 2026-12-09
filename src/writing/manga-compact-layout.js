// Display-only packing for saved illustrations. Keep this separate from the
// generation layout: rearranging a book must never change an image request.
import { imageAspect } from "./image-aspect.js";

const wide = beat => ["establish", "setting", "action", "away", "reveal"].includes(beat.kind);
const fallbackAspect = beat => wide(beat) ? 1.5 : beat.kind === "close" ? 2 / 3 : 1;
const finite = value => Number.isFinite(value) && value >= 0;
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** Split a row proportionally, keeping its smallest frame readable. */
function allocate(total, weights) {
  const minimum = Math.min(220, total / weights.length), widths = new Array(weights.length);
  let remaining = total, pending = weights.map((_, i) => i);
  for (let pass = 0; pending.length && pass <= weights.length; pass++) {
    const sum = pending.reduce((n, i) => n + weights[i], 0);
    const small = pending.filter(i => remaining * weights[i] / sum < minimum);
    if (!small.length) {
      pending.forEach((i, index) => {
        widths[i] = index === pending.length - 1 ? remaining - pending.slice(0, index).reduce((n, j) => n + widths[j], 0)
          : remaining * weights[i] / sum;
      });
      break;
    }
    for (const i of small) { widths[i] = minimum; remaining -= minimum; }
    pending = pending.filter(i => !small.includes(i));
  }
  return widths;
}

/**
 * Pack consecutive beats across old page breaks, without cropping their art.
 * measure(beat,width) gives the minimum readable frame height; lettering gives
 * its actual fixed-size letter lanes. Neither callback should impose a 70%
 * illustration quota. illustrationWidth optionally accounts for a visual
 * thought beside the art. Position maps are excluded from these callbacks so
 * dragging a bubble cannot repaginate the book. Returned cells retain the exact
 * original beat objects and their positions for rendering.
 *
 * At most eight consecutive beats and three frames per row are considered,
 * keeping work linear in chapter length. Return null if the text cannot fit in
 * a full page; the caller can retain its existing safe layout in that case.
 */
export function compactComicPages(beats, {
  page, rtl = false, measure = () => 120, lettering = () => 0,
  illustrationWidth = (_beat, width) => width, opening = true, maxPanels = 6,
} = {}) {
  if (!Array.isArray(beats) || !beats.length) return [];
  if (!page) return null;
  const { w, h, side, top, bottom, gx, gy } = page;
  if (![w, h, side, top, bottom, gx, gy].every(finite)) return null;
  const width = w - side * 2, height = h - top - bottom;
  if (width <= 0 || height <= 0) return null;
  const limit = Math.max(1, Math.min(8, Number.isInteger(maxPanels) ? maxPanels : 6));
  const canonical = beats.map(({ speechPositions, thoughtPositions, ...beat }) => beat);
  const aspects = canonical.map(beat => imageAspect(beat.artwork) || fallbackAspect(beat));
  const measured = new Map();
  function metrics(index, panelWidth) {
    const key = `${index}:${panelWidth.toFixed(6)}`;
    if (measured.has(key)) return measured.get(key);
    const beat = canonical[index], min = Math.max(1, measure(beat, panelWidth));
    let natural = Math.max(min, panelWidth / aspects[index]), letters = 0, artWidth = panelWidth;
    for (let pass = 0; pass < 5; pass++) {
      letters = lettering(beat, panelWidth, natural);
      artWidth = Math.max(1, Math.min(panelWidth, illustrationWidth(beat, panelWidth, natural)));
      const next = Math.max(min, letters + artWidth / aspects[index]);
      if (Math.abs(next - natural) < .01) { natural = next; break; }
      natural = next;
    }
    const result = [min, natural, letters, artWidth].every(finite)
      ? { minimum: min, natural, letters, artWidth } : null;
    measured.set(key, result);
    return result;
  }
  const rows = new Map();
  function rowOptions(start) {
    if (rows.has(start)) return rows.get(start);
    const options = [], seen = new Set();
    const add = (count, widths) => {
      const signature = widths.map(value => value.toFixed(5)).join(":");
      if (seen.has(`${count}:${signature}`)) return;
      seen.add(`${count}:${signature}`);
      const sizes = widths.map((value, i) => metrics(start + i, value));
      if (sizes.some(value => !value || value.minimum > height + .001)) return;
      let rowHeight = Math.max(...sizes.map(value => value.natural));
      // A very tall portrait may need its entire page. It still uses contain,
      // never cropping; a narrower natural-width candidate is also considered.
      if (rowHeight > height) {
        if (count !== 1) return;
        rowHeight = height;
      }
      const occupiedWidth = widths.reduce((n, value) => n + value, 0) + gx * (count - 1);
      let waste = Math.max(0, width - occupiedWidth) * rowHeight;
      for (let i = 0; i < count; i++) {
        const room = Math.max(1, rowHeight - sizes[i].letters);
        const scaleHeight = Math.min(room, sizes[i].artWidth / aspects[start + i]);
        waste += Math.max(0, widths[i] * room - scaleHeight * scaleHeight * aspects[start + i]);
      }
      const sharePenalty = count > 1 ? canonical.slice(start, start + count).reduce((n, beat, i) =>
        n + (wide(beat) && widths[i] < width * .55 ? .18 : 0), 0) : 0;
      options.push({ start, count, widths, heights: sizes.map(value => Math.min(height, value.natural)), height: rowHeight,
        score: waste / (width * height) * 8 + sharePenalty });
    };
    add(1, [width]);
    const full = metrics(start, width);
    // Keep a large opening, but permit a small width adjustment when that
    // brings the following row onto an otherwise half-empty first page.
    // Ordinary row scoring still prefers full width if it fits equally well.
    if (opening && start === 0 && full && full.natural <= height) {
      for (const share of [.97, .94, .9, .86]) add(1, [width * share]);
      rows.set(start, options); return options;
    }
    if (full && full.natural > height && full.minimum <= height) {
      // Find a portrait width that needs no internal letterboxing. This loop
      // has a fixed bound even for unusual imported image proportions.
      for (let step = 1; step <= 12; step++) {
        const smaller = width * (1 - step / 15), value = metrics(start, smaller);
        if (value && value.natural <= height && value.minimum <= height) { add(1, [smaller]); break; }
      }
    }
    for (const count of [2, 3]) {
      if (start + count > beats.length || count > limit) continue;
      const row = canonical.slice(start, start + count);
      if (row.some(beat => beat.sceneId !== row[0].sceneId) || row.slice(1).some(beat => beat.sceneTitle)) continue;
      // Three frames are only useful for balanced silent images. Dialogue
      // remains in one or two generous columns at its normal type size.
      if (count === 3 && (row.some(wide) || row.some(beat => beat.dialogue?.length || beat.thoughtImages) ||
          Math.max(...aspects.slice(start, start + count)) / Math.min(...aspects.slice(start, start + count)) > 1.25)) continue;
      const available = width - gx * (count - 1);
      if (available / count < (count === 2 ? 220 : 176)) continue;
      if (count === 3 && row.some((_, i) => (metrics(start + i, available / count)?.letters ?? Infinity) > .01)) continue;
      const ratios = aspects.slice(start, start + count), proportional = allocate(available, ratios);
      add(count, proportional);
      add(count, new Array(count).fill(available / count));
      if (count === 2) {
        const low = 220, span = available - low * 2;
        for (let step = 0; step <= 8; step++) {
          const first = low + span * step / 8;
          add(count, [first, available - first]);
        }
      }
      const sizes = proportional.map((value, i) => metrics(start + i, value));
      if (sizes.every(Boolean)) {
        // Lettering-heavy frames need extra width. One bounded refinement
        // balances total frame heights without stretching the pictures.
        const sum = ratios.reduce((n, value) => n + value, 0);
        const targetHeight = (available + sizes.reduce((n, value, i) => n + value.letters * ratios[i], 0)) / sum;
        const adjusted = ratios.map((ratio, i) => Math.max(1, ratio * (targetHeight - sizes[i].letters)));
        add(count, allocate(available, adjusted));
      }
    }
    // A tall portrait beside two shorter frames uses the same chronological
    // column convention as a comic page. Each picture retains its own height;
    // only the bounding group determines where the next group can begin.
    if (start + 3 <= beats.length && limit >= 3) {
      const trio = canonical.slice(start, start + 3), available = width - gx;
      if (available >= 440 && trio.every(beat => beat.sceneId === trio[0].sceneId) && !trio.slice(1).some(beat => beat.sceneTitle)) {
        for (const tallFirst of [true, false]) for (let step = 0; step <= 8; step++) {
          const leftWidth = 220 + (available - 440) * step / 8, rightWidth = available - leftWidth;
          const widths = tallFirst ? [leftWidth, rightWidth, rightWidth] : [leftWidth, leftWidth, rightWidth];
          const sizes = widths.map((value, i) => metrics(start + i, value));
          if (sizes.some(value => !value || value.minimum > height || value.natural > height)) continue;
          const [a, b, c] = sizes.map(value => value.natural);
          const groupHeight = tallFirst ? Math.max(a, b + gy + c) : Math.max(a + gy + b, c);
          if (groupHeight > height + .001) continue;
          const boxes = tallFirst
            ? [{ x: 0, y: 0, w: leftWidth, h: a }, { x: leftWidth + gx, y: 0, w: rightWidth, h: b }, { x: leftWidth + gx, y: b + gy, w: rightWidth, h: c }]
            : [{ x: 0, y: 0, w: leftWidth, h: a }, { x: 0, y: a + gy, w: leftWidth, h: b }, { x: leftWidth + gx, y: 0, w: rightWidth, h: c }];
          const used = boxes.reduce((sum, box) => sum + box.w * box.h, 0);
          const empty = Math.max(0, available * groupHeight - used - (tallFirst ? rightWidth : leftWidth) * gy);
          const sharePenalty = trio.reduce((n, beat, i) => n + (wide(beat) && widths[i] < width * .55 ? .18 : 0), 0);
          options.push({ start, count: 3, boxes, height: groupHeight, score: empty / (width * height) * 8 + sharePenalty,
            signature: tallFirst ? "tall-first" : "tall-last" });
        }
      }
    }
    rows.set(start, options);
    return options;
  }
  const solutions = new Array(beats.length + 1);
  solutions[beats.length] = { score: 0, pages: 0, next: null, rows: null };
  for (let start = beats.length - 1; start >= 0; start--) {
    const endLimit = Math.min(beats.length, start + limit);
    let best = null;
    function visit(index, chosen, used, rowScore) {
      if (chosen.length && solutions[index]) {
        const blank = Math.max(0, 1 - used / height), count = index - start;
        const loneReply = count === 1 && !wide(canonical[start]) && beats.length > 1 ? 1 : 0;
        const isolatedOpening = opening && start === 0 && count === 1 && used < height * .7 && beats.length > 1 ? 2 : 0;
        const repeated = chosen.length > 2 && chosen.every(row => row.count === chosen[0].count) ? .12 : 0;
        const openingBonus = opening && start === 0 && chosen[0].count === 1 ? -.08 : 0;
        const score = 2 + blank * blank * 6 + rowScore + loneReply + isolatedOpening + repeated + openingBonus + solutions[index].score;
        const pages = 1 + solutions[index].pages;
        if (!best || score < best.score - .000001 || Math.abs(score - best.score) < .000001 && pages < best.pages)
          best = { score, pages, next: index, rows: chosen };
      }
      if (index >= endLimit) return;
      for (const row of rowOptions(index)) {
        if (index + row.count > endLimit) continue;
        const nextHeight = used + (chosen.length ? gy : 0) + row.height;
        if (nextHeight <= height + .001) visit(index + row.count, [...chosen, row], nextHeight, rowScore + row.score);
      }
    }
    visit(start, [], 0, 0);
    solutions[start] = best;
  }
  if (!solutions[0]) return null;
  const result = [];
  for (let start = 0; start < beats.length;) {
    const solution = solutions[start], cells = [];
    let y = top;
    for (const row of solution.rows) {
      if (row.boxes) {
        row.boxes.forEach((box, i) => cells.push({ beat: beats[row.start + i],
          pts: rect(side + (rtl ? width - box.x - box.w : box.x), y + box.y, box.w, box.h) }));
        y += row.height + gy;
        continue;
      }
      const rowWidth = row.widths.reduce((n, value) => n + value, 0) + gx * (row.count - 1);
      let x = side + (width - rowWidth) / 2 + (rtl ? rowWidth : 0);
      row.widths.forEach((panelWidth, i) => {
        if (rtl) x -= panelWidth;
        // A short landscape panel must not acquire a tall grey strip just
        // because its portrait neighbour needs more height.
        cells.push({ beat: beats[row.start + i], pts: rect(x, y, panelWidth, row.heights[i]) });
        x += rtl ? -gx : panelWidth + gx;
      });
      y += row.height + gy;
    }
    result.push({ cells, beats: beats.slice(start, solution.next), splash: false, compact: true,
      signature: solution.rows.map(row => row.signature || row.count).join("-") });
    start = solution.next;
  }
  return result;
}
