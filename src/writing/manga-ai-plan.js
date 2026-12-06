// Generation scopes and exact image requests, shared by Build and its inspector.
// Generated mode shows an unfinished placeholder where art is missing; saved
// artwork remains available and provenance marks outdated images for rebuilding.
// Scene panels and the separate book cover share the four-reference limit.

import { characterReferenceFor } from "./manga-render.js";
import { sceneBoardText, sceneSettingText } from "./scene-board-context.js";
import { sketchLabels } from "./sketch-labels.js";
import { resolveSceneReferences } from "./scene-references.js";

/** Seconds one panel usually takes at each quality, for the estimate in the sheet. */
export const SECONDS_PER_PANEL = { low: 20, medium: 40, high: 75 };

/** The panels each scope draws: "missing" (the default), "scene" (all of one scene) or "all". */
export function drawQueue(plan, scope = "missing", sceneId = null) {
  if (scope === "all") return plan;
  if (scope === "cover") return plan.filter(x => x.kind === "cover");
  if (scope === "scene") return plan.filter((x) => x.kind !== "cover" && x.sceneId === sceneId);
  return plan.filter((x) => !x.hasArt || x.outdated);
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
export function drawSummary(n, quality, photos = 0, covers = 0) {
  const sent = photos ? ` · includes ${photos} background photo${photos === 1 ? "" : "s"}` : "";
  if (covers) return `Draw ${n} image${n === 1 ? "" : "s"} (${covers} cover${n > covers ? ` + ${n - covers} panel${n - covers === 1 ? "" : "s"}` : ""})${sent} · billed to your OpenAI account · ${drawEstimate(n, quality)}`;
  return `Draw ${n} panel${n === 1 ? "" : "s"}${sent} · billed to your OpenAI account · ${drawEstimate(n, quality)}`;
}

// ---------------------------------------------------------------- one request, for drawing and for showing it

/** Panels drawn tight on a person or hands: the place stays soft behind them. */
export const SOFT_BACKGROUND = new Set(["close", "hands"]);
/** The most reference images the image service accepts in one request. */
export const MAX_REFERENCES = 4;
export const MAX_IMAGE_PROMPT = 8000;
const MANGA_REFERENCE_STYLE = "Reference rendering: every supplied image provides subject information, not the final rendering style. Redraw all people, faces, clothing, objects and environments as hand-inked Japanese manga with expressive drawn features, clean contour lines, hatching, solid blacks and screentones. Preserve recognizable identity and authored details while translating photographic textures into drawn shapes. Never return a grayscale photograph, photorealistic portrait, live-action still, photo collage, pasted photo face or camera-rendered skin.";

function settingPriority(project, scene, { cover = false } = {}) {
  if (!scene) return "";
  const custom = scene.settingDescription?.trim() || resolveSceneReferences(project, scene).setting;
  if (custom) return `Setting precedence: the assigned setting image and explicit setting description define this location (${sceneSettingText(project, scene)}). Use the setting image for its layout and landmarks and the description for authored details; these override inferred or generic location names. Visual notes add relevant detail within this setting, rather than replacing it because they mention another location.`;
  if (scene.settingLocked) return `Setting precedence: the author locked this scene to ${sceneSettingText(project, scene)}. Keep that setting; incidental location words in narration or visual notes must not replace it. Apply relevant lighting, objects and staging within the locked setting.`;
  return `Setting precedence: there is no locked setting, custom setting description or assigned setting image. An explicit location in the ${cover ? "opening scene's" : "current scene's"} complete visual notes is authoritative over automatically inferred or generic location names in the Shot and Setting above; those names are fallback guesses. Use the authored location for this ${cover ? "cover" : "moment"}, preserving its relevant landmarks. A mention of a prop, doorway or nearby room must not replace the authored place with a generic interior. Notes for other moments or later scenes do not move this ${cover ? "cover" : "panel"} to those locations.`;
}

function visualNotes(scene) {
  return typeof scene?.notes === "string" && scene.notes.trim() ? scene.notes : "";
}

/** A scene's background photo, chosen with "Use as background": { imageId, caption, data } or null. */
export function backgroundPhoto(project, scene) {
  const setting = resolveSceneReferences(project, scene).setting;
  const image = setting?.imageId && scene?.board?.images?.find(item => item.id === setting.imageId);
  return setting ? { imageId: setting.imageId || null, caption: image?.caption || scene?.settingDescription || "", data: setting.data } : null;
}

/**
 * Exactly what drawing this plan item sends: { prompt, size, references }, each
 * References are prioritized as background photo, main character design, scene
 * sketch, and other board images. Card text and captions can also guide the shot.
 */
export function aiRequestFor(project, plan, item, { sketch = null } = {}) {
  if (item.kind === "cover") return coverRequestFor(project, plan, item);
  const scene = project.scenes.find((s) => s.id === item.sceneId);
  const name = (id) => project.personas.find((p) => p.id === id)?.name || "the main character";
  const references = [], omittedReferences = [];
  const resolved = resolveSceneReferences(project, scene);
  const photo = backgroundPhoto(project, scene);
  let prompt = item.prompt;
  prompt += `\n${MANGA_REFERENCE_STYLE}`;
  const addReference = (role, label, data, instruction, limit = MAX_REFERENCES) => {
    if (!data) return;
    const previous = references.findIndex(ref => ref.data === data);
    if (previous >= 0) {
      // One uploaded drawing can deliberately describe more than one subject.
      // Preserve both assignments while sending its bytes only once.
      if (role !== "scene" && !references[previous].label.includes(label)) {
        references[previous].label += ` / ${label}`;
        prompt += `\nImage ${previous + 1} ${instruction}`;
      }
      return;
    }
    if (references.length >= limit) {
      if (!omittedReferences.some(ref => ref.data === data)) omittedReferences.push({
        role, label, data, required: role !== "scene",
        reason: `The panel can send at most ${MAX_REFERENCES} images, including its staging guide.`,
      });
      return;
    }
    references.push({ role, label, data });
    prompt += `\nImage ${references.length} ${instruction}`;
  };
  if (photo) {
    const soft = SOFT_BACKGROUND.has(item.kind);
    addReference("background", "Background photo", photo.data,
      `is a photo of this scene's setting. Use it as the place: keep its layout, landmarks and light, but redraw it completely as black-and-white manga ink and screentone, never as a photo${soft ? `. This panel is ${item.kind === "hands" ? "a close-up of hands" : "a close-up"}: keep the place soft and out of focus behind ${item.kind === "hands" ? "the hands" : "the character"}` : ""}. This image takes priority over default location names in the scene text.`);
  }
  // Every visible character gets the same identity lookup, including inherited
  // drawings and usable face panels. The guide reserves one of four image slots.
  for (const personaId of item.cast || []) {
    const design = characterReferenceFor(project, plan, item, personaId);
    addReference("character", `Design of ${name(personaId)}`, design,
      `shows the design of ${name(personaId)}: keep their face, hair, age, clothing and proportions the same. This image is authoritative for appearance; conflicting written appearance defaults must not replace it. Use it for identity, not its background. If it is a photograph, reinterpret the recognizable person as drawn manga; do not reproduce photographic skin, lighting or texture.`, MAX_REFERENCES - (sketch ? 1 : 0));
  }
  const hasLabels = sketchLabels(scene).length > 0;
  addReference("sketch", "Scene staging and sketch", sketch,
    "is the author's staging and freehand scene sketch guide. Follow named character positions and depth; redraw the sketch strokes as finished manga art. Do not copy labels, circles or guide styling." +
    (hasLabels ? " Numbered markers match the sketch descriptions below. Do not draw the markers or labels in the final art." : ""));
  for (const image of scene?.board?.images || []) {
    const assignment = resolved.assignments.find(entry => entry.imageId === image.id);
    const person = assignment?.kind === "persona" ? assignment.personaId : image.link?.kind === "persona" ? image.link.id : null;
    if (image.referenceOnly === true || assignment?.kind === "ambiguous" || (assignment?.kind === "reference" && assignment.personaId) || (person && !item.cast.includes(person))) continue;
    // Preserve ordinary scene references, but never turn an ambiguous drawing
    // into an accidental character assignment.
    const label = person ? `Reference for ${name(person)}` : "Scene reference";
    addReference("scene", label, project.assets?.[image.asset]?.data,
      person ? `is a visual reference for ${name(person)}.` : "is a visual reference for this scene. Use the details that fit the current panel.");
  }
  if (scene?.settingDescription?.trim()) prompt += `\nSetting description: ${scene.settingDescription.trim()}`;
  prompt += `\n${settingPriority(project, scene)}`;
  const notes = visualNotes(scene);
  if (notes) prompt += "\nComplete scene visual notes (authored guidance, not extra story events):\n" + notes +
    "\nUse the details relevant to the current Shot and Moment only. If these notes describe a sequence of camera views or actions, choose the matching view; do not combine the sequence into a collage, repeat the whole sequence in each panel, or add another story event. Preserve the selected setting precedence above.";
  if (scene?.settingLocked && scene.background === "blank" && !photo && references.length) {
    prompt += hasLabels
      ? "\nUse the author's labelled sketches and keep the rest of the backdrop simple."
      : "\nKeep the backdrop blank. Use attached images for characters, objects or composition only.";
  }
  const text = sceneBoardText(project, scene);
  const heading = "\nScene board context (use the details relevant to this shot):\n";
  if (text) prompt += heading + text;
  // The inspector retains every authored detail and reference instruction.
  // Generation must block over-budget requests rather than silently deleting them.
  const promptOverflow = prompt.length > MAX_IMAGE_PROMPT ? { characters: prompt.length, limit: MAX_IMAGE_PROMPT } : null;
  return { prompt, size: item.size, references, omittedReferences, promptOverflow };
}

/** Covers use identity drawings from the story, not a single scene's pose guide. */
function coverRequestFor(project, plan, item) {
  const scenes = (item.referenceSceneIds || []).map(id => project.scenes.find(scene => scene.id === id)).filter(Boolean);
  const resolved = scenes.map(scene => ({ scene, refs: resolveSceneReferences(project, scene) }));
  const references = [], omittedReferences = [];
  let prompt = item.prompt;
  prompt += `\n${MANGA_REFERENCE_STYLE}`;
  const add = (role, label, data, instruction, required) => {
    if (!data) return;
    const existing = references.findIndex(ref => ref.data === data);
    if (existing >= 0) {
      references[existing].label += ` / ${label}`;
      prompt += `\nImage ${existing + 1} ${instruction}`;
      return;
    }
    if (references.length >= MAX_REFERENCES) {
      omittedReferences.push({ role, label, data, required, reason: "The cover can send at most four images; character identities take priority." });
      return;
    }
    references.push({ role, label, data });
    prompt += `\nImage ${references.length} ${instruction}`;
  };
  for (const personaId of item.cast) {
    const person = project.personas.find(value => value.id === personaId);
    const data = characterReferenceFor(project, plan, item, personaId);
    add("character", `Design of ${person?.name || personaId}`, data,
      `shows ${person?.name || personaId}. Keep this character's face, hair, age, clothing and proportions consistent. This image is authoritative for appearance; conflicting written appearance defaults must not replace it. Use only their identity from this image, not the panel composition, background, lettering or other people. If it is a photograph, reinterpret the recognizable person as drawn manga; do not reproduce photographic skin, lighting or texture.`, true);
  }
  const setting = resolved[0]?.refs.setting;
  add("background", "Opening setting", setting?.data,
    "shows the opening setting. Redraw its atmosphere and landmarks in manga ink as the cover background; preserve the character designs from their own reference images.", false);
  if (scenes[0]) prompt += `\nOpening ${settingPriority(project, scenes[0], { cover: true })}`;
  const notes = scenes.filter(scene => visualNotes(scene)).map(scene => `${scene.title || scene.id}:\n${visualNotes(scene)}`);
  if (notes.length) prompt += "\nComplete story visual notes (scene-specific context for the cover):\n" + notes.join("\n\n") +
    "\nUse these notes for consistent designs, relevant visual motifs and atmosphere in one cover composition. The opening setting remains authoritative. Later locations and camera/action sequences are context, not a request for a collage, sequential panels, or every event at once. Draw no text from these notes.";
  const promptOverflow = prompt.length > MAX_IMAGE_PROMPT ? { characters: prompt.length, limit: MAX_IMAGE_PROMPT } : null;
  return { prompt, size: item.size, references, omittedReferences, promptOverflow };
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
    const s = project.scenes.find((q) => q.id === (x.kind === "cover" ? x.referenceSceneIds?.[0] : x.sceneId));
    if (backgroundPhoto(project, s)) ids.add(s.id);
  }
  return ids.size;
}
