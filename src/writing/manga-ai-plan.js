// Generation scopes and exact image requests, shared by Build and its inspector.
// Generated mode shows an unfinished placeholder where art is missing; saved
// artwork remains available and provenance marks outdated images for rebuilding.
// Panels and the cover share four author references; panels add a staging guide.

import { MAX_AUTHOR_REFERENCES, MAX_STAGING_GUIDES, MAX_REQUEST_IMAGES } from "../ai/image-limits.js";
import { consolidatedCharacterReferences } from "./manga-reference-consolidation.js";
import { sceneBoardText, sceneSettingText } from "./scene-board-context.js";
import { sketchLabels } from "./sketch-labels.js";
import { resolveSceneReferences, sceneReferenceIssues, boardOnlyImage } from "./scene-references.js";
import { assignedCharacterReference, inheritedCharacterReferenceIssue } from "./identity-references.js";
import { isNonhumanPersona, NONHUMAN_FORM } from "./character-form.js";

/** Seconds one panel usually takes at each quality, for the estimate in the sheet. */
export const SECONDS_PER_PANEL = { low: 20, medium: 40, high: 75 };

/** The panels each scope draws: "missing" (the default), "scene" (all of one scene) or "all". */
export function drawQueue(plan, scope = "missing", sceneId = null) {
  if (scope === "all") return plan;
  if (scope === "cover") return plan.filter(x => x.kind === "cover");
  if (scope === "scene") return plan.filter((x) => x.kind !== "cover" && x.sceneId === sceneId);
  return plan.filter((x) => !x.hasArt || x.outdated || x.needsFit);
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
/** Author references only; the automatic guide has its own transport slot. */
export const MAX_REFERENCES = MAX_AUTHOR_REFERENCES;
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

function referenceCaption(project, reference) {
  const scene = project.scenes.find(value => value.id === reference?.sceneId);
  return scene?.board?.images?.find(image => image.id === reference.imageId && image.referenceOnly !== true)?.caption?.trim() || "";
}

function relevantBoardImages(project, scene, cast, resolved) {
  return (scene?.board?.images || []).flatMap(image => {
    const assignment = resolved.assignments.find(entry => entry.imageId === image.id);
    const person = assignment?.kind === "setting" ? null : assignment?.personaId || (image.link?.kind === "persona" ? image.link.id : null);
    if (boardOnlyImage(scene, image) || assignment?.kind === "ambiguous" || (person && !cast.includes(person))) return [];
    if (assignment?.kind === "reference" && person &&
        resolved.characters.find(reference => reference.personaId === person)?.data !== assignment.data) return [];
    if (assignment?.kind === "reference" && assignment.subjectKind === "setting" && resolved.setting?.data !== assignment.data) return [];
    return [{ image, person }];
  });
}

// Numbered image instructions and captions share the exact payload order.
// Duplicate bytes retain every distinct subject/caption without using extra slots.
function referenceList(reason) {
  const references = [], omittedReferences = [], labels = new Map(), captions = new Set();
  let instructions = "";
  const add = (role, label, data, instruction, required = true) => {
    if (!data) return;
    const previous = references.findIndex(reference => reference.data === data);
    if (previous >= 0) {
      if (role !== "scene" && !labels.get(data).has(label)) {
        labels.get(data).add(label);
        references[previous].label += ` / ${label}`;
        instructions += `\nImage ${previous + 1} ${instruction}`;
      }
      return;
    }
    const guides = references.filter(reference => reference.role === "sketch").length;
    const full = role === "sketch"
      ? guides >= MAX_STAGING_GUIDES
      : references.length - guides >= MAX_AUTHOR_REFERENCES;
    if (full || references.length >= MAX_REQUEST_IMAGES) {
      const omitted = omittedReferences.find(reference => reference.data === data);
      if (omitted) {
        if (role !== "scene" && !omitted.label.split(" / ").includes(label)) omitted.label += ` / ${label}`;
        omitted.required ||= required;
      } else omittedReferences.push({ role, label, data, required, reason });
      return;
    }
    references.push({ role, label, data }); labels.set(data, new Set([label]));
    instructions += `\nImage ${references.length} ${instruction}`;
  };
  const caption = (data, value) => {
    const text = value?.trim(), index = references.findIndex(reference => reference.data === data);
    if (!text || index < 0) return;
    const key = JSON.stringify([index, text]);
    if (captions.has(key)) return;
    captions.add(key);
    instructions += `\nImage ${index + 1} author's description: ${JSON.stringify(text)}. Use this description only for this image; do not draw its text.`;
  };
  return { references, omittedReferences, add, caption, text: () => instructions };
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
  const list = referenceList(`The panel can send at most ${MAX_AUTHOR_REFERENCES} author references, plus its automatic staging guide.`);
  const { references, omittedReferences, add: addReference } = list;
  const resolved = resolveSceneReferences(project, scene);
  const photo = backgroundPhoto(project, scene);
  const referenceCast = [...new Set([...(item.cast || []), ...(item.supportingCast || [])])];
  const boardImages = relevantBoardImages(project, scene, referenceCast, resolved);
  const designs = consolidatedCharacterReferences(project, plan, { ...item, cast: referenceCast }, {
    limit: MAX_AUTHOR_REFERENCES,
    fixed: [photo?.data, ...boardImages.map(({ image }) => project.assets?.[image.asset]?.data)],
  });
  const referenceIssues = sceneReferenceIssues(project, scene, referenceCast);
  let prompt = item.prompt;
  if (item.supportingCast?.length) {
    prompt += "\nSupporting participants in this panel's action: preserve their identity wherever the action shows them, even partially. Keep the specified close-up and focal subject; these references do not require a wider shot or extra people.";
    for (const id of item.supportingCast) {
      const person = project.personas.find(value => value.id === id);
      if (person) prompt += `\n- ${person.name}: ${(person.description || "").trim()}`;
    }
  }
  prompt += `\n${MANGA_REFERENCE_STYLE}`;
  if (photo) {
    const soft = SOFT_BACKGROUND.has(item.kind);
    addReference("background", "Background photo", photo.data,
      `is a photo of this scene's setting. Use it as the place: keep its layout, landmarks and light, but redraw it completely as black-and-white manga ink and screentone, never as a photo${soft ? `. This panel is ${item.kind === "hands" ? "a close-up of hands" : "a close-up"}: keep the place soft and out of focus behind ${item.kind === "hands" ? "the hands" : "the character"}` : ""}. This image takes priority over default location names in the scene text.`);
    list.caption(photo.data, photo.caption);
  }
  // Every visible character gets the same identity lookup, including inherited
  // drawings and usable face panels. The guide has a separate image slot.
  for (const personaId of referenceCast) {
    const conflict = inheritedCharacterReferenceIssue(project, scene, personaId);
    if (conflict) referenceIssues.push(conflict);
    const design = designs.get(personaId);
    const nonhuman = isNonhumanPersona(project.personas.find(person => person.id === personaId));
    addReference("character", `Design of ${name(personaId)}`, design,
      nonhuman ? `shows the design of ${name(personaId)}. Keep its recognizable nonhuman shape, markings and proportions consistent. ${NONHUMAN_FORM} Use this image for identity, not its background, pose or lettering; redraw it as manga ink.` :
        `shows the design of ${name(personaId)}: match their face, hair, age and proportions; this reference overrides conflicting face or hair defaults. Follow authored scene outfits and story props instead of reference clothing. Use the person, not the background. Redraw photographic people as manga ink, never pasted photos or photorealistic skin.`);
    list.caption(design, referenceCaption(project, assignedCharacterReference(project, scene, personaId)));
  }
  const hasLabels = sketchLabels(scene).length > 0;
  addReference("sketch", "Scene staging and sketch", sketch,
    "is the author's staging and freehand scene sketch guide. Follow named character positions and depth; redraw the sketch strokes as finished manga art. Do not copy labels, circles or guide styling." +
    (hasLabels ? " Numbered markers match the sketch descriptions below. Do not draw the markers or labels in the final art." : ""));
  for (const { image, person } of boardImages) {
    const data = project.assets?.[image.asset]?.data;
    const label = person ? `Reference for ${name(person)}` : "Scene reference";
    addReference("scene", label, data,
      person ? `is a visual reference for ${name(person)}.` : "is a visual reference for this scene. Use the details that fit the current panel.");
    list.caption(data, image.caption);
  }
  prompt += list.text();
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
  const text = sceneBoardText(project, { ...scene, cast: referenceCast, board: { ...scene?.board, images: boardImages.map(entry => entry.image) } });
  const heading = "\nScene board context (use the details relevant to this shot):\n";
  if (text) prompt += heading + text;
  // The inspector retains every authored detail and reference instruction.
  // Generation must block over-budget requests rather than silently deleting them.
  const promptOverflow = prompt.length > MAX_IMAGE_PROMPT ? { characters: prompt.length, limit: MAX_IMAGE_PROMPT } : null;
  return { prompt, size: item.size, references, omittedReferences, referenceIssues, promptOverflow };
}

/** Covers use identity drawings from the story, not a single scene's pose guide. */
function coverRequestFor(project, plan, item) {
  const scenes = (item.referenceSceneIds || []).map(id => project.scenes.find(scene => scene.id === id)).filter(Boolean);
  const resolved = scenes.map(scene => ({ scene, refs: resolveSceneReferences(project, scene) }));
  const list = referenceList("The cover can send at most four images; character identities take priority.");
  const { references, omittedReferences, add } = list;
  const referenceIssues = scenes[0] ? sceneReferenceIssues(project, scenes[0], item.cast) : [];
  for (const scene of scenes.slice(1)) referenceIssues.push(...sceneReferenceIssues(project, scene, item.cast)
    .filter(issue => issue.personaIds?.some(id => item.cast.includes(id)))
    .map(issue => ({ ...issue, label: `${issue.label} (${scene.title || scene.id})` })));
  let prompt = item.prompt;
  prompt += `\n${MANGA_REFERENCE_STYLE}`;
  const openingImages = scenes[0] ? relevantBoardImages(project, scenes[0], item.cast, resolved[0].refs) : [];
  const designs = consolidatedCharacterReferences(project, plan, item, {
    limit: MAX_REFERENCES,
    fixed: [resolved[0]?.refs.setting?.data, ...openingImages.map(({ image }) => project.assets?.[image.asset]?.data)],
  });
  for (const personaId of item.cast) {
    const conflict = inheritedCharacterReferenceIssue(project, null, personaId);
    if (conflict) referenceIssues.push(conflict);
    const person = project.personas.find(value => value.id === personaId);
    const data = designs.get(personaId);
    add("character", `Design of ${person?.name || personaId}`, data,
      isNonhumanPersona(person) ? `shows ${person.name}. Keep its recognizable nonhuman shape, markings and proportions consistent. ${NONHUMAN_FORM} Use only its identity from this image, not the composition, background, lettering or other characters; redraw it as manga ink.` :
        `shows ${person?.name || personaId}. Match their face, hair, age and proportions; this reference overrides conflicting face or hair defaults. Follow authored scene outfits and story props instead of reference clothing. Use only their identity, not the composition, background, lettering or other people. Redraw photographic people as manga ink, never pasted photos or photorealistic skin.`);
    list.caption(data, referenceCaption(project, assignedCharacterReference(project, null, personaId)));
  }
  const setting = resolved[0]?.refs.setting;
  add("background", "Opening setting", setting?.data,
    "shows the opening setting. Redraw its atmosphere and landmarks in manga ink as the cover background; preserve the character designs from their own reference images.");
  list.caption(setting?.data, backgroundPhoto(project, scenes[0])?.caption);
  if (scenes[0]) for (const { image, person } of openingImages) {
    const data = project.assets?.[image.asset]?.data;
    // Character designs already came from the shared identity resolver.
    if (person && !references.some(reference => reference.data === data)) continue;
    add("scene", "Opening scene reference", data, "is a visual reference for the opening scene. Use relevant objects and details in the cover composition, without adding extra people.");
    list.caption(data, image.caption);
  }
  prompt += list.text();
  if (scenes[0]) prompt += `\nOpening ${settingPriority(project, scenes[0], { cover: true })}`;
  const notes = scenes.filter(scene => visualNotes(scene)).map(scene => `${scene.title || scene.id}:\n${visualNotes(scene)}`);
  if (notes.length) prompt += "\nComplete story visual notes (scene-specific context for the cover):\n" + notes.join("\n\n") +
    "\nUse these notes for consistent designs, relevant visual motifs and atmosphere in one cover composition. The opening setting remains authoritative. Later locations and camera/action sequences are context, not a request for a collage, sequential panels, or every event at once. Draw no text from these notes.";
  const promptOverflow = prompt.length > MAX_IMAGE_PROMPT ? { characters: prompt.length, limit: MAX_IMAGE_PROMPT } : null;
  return { prompt, size: item.size, references, omittedReferences, referenceIssues, promptOverflow };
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
