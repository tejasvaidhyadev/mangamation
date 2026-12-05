// What "✦ Draw with AI" would do, worked out from artPlan() without the DOM, so the
// button, the sheet and the tests agree. A panel's AI art is stored under a key made
// from its kind, text, dialogue and cast: when the text changes the key changes, the
// panel falls back to the built-in drawing and counts as missing again (its old
// picture stays in the project). Which missing panel "used to" have art cannot be
// told reliably, so there is one count: panels without AI art.

/** Seconds one panel usually takes at each quality, for the estimate in the sheet. */
export const SECONDS_PER_PANEL = { low: 20, medium: 40, high: 75 };

/** The panels each scope draws: "missing" (the default), "scene" (all of one scene) or "all". */
export function drawQueue(plan, scope = "missing", sceneId = null) {
  if (scope === "all") return plan;
  if (scope === "scene") return plan.filter((x) => x.sceneId === sceneId);
  return plan.filter((x) => !x.hasArt);
}

/** "about 3 min" for n panels at this quality ("under a minute" for short runs). */
export function drawEstimate(n, quality = "medium") {
  const seconds = n * (SECONDS_PER_PANEL[quality] || SECONDS_PER_PANEL.medium);
  return seconds < 60 ? "under a minute" : `about ${Math.round(seconds / 60)} min`;
}

/**
 * The toolbar button's state for this plan:
 * { label, missing, total, disabled, title }. Disabled only when there is nothing
 * to draw (every panel has AI art, or there are no panels yet).
 */
export function drawButton(plan) {
  const total = plan.length;
  const missing = drawQueue(plan).length;
  if (!total)
    return { label: "✦ Draw with AI", missing, total, disabled: true, title: "Write a scene first: there are no panels to draw yet." };
  if (!missing)
    return { label: "✦ Drawn with AI", missing, total, disabled: true, title: `All ${total} panels have AI art. Tap a panel to redraw it or go back to the built-in drawing; when you change a panel’s text it can be drawn again.` };
  return { label: `✦ Draw with AI (${missing})`, missing, total, disabled: false, title: `Draw the ${missing} panel${missing === 1 ? "" : "s"} without AI art with an image model (your OpenAI key, billed to your account).` };
}

/** The sheet's one-line summary. */
export function drawSummary(n, quality) {
  return `Draw ${n} panel${n === 1 ? "" : "s"} · billed to your OpenAI account · ${drawEstimate(n, quality)}`;
}
