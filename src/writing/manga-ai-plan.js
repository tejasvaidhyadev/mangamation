// What "✦ Draw with AI" would do, worked out from artPlan() without the DOM, so the
// button, the sheet and the tests agree. A panel's AI art is stored under a key made
// from its kind, text, dialogue and cast: when the text changes the key changes, the
// panel falls back to the built-in drawing and counts as missing again (its old
// picture stays in the project). Which missing panel "used to" have art cannot be
// told reliably, so there is one count: panels without AI art.

import { referenceFor } from "./manga-render.js";
import { sceneBoardText } from "./scene-board-context.js";
import { sketchLabels } from "./sketch-labels.js";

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

/** The sheet's one-line summary; photos = background photos that go along (input cost, sent to OpenAI). */
export function drawSummary(n, quality, photos = 0) {
  const sent = photos ? ` · includes ${photos} background photo${photos === 1 ? "" : "s"}` : "";
  return `Draw ${n} panel${n === 1 ? "" : "s"}${sent} · billed to your OpenAI account · ${drawEstimate(n, quality)}`;
}

// ---------------------------------------------------------------- one request, for drawing and for showing it

/** Panels drawn tight on a person or hands: the place stays soft behind them. */
export const SOFT_BACKGROUND = new Set(["close", "hands"]);
/** The most reference images the image service accepts in one request. */
export const MAX_REFERENCES = 4;

/** A scene's background photo, chosen with "Use as background": { imageId, caption, data } or null. */
export function backgroundPhoto(project, scene) {
  const id = scene?.backgroundImage;
  const img = id && (scene.board?.images || []).find((i) => i.id === id);
  const data = img && project.assets?.[img.asset]?.data;
  return data ? { imageId: id, caption: img.caption || "", data } : null;
}

/**
 * Exactly what drawing this plan item sends: { prompt, size, references }, each
 * References are prioritized as background photo, main character design, scene
 * sketch, and other board images. Card text and captions can also guide the shot.
 */
export function aiRequestFor(project, plan, item, { sketch = null } = {}) {
  const scene = project.scenes.find((s) => s.id === item.sceneId);
  const name = (id) => project.personas.find((p) => p.id === id)?.name || "the main character";
  const references = [];
  const photo = backgroundPhoto(project, scene);
  if (photo) references.push({ role: "background", label: "Background photo", data: photo.data });
  const design = referenceFor(project, plan, item);
  if (design) references.push({ role: "character", label: `Design of ${name(item.main)}`, data: design });
  let prompt = item.prompt;
  if (photo) {
    const soft = SOFT_BACKGROUND.has(item.kind);
    const lines = [
      `Image 1 is a photo of this scene's setting. Use it as the place: keep its layout, landmarks and light, but redraw it completely as black-and-white manga ink and screentone, never as a photo${soft ? `. This panel is ${item.kind === "hands" ? "a close-up of hands" : "a close-up"}: keep the place soft and out of focus behind ${item.kind === "hands" ? "the hands" : "the character"}` : ""}.`,
    ];
    if (design) lines.push(`Image 2 shows the design of ${name(item.main)}: keep their face, hair and clothes the same.`);
    prompt = `${prompt}\n${lines.join("\n")}`;
  }
  const addReference = (role, label, data, instruction) => {
    if (!data || references.length >= MAX_REFERENCES || references.some((r) => r.data === data)) return;
    if (!photo && design && references.length === 1) {
      prompt += `\nImage 1 shows the design of ${name(item.main)}: keep their face, hair and clothes the same.`;
    }
    references.push({ role, label, data });
    prompt += `\nImage ${references.length} ${instruction}`;
  };
  const hasLabels = sketchLabels(scene).length > 0;
  addReference("sketch", "Scene sketch", sketch,
    "is the author's freehand scene sketch. Use it as a visual guide and redraw its strokes as finished manga art." +
    (hasLabels ? " Numbered markers match the sketch descriptions below. Do not draw the markers or labels in the final art." : ""));
  for (const image of scene?.board?.images || []) {
    const person = image.link?.kind === "persona" ? image.link.id : null;
    if (person && !item.cast.includes(person)) continue;
    const label = person ? `Reference for ${name(person)}` : "Scene reference";
    addReference("scene", label, project.assets?.[image.asset]?.data,
      person ? `is a visual reference for ${name(person)}.` : "is a visual reference for this scene. Use the details that fit the current panel.");
  }
  if (scene?.settingLocked && scene.background === "blank" && !photo && references.length) {
    prompt += hasLabels
      ? "\nUse the author's labelled sketches and keep the rest of the backdrop simple."
      : "\nKeep the backdrop blank. Use attached images for characters, objects or composition only.";
  }
  const text = sceneBoardText(project, scene);
  const heading = "\nScene board context (use the details relevant to this shot):\n";
  const remaining = 8000 - prompt.length - heading.length;
  if (text && remaining > 0) prompt += heading + text.slice(0, remaining);
  return { prompt: prompt.slice(0, 8000), size: item.size, references };
}

/**
 * The body for the image service. With one character design and no photo it is
 * the old { reference } form, unchanged; with a background photo, { references }.
 */
export function serviceBody(request, { model, quality } = {}) {
  const body = { prompt: request.prompt, model, size: request.size, quality };
  const refs = request.references || [];
  if (refs.length === 1 && refs[0].role === "character") body.reference = refs[0].data;
  else if (refs.length) body.references = refs.map((r) => r.data);
  return body;
}

/** How many different background photos the queued panels would send. */
export function photosIn(project, queue) {
  const ids = new Set();
  for (const x of queue) {
    const s = project.scenes.find((q) => q.id === x.sceneId);
    if (backgroundPhoto(project, s)) ids.add(s.id);
  }
  return ids.size;
}
