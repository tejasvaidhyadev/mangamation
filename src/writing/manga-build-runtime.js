/** Build timing reports elapsed work, never a guessed completion percentage. */
export function formatBuildElapsed(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function mangaBuildProgress(run, now = Date.now()) {
  const phase = run.abort.signal.aborted ? "stopping" : run.phase;
  const phaseLabel = ({ preparing: "Preparing references", generating: "Generating", saving: "Saving", stopping: "Stopping…" })[phase] || "Preparing references";
  const elapsedMs = Math.max(0, now - run.startedAt), phaseElapsedMs = Math.max(0, now - run.phaseStartedAt);
  const current = Math.min(run.done + 1, run.total);
  return { running: true, phase, phaseLabel, elapsedMs, phaseElapsedMs,
    current, total: run.total, completed: run.done, pending: Math.max(0, run.total - run.done),
    message: `${phaseLabel}${run.total ? ` · image ${current} of ${run.total}` : ""}${run.label ? ` · ${run.label}` : ""}`,
    timing: `${formatBuildElapsed(elapsedMs)} elapsed · ${formatBuildElapsed(phaseElapsedMs)} in this step · ${run.done} of ${run.total} saved` };
}

/** Some browser image decoders cannot abort. Stop waiting without ever applying
 * their late result; keep a rejection handler attached to the abandoned work. */
export function awaitBuildStep(work, signal) {
  const promise = Promise.resolve(work);
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason || new DOMException("Build stopped.", "AbortError"));
    if (signal.aborted) { promise.catch(() => {}); aborted(); return; }
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
  });
}

/** Allow the progress state and Stop control to paint before local work. */
export const yieldBuildStep = signal => awaitBuildStep(new Promise(resolve => setTimeout(resolve, 0)), signal);

/** Exact SVG reuse only: no source fingerprints or uploaded image bytes change.
 * Bound both entry count and encoded character storage for this tab's lifetime. */
export function createReferenceRasterCache({ maxEntries = 8, maxCharacters = 8_000_000 } = {}) {
  const entries = new Map();
  let characters = 0;
  return async (svg, rasterize, signal) => {
    signal?.throwIfAborted();
    const cached = entries.get(svg);
    if (cached && cached.rasterize === rasterize) {
      entries.delete(svg); entries.set(svg, cached);
      return cached.data;
    }
    const data = await awaitBuildStep(Promise.resolve().then(() => {
      signal?.throwIfAborted();
      return rasterize(svg);
    }), signal);
    signal?.throwIfAborted();
    const size = svg.length + (typeof data === "string" ? data.length : maxCharacters + 1);
    if (size <= maxCharacters && maxEntries > 0) {
      if (cached) { characters -= cached.size; entries.delete(svg); }
      while (entries.size && (entries.size >= maxEntries || characters + size > maxCharacters)) {
        const oldest = entries.keys().next().value;
        characters -= entries.get(oldest).size; entries.delete(oldest);
      }
      entries.set(svg, { data, size, rasterize }); characters += size;
    }
    return data;
  };
}
