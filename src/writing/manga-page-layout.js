// Measured comic-page reflow. Panel order and authored content are immutable;
// only adjacent panels may share a row. Lettering is measured before choosing
// a composition, so one long balloon does not turn the whole book into a strip.
import { imageAspect } from "./image-aspect.js";
import { intentPause } from "./manga-intent.js";

const wide = beat => beat.explicitWide || ["establish", "setting", "away", "action", "reveal"].includes(beat.kind);
const detail = beat => ["close", "hands"].includes(beat.kind);
const importance = beat => (beat.kind === "reveal" ? 1.9 : wide(beat) ? 1.55 : beat.sceneTitle ? 1.35 : detail(beat) ? .85 : 1.1) * intentPause(beat);
const preferredAspect = beat => imageAspect(beat.artwork) || (wide(beat) ? 1.65 : beat.kind === "close" ? .85 : beat.kind === "hands" ? 1.25 : 1.2);
const rect = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];

/** Return safe pages for a short consecutive run (at most one nominal page).
 * measure(beat, width) reserves actual lettering plus protected art space.
 * lettering(beat, width, height) reports the final letter-lane height. */
export function reflowComicPage(beats, { page, rtl, measure, lettering, opening = false } = {}) {
  const { w, h, side, top, bottom, gx, gy } = page;
  const width = w - side * 2, height = h - top - bottom;
  const aspects = new Map(beats.map(beat => [beat, preferredAspect(beat)]));
  const measurements = new Map();
  function minimum(beat, panelWidth) {
    const key = `${beats.indexOf(beat)}:${panelWidth.toFixed(3)}`;
    if (!measurements.has(key)) measurements.set(key, Math.max(160, measure(beat, panelWidth)));
    return measurements.get(key);
  }
  function options(start) {
    const first = beats[start], result = [];
    const add = fractions => {
      const cells = beats.slice(start, start + fractions.length);
      if (cells.length !== fractions.length) return;
      // A new scene gets its own horizontal entry point.
      if (cells.some(beat => beat.sceneId !== first.sceneId) || cells.slice(1).some(beat => beat.sceneTitle)) return;
      const widths = fractions.map(fraction => (width - gx * (cells.length - 1)) * fraction);
      const min = Math.max(...cells.map((beat, i) => minimum(beat, widths[i])));
      if (min > height) return;
      result.push({ cells, widths, minimum: min, weight: Math.max(...cells.map(importance)) });
    };
    add([1]);
    // The opening image establishes the page; reactions can share later rows.
    if (!(opening && start === 0)) {
      add([.5, .5]); add([.6, .4]); add([.4, .6]);
      const trio = beats.slice(start, start + 3);
      if (trio.length === 3 && trio.every(beat => detail(beat) && !wide(beat))) add([1 / 3, 1 / 3, 1 / 3]);
    }
    return result;
  }
  const rowOptions = beats.map((_, index) => options(index));
  const compositionCache = new Map();
  function compose(rows, start, end) {
    const available = height - gy * (rows.length - 1);
    const required = rows.reduce((sum, row) => sum + row.minimum, 0);
    if (required > available + .001) return null;
    const extra = available - required;
    const weights = rows.map((row, index) => row.weight * (opening && start === 0 && index === 0 ? 1.8 : 1));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    const cells = [];
    let y = top, score = 0;
    rows.forEach((row, index) => {
      const rowHeight = row.minimum + extra * weights[index] / totalWeight;
      let x = rtl ? w - side : side;
      row.cells.forEach((beat, i) => {
        const cellWidth = row.widths[i];
        if (rtl) x -= cellWidth;
        cells.push({ beat, pts: rect(x, y, cellWidth, rowHeight) });
        const artHeight = rowHeight - lettering(beat, cellWidth, rowHeight);
        score += Math.abs(Math.log((cellWidth / Math.max(1, artHeight)) / aspects.get(beat)));
        // Wide establishing/action shots should not become narrow slivers.
        if (wide(beat) && row.cells.length > 1) score += .8;
        x += rtl ? -gx : cellWidth + gx;
      });
      y += rowHeight + gy;
    });
    const signature = rows.map(row => row.cells.length).join("-");
    // Prefer a visual hierarchy over three or more identical horizontal strips.
    if (rows.length >= 3 && rows.every(row => row.cells.length === 1)) score += 1.4;
    if (new Set(rows.map(row => row.cells.length)).size > 1) score -= .45;
    // Do not strand an ordinary reply on its own page just because its face
    // would fit a tall frame. Reserve that pause for a deliberate big moment.
    if (end - start === 1 && beats.length > 1 && !wide(beats[start])) score += 3;
    return { cells, beats: beats.slice(start, end), splash: false, signature, score };
  }
  function bestComposition(start, end) {
    const key = `${start}:${end}`;
    if (compositionCache.has(key)) return compositionCache.get(key);
    let best = null;
    function visit(index, rows, used) {
      if (index === end) {
        const candidate = compose(rows, start, end);
        if (candidate && (!best || candidate.score < best.score)) best = candidate;
        return;
      }
      for (const row of rowOptions[index]) {
        const next = index + row.cells.length;
        const needed = used + (rows.length ? gy : 0) + row.minimum;
        if (next <= end && needed <= height + .001) visit(next, [...rows, row], needed);
      }
    }
    visit(start, [], 0);
    compositionCache.set(key, best);
    return best;
  }
  // Try all page breaks within this short run. Fewer pages wins, then fit and
  // rhythm; never add/drop/duplicate a beat to obtain a prettier arrangement.
  const solutions = new Map([[beats.length, { pages: [], score: 0 }]]);
  for (let start = beats.length - 1; start >= 0; start--) {
    let best = null;
    for (let end = start + 1; end <= beats.length; end++) {
      const composition = bestComposition(start, end), tail = solutions.get(end);
      if (!composition || !tail) continue;
      const repeat = tail.pages[0]?.signature === composition.signature ? .5 : 0;
      const candidate = { pages: [composition, ...tail.pages], score: composition.score + tail.score + repeat };
      if (!best || candidate.pages.length < best.pages.length ||
        candidate.pages.length === best.pages.length && candidate.score < best.score) best = candidate;
    }
    if (best) solutions.set(start, best);
  }
  return solutions.get(0)?.pages || null;
}
