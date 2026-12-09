import { scopeSchema, matchesSchema } from "./story-schema.js";
import { MAX_PROJECT_ARTWORK_BYTES, MAX_PROJECT_ARTWORK_FILES } from "./project-limits.js";
import { MAX_SKETCH_LABELS, MAX_SKETCH_LABEL, MAX_SKETCH_PROMPT } from "./writing/sketch-labels.js";
import { normalizeSyncTimeline } from "./writing/sync-timeline.js";
import { panelGroups } from "./writing/panel-count.js";
import { normalizeBubblePosition } from "./writing/manga-bubble-anchor.js";
// Version-two story model. All views refer to the same personas and time-anchored nets.
/** Faces a persona can be given on the stage (scene.expressions); the manga art draws each. */
export const EXPRESSIONS = ["neutral", "smile", "grin", "determined", "sad", "shock", "angry", "menace"];
/** Kinds of sticky card on a stager board (note.kind; a note without one is a plain "note"). */
export const NOTE_KINDS = ["note", "prop", "place", "outfit", "sfx", "mood", "quote", "link"];
export const MAX_DELETED_PANELS = 2000;
export const MAX_MANGA_ART_PER_SCENE = 400;
export const MAX_MANGA_PAGE_FIT_PANELS = 2000;
/** A link card's address: http(s) only, at most 2000 characters. */
export const okUrl = (v) => typeof v === "string" && v.length <= 2000 && /^https?:\/\/[^\s]+$/i.test(v);
const LIBRARY_MAX = 200;

// Artwork strings are immutable. Copy the editable structure without asking the
// browser to serialize tens of megabytes of unchanged image bytes for every Undo
// snapshot. Keep structuredClone's behavior for values outside the JSON model.
const validatedArtwork = new WeakMap();
const nativeCloneRequired = Symbol("native clone required");
export function copy(value) {
  const seen = new WeakMap();
  const clone = (source) => {
    if (typeof source === "function" || typeof source === "symbol") throw nativeCloneRequired;
    if (source === null || typeof source !== "object") return source;
    if (seen.has(source)) return seen.get(source);
    const prototype = Object.getPrototypeOf(source);
    if (!Array.isArray(source) && prototype !== Object.prototype && prototype !== null) throw nativeCloneRequired;
    const result = Array.isArray(source) ? new Array(source.length) : {};
    seen.set(source, result);
    for (const key of Object.keys(source)) {
      const item = clone(source[key]);
      // Defining this key must not change the destination's prototype.
      if (key === "__proto__") Object.defineProperty(result, key, { value: item, enumerable: true, writable: true, configurable: true });
      else result[key] = item;
    }
    if (validatedArtwork.has(source)) validatedArtwork.set(result, validatedArtwork.get(source));
    return result;
  };
  try { return clone(value); }
  catch (error) {
    if (error !== nativeCloneRequired) throw error;
    return structuredClone(value);
  }
}
export const uid = (prefix) =>
  `${prefix}-${globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const backgrounds = [
  "village",
  "forest",
  "station",
  "rooftop",
  "city",
  "blank",
];
export const motions = ["still", "push-in", "pan-left", "pan-right"];
export function makeScene(start = 0, track = 0, cast = []) {
  return {
    id: uid("scene"),
    title: "Untitled scene",
    start,
    duration: 2,
    track,
    cast: [...cast],
    background: "village",
    action: "",
    dialogue: "",
    notes: "",
    draft: "",
    placements: cast.map((id, i) => ({
      id,
      x: 20 + (i % 3) * 27,
      y: 30,
      scale: 1,
    })),
    strokes: [],
    cards: {
      cast: [5, 6],
      background: [54, 5],
      action: [55, 40],
      dialogue: [6, 62],
      notes: [55, 72],
    },
    panels: [],
  };
}
export function newProject() {
  return {
    version: 2,
    title: "Untitled story",
    subtitle: "Chapter 1",
    personas: [],
    nets: [
      {
        id: uid("net"),
        time: 0,
        label: "The beginning",
        personaIds: [],
        nodes: {},
        relations: [],
      },
    ],
    scenes: [],
    assets: {},
    suggestions: [],
  };
}
export function exampleProject() {
  const p = newProject();
  p.title = "Beyond the village";
  p.subtitle = "Chapter 1 · A promise at the gate";
  p.personas = [
    {
      id: "aiko",
      name: "Aiko",
      role: "The restless explorer",
      description:
        "Short dark hair, a red scarf, and a notebook full of places she has never been.",
      color: "#b96d59",
      hair: "bob",
    },
    {
      id: "ren",
      name: "Ren",
      role: "The reluctant companion",
      description:
        "Tousled dark hair, a travel coat, and a quiet sense of duty.",
      color: "#56877c",
      hair: "short",
    },
    {
      id: "sora",
      name: "Sora",
      role: "Keeper of the watchtower",
      description:
        "Long silver hair, a high collar, and watchful eyes. Aiko’s former mentor.",
      color: "#8b7b9d",
      hair: "long",
    },
  ];
  p.nets = [
    {
      id: "net-beginning",
      time: 0,
      label: "At the gate",
      personaIds: ["aiko", "ren", "sora"],
      nodes: { aiko: [25, 29], ren: [75, 29], sora: [50, 74] },
      relations: [
        { id: "ar", from: "aiko", to: "ren", label: "Strangers" },
        { id: "sa", from: "sora", to: "aiko", label: "Mentor" },
        { id: "rs", from: "ren", to: "sora", label: "Unknown" },
      ],
    },
    {
      id: "net-alliance",
      time: 4,
      label: "A new alliance",
      personaIds: ["aiko", "ren", "sora"],
      nodes: { aiko: [25, 29], ren: [75, 29], sora: [50, 74] },
      relations: [
        { id: "ar", from: "aiko", to: "ren", label: "Allies" },
        { id: "sa", from: "sora", to: "aiko", label: "Mentor" },
        { id: "rs", from: "ren", to: "sora", label: "Unknown" },
      ],
    },
  ];
  const gate = {
    ...makeScene(0.5, 0, ["aiko", "ren"]),
    id: "gate",
    title: "The gate encounter",
    duration: 2.5,
    action:
      "Aiko finds a traveler resting beside the old village gate. She offers him a hand.",
    dialogue:
      "Aiko: Are you waiting for someone?\nRen: I thought I was. Perhaps I was wrong.",
    notes:
      "An establishing shot of the gate. Keep a little distance between them.",
    draft:
      "The village gate stands half open. Beyond it, the road bends toward hills Aiko has only seen in drawings.\n\nA traveler sits in the shade of the stone arch, turning a compass over in his hands.\n\n“Are you waiting for someone?” she asks.\n\n“I thought I was.” He looks up. “Perhaps I was wrong.”\n\nShe offers him her hand. For a moment, neither of them moves.",
  };
  const tower = {
    ...makeScene(2, 1, ["sora"]),
    id: "tower",
    title: "At the watchtower",
    duration: 3,
    background: "forest",
    action: "Above the rooftops, Sora watches two small figures by the gate.",
    dialogue: "Sora: So, the story begins again.",
    notes:
      "Parallel scene. A wide view from above, with Sora in the foreground.",
    draft:
      "From the watchtower, Sora can see the road disappear into the forest. Two small figures stand beneath the gate.\n\nShe recognizes the red scarf.\n\n“So, the story begins again,” she says to the empty room.",
  };
  const departure = {
    ...makeScene(4, 0, ["aiko", "ren"]),
    id: "departure",
    title: "Departure",
    duration: 3,
    background: "forest",
    action:
      "Aiko helps Ren to his feet. Together, they leave the village behind.",
    dialogue: "Ren: Thank you.\nAiko: Let’s go together.",
    notes:
      "Close-up of hands, then a two-shot. The road leads out of the frame.",
    draft:
      "Aiko reaches down and offers Ren her hand. Dust clings to his coat; behind them, the old village gate stands half open.\n\nRen takes her hand and rises slowly. “Thank you,” he says. For a moment, neither of them moves.\n\nAiko glances toward the road, then turns back to him. “Let’s go together.” Ren nods, and they are allies.\n\nBeyond the gate, the road bends toward the hills. Aiko looks back once, then waits for Ren to join her.\n\nTogether, they take their first steps away from the village. Ren adjusts the strap of his bag as the morning light falls across the road.",
  };
  p.scenes = [gate, tower, departure];
  for (const s of p.scenes) s.panels = buildPanels(p, s);
  return p;
}
// The running example of the proposal (Figure 1): A arrives in a village and helps
// B, a stranger, back to their feet; A has mentored C since before the story opens.
// G2 starts as a copy of G1, so A–B can be turned into Allies to try the coupling.
export function figureOneProject() {
  const p = newProject();
  p.title = "Mangamation — Figure 1";
  p.subtitle = "Chapter 1";
  p.personas = [
    { id: "pa", name: "A", role: "Newcomer", description: "A wanderer with a red scarf, newly arrived in the village.", color: "#d4624a", hair: "short" },
    { id: "pb", name: "B", role: "Villager", description: "A villager, wary of strangers, in a blue coat.", color: "#3a7fc0", hair: "bob" },
    { id: "pc", name: "C", role: "Former apprentice", description: "A’s former apprentice, with long dark hair.", color: "#7b6cd9", hair: "long" },
  ];
  const nodes = () => ({ pa: [18, 12], pb: [58, 12], pc: [38, 46] });
  const relations = (suffix) => [
    { id: "ab" + suffix, from: "pa", to: "pb", label: "Strangers" },
    { id: "ac" + suffix, from: "pa", to: "pc", label: "Mentor" },
    { id: "bc" + suffix, from: "pb", to: "pc", label: "Unknown" },
  ];
  p.nets = [
    { id: "net-g1", time: 0, label: "Before the gate", personaIds: ["pa", "pb", "pc"], nodes: nodes(), relations: relations("1") },
    { id: "net-g2", time: 3, label: "Leaving the village", personaIds: ["pa", "pb", "pc"], nodes: nodes(), relations: relations("2") },
  ];
  const encounter = {
    ...makeScene(1, 0, ["pa", "pb"]),
    id: "village-encounter",
    title: "Village encounter",
    duration: 2,
    action: "A arrives in the village and meets B at the old gate. A helps B back to their feet.",
    dialogue: "B: Thank you. Let’s go together.",
    notes: "Close-up of hands, then a two-shot.",
    draft: "A arrives in the village and meets B at the old gate.\n\nA helps B back to their feet.",
  };
  encounter.placements = [
    { id: "pa", x: 30, y: 45, scale: 1 },
    { id: "pb", x: 70, y: 45, scale: 1 },
  ];
  const departure = {
    ...makeScene(3, 0, ["pa", "pb"]),
    id: "departure",
    title: "Departure",
    duration: 1.2,
    background: "forest",
    action: "The two leave the village.",
    dialogue: "",
    notes: "Wide shot of the road out of the village.",
    draft: "The two leave the village.",
  };
  departure.placements = [
    { id: "pa", x: 42, y: 45, scale: 1 },
    { id: "pb", x: 58, y: 45, scale: 1 },
  ];
  p.scenes = [encounter, departure];
  for (const s of p.scenes) s.panels = buildPanels(p, s);
  return p;
}
export function activeNet(project, time) {
  return (
    [...project.nets]
      .sort((a, b) => a.time - b.time)
      .filter((n) => n.time <= time)
      .at(-1) || [...project.nets].sort((a, b) => a.time - b.time)[0]
  );
}
export function netWindow(project, net) {
  const next = [...project.nets]
    .sort((a, b) => a.time - b.time)
    .find((n) => n.time > net.time);
  return {
    start: net.time,
    end: next?.time ?? null,
    sceneIds: project.scenes
      .filter((s) => activeNet(project, s.start).id === net.id)
      .map((s) => s.id),
  };
}
export function sceneCast(project, scene) {
  const allowed = activeNet(project, scene.start).personaIds;
  return scene.cast
    .filter((id) => allowed.includes(id))
    .map((id) => project.personas.find((p) => p.id === id))
    .filter(Boolean);
}
export function orderedScenes(project) {
  return [...project.scenes].sort(
    (a, b) => a.start - b.start || a.track - b.track,
  );
}
export function reconcileScenes(project) {
  if (project.readingOrder)
    project.readingOrder = orderedScenes(project).map((s) => s.id);
  for (const scene of project.scenes) {
    const allowed = activeNet(project, scene.start).personaIds;
    scene.cast = scene.cast.filter((id) => allowed.includes(id));
    scene.placements = scene.placements.filter((p) =>
      scene.cast.includes(p.id),
    );
    for (const panel of scene.panels) {
      if (panel.cast)
        panel.cast = panel.cast.filter((id) => scene.cast.includes(id));
      if (!scene.cast.includes(panel.focus)) panel.focus = scene.cast[0] || "";
    }
  }
}
export function netAt(project, time, label) {
  if (!Number.isFinite(time) || time < 0 || time > 1000)
    throw new Error("Choose a story time between 0 and 1000.");
  if (project.nets.length >= 100)
    throw new Error("This project supports up to 100 relation nets.");
  const existing = project.nets.find((n) => Math.abs(n.time - time) < 0.001);
  if (existing)
    throw new Error(
      "A relation net already exists at this moment. Choose a different time.",
    );
  const n = copy(activeNet(project, time));
  n.id = uid("net");
  n.time = time;
  n.label = (label || "New relation net").slice(0, 160);
  project.nets.push(n);
  project.nets.sort((a, b) => a.time - b.time);
  reconcileScenes(project);
  return n;
}
export function setRelation(project, net, from, to, label) {
  if (
    from === to ||
    !net.personaIds.includes(from) ||
    !net.personaIds.includes(to)
  )
    throw new Error("Choose two different personas in this relation net.");
  if (!label.trim() || label.length > 120)
    throw new Error("Give the relationship a label of up to 120 characters.");
  const r = net.relations.find(
    (r) => (r.from === from && r.to === to) || (r.from === to && r.to === from),
  );
  if (r) r.label = label.trim();
  else
    net.relations.push({ id: uid("relation"), from, to, label: label.trim() });
  return r || net.relations.at(-1);
}
export function relationSentence(project, relation) {
  const a = project.personas.find((p) => p.id === relation.from)?.name;
  const b = project.personas.find((p) => p.id === relation.to)?.name;
  const label = relation.label.toLowerCase();
  if (label === "mentor") return `${a} is ${b}’s mentor.`;
  if (label === "unknown" || label === "strangers")
    return `${a} and ${b} are strangers.`;
  if (label === "allies") return `${a} and ${b} are allies.`;
  if (label === "friends") return `${a} and ${b} are friends.`;
  if (label === "enemies") return `${a} and ${b} are enemies.`;
  if (label === "rivals") return `${a} and ${b} are rivals.`;
  if (label === "distrust")
    return `Trust between ${a} and ${b} begins to fracture.`;
  return `The relationship between ${a} and ${b} is ${relation.label.toLowerCase()}.`;
}
export function proposeWriting(
  project,
  scene,
  net = activeNet(project, scene.start),
) {
  const relations = net.relations.filter(
    (r) => scene.cast.includes(r.from) && scene.cast.includes(r.to),
  );
  const text = relations
    .map((r) => relationSentence(project, r))
    .filter((t) => !scene.draft.includes(t))
    .join(" ");
  if (!text) return null;
  if (text.length > 20000)
    throw new Error(
      "Use a smaller cast to keep this suggestion within the 20,000-character draft limit.",
    );
  const duplicate = project.suggestions.find(
    (s) =>
      s.status === "pending" &&
      s.kind === "writing" &&
      s.sceneId === scene.id &&
      s.text === text &&
      s.baseDraft === scene.draft,
  );
  if (duplicate) return duplicate;
  const pair = relations.length === 1 ? relations[0] : null;
  const names = pair
    ? [pair.from, pair.to].map(
        (id) => project.personas.find((p) => p.id === id).name,
      )
    : [];
  const replaceText = pair
    ? scene.draft
        .split(/(?<=[.!?])\s+|\n+/)
        .find(
          (line) =>
            names.every((name) => mentions(line, name)) &&
            /\b(allies|rivals|friends|strangers|mentor|trust|alliance|relationship)\b/i.test(
              line,
            ),
        ) || ""
    : "";
  const s = {
    id: uid("suggestion"),
    kind: "writing",
    status: "pending",
    sceneId: scene.id,
    netId: net.id,
    baseScene: sceneSignature(project, scene),
    baseDraft: scene.draft,
    baseNet: JSON.stringify(net.relations),
    text,
    replaceText,
    reason: "Suggested from the active relation net",
  };
  project.suggestions.push(s);
  return s;
}
export function proposeFromText(project, scene) {
  const net = activeNet(project, scene.start),
    cast = sceneCast(project, scene);
  const sentences = scene.draft.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  const rules = [
    [
      /\b(no longer trust|distrust|betray\w*|doubt\w*|cannot trust|can’t trust|can't trust)\b/i,
      "Distrust",
    ],
    [
      /\b(allies|alliance|travel together|go together|join forces)\b/i,
      "Allies",
    ],
    [/\b(rivals|enemies|sworn enemy)\b/i, "Rivals"],
    [/\b(strangers|never met|do not know)\b/i, "Strangers"],
    [/\b(friends|friendship)\b/i, "Friends"],
  ];
  const proposals = [];
  for (const sentence of sentences) {
    const rule = rules.find(([pattern]) => pattern.test(sentence));
    if (!rule) continue;
    // Require explicit names in the same passage; ambiguous pronouns are not guessed.
    if (
      rule[1] !== "Distrust" &&
      /\b(not|never|no longer|aren't|aren’t|cannot|can't|can’t)\b/i.test(
        sentence,
      )
    )
      continue;
    const named = cast.filter((p) => mentions(sentence, p.name));
    if (named.length !== 2) continue;
    const [from, to] = named.map((p) => p.id),
      label = rule[1];
    const old = net.relations.find(
      (r) =>
        (r.from === from && r.to === to) || (r.from === to && r.to === from),
    );
    if (old?.label.toLowerCase() === label.toLowerCase()) continue;
    if (
      project.suggestions.some(
        (s) =>
          s.status === "pending" &&
          s.kind === "relation" &&
          s.sceneId === scene.id &&
          s.from === from &&
          s.to === to &&
          s.label === label &&
          s.baseDraft === scene.draft,
      )
    )
      continue;
    const s = {
      id: uid("suggestion"),
      kind: "relation",
      status: "pending",
      sceneId: scene.id,
      netId: net.id,
      baseScene: sceneSignature(project, scene),
      baseDraft: scene.draft,
      baseNet: JSON.stringify(net.relations),
      from,
      to,
      label,
      before: old?.label || "No relationship",
      excerpt: sentence,
      time: scene.start + scene.duration,
      reason: "Detected explicit relationship language in the scene",
    };
    project.suggestions.push(s);
    proposals.push(s);
  }
  return proposals;
}
export function proposeDraftFromStaging(project, scene) {
  const net = activeNet(project, scene.start);
  const text = [scene.action.trim(), scene.dialogue.trim()]
    .filter(Boolean)
    .join("\n\n");
  if (!text || text === scene.draft) return null;
  if (text.length > 20000)
    throw new Error(
      "Shorten the combined action and dialogue to 20,000 characters before assembling a draft.",
    );
  const existing = project.suggestions.find(
    (s) =>
      s.status === "pending" &&
      s.kind === "writing" &&
      s.sceneId === scene.id &&
      s.text === text &&
      s.baseDraft === scene.draft,
  );
  if (existing) return existing;
  const s = {
    id: uid("suggestion"),
    kind: "writing",
    status: "pending",
    sceneId: scene.id,
    netId: net.id,
    baseScene: sceneSignature(project, scene),
    baseDraft: scene.draft,
    baseNet: JSON.stringify(net.relations),
    text,
    replaceText: scene.draft,
    reason: "Assembled from your authored scene action and dialogue",
  };
  project.suggestions.push(s);
  return s;
}
export function acceptSuggestion(project, suggestion) {
  if (suggestion.status !== "pending")
    throw new Error("This suggestion has already been reviewed.");
  const scene = project.scenes.find((s) => s.id === suggestion.sceneId);
  const net = scene && activeNet(project, scene.start);
  if (
    !scene ||
    scene.draft !== suggestion.baseDraft ||
    net.id !== suggestion.netId ||
    JSON.stringify(net.relations) !== suggestion.baseNet ||
    suggestion.baseScene !== sceneSignature(project, scene)
  )
    throw new Error(
      "The scene or relation net has changed. Reject this suggestion and request a fresh review.",
    );
  if (suggestion.kind === "writing") {
    const next = suggestion.replaceText
      ? scene.draft.replace(suggestion.replaceText, () => suggestion.text)
      : [scene.draft, suggestion.text].filter(Boolean).join("\n\n");
    if (next.length > 20000)
      throw new Error(
        "This change exceeds the scene’s 20,000-character limit. Shorten the proposal first.",
      );
    scene.draft = next;
  } else {
    if (suggestion.time < scene.start)
      throw new Error("The new net must be at or after the scene’s start.");
    const n = netAt(project, suggestion.time, `After ${scene.title}`);
    try {
      setRelation(project, n, suggestion.from, suggestion.to, suggestion.label);
    } catch (error) {
      project.nets = project.nets.filter((net) => net.id !== n.id);
      throw error;
    }
  }
  suggestion.status = "accepted";
}
function sceneSignature(project, scene) {
  return JSON.stringify({
    start: scene.start,
    duration: scene.duration,
    action: scene.action,
    dialogue: scene.dialogue,
    cast: scene.cast.map((id) => [
      id,
      project.personas.find((p) => p.id === id)?.name,
    ]),
  });
}
export function mentions(text, name) {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`,
    "iu",
  ).test(text);
}
export function buildPanels(project, scene) {
  const available = sceneCast(project, scene);
  const content =
    scene.draft.trim() ||
    (scene.sync?.ready || scene.sync?.draft?.trim()
      ? ""
      : [scene.action, scene.dialogue].filter(Boolean).join("\n\n"));
  const paragraphs = content.split(/\n\s*\n/).filter((s) => s.trim());
  const chunks = panelGroups(paragraphs, scene).map(group => group.join("\n\n"));
  return chunks.map((chunk, i) => {
    const named = available.filter((p) => mentions(chunk, p.name));
    const cast = named.length ? named : sceneCast(project, scene);
    const lines = chunk.split("\n");
    const isDialogue = (line) =>
      available.some((p) =>
        line
          .trim()
          .toLowerCase()
          .startsWith(p.name.toLowerCase() + ":"),
      ) || /^[“"‘]/.test(line.trim());
    return {
      id: uid("panel"),
      shot:
        cast.length === 1 ? "close" : cast.length === 2 ? "two-shot" : "wide",
      focus: cast[0]?.id || "",
      cast: cast.map((p) => p.id),
      caption: lines.filter((line) => !isDialogue(line)).join("\n"),
      dialogue: lines.filter(isDialogue).join("\n"),
      duration: 3,
      motion: i === 0 ? "push-in" : "still",
    };
  });
}
export function exportDraft(project) {
  return (
    `${project.title}\n${project.subtitle}\n\n` +
    orderedScenes(project)
      .map(
        (s) =>
          `${s.title.toUpperCase()}\nStory time ${s.start}–${s.start + s.duration} · Track ${s.track + 1} · ${activeNet(project, s.start).label}\n\n${s.draft || s.action}\n\nDialogue:\n${s.dialogue}\n\nVisual note: ${s.notes}\n\n${s.panels.map((p, i) => `Panel ${i + 1} [${p.status || "draft"}]\n${p.caption}\n${p.dialogue}`).join("\n\n")}`,
      )
      .join("\n\n———\n\n")
  );
}
// Strict import validation prevents corrupt references, unsafe SVG attributes, and unbounded data.
export function validateProject(value, { restoreSuggestions = false } = {}) {
  const p = copy(value);
  const check = (ok, message) => {
    if (!ok) throw new Error(`Invalid project: ${message}`);
  };
  const record = (v) => v && typeof v === "object" && !Array.isArray(v);
  const text = (v, max = 20000) =>
    typeof v === "string" &&
    v.length <= max &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v);
  const number = (v, a, b) =>
    typeof v === "number" && Number.isFinite(v) && v >= a && v <= b;
  const array = (v, max) => Array.isArray(v) && v.length <= max;
  const ids = (items, name) => {
    const s = new Set();
    for (const v of items) {
      check(
        record(v) &&
          typeof v.id === "string" &&
          /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(v.id) &&
          !s.has(v.id),
        `${name} has an invalid or duplicate ID`,
      );
      s.add(v.id);
    }
    return s;
  };
  check(
    record(p) && p.version === 2,
    "expected a version 2 Mangamation project",
  );
  check(
    text(p.title, 200) && text(p.subtitle, 300),
    "title or chapter is too long",
  );
  check(
    array(p.personas, 60) &&
      array(p.nets, 100) &&
      p.nets.length > 0 &&
      array(p.scenes, 200),
    "invalid personas, relation nets, or scenes",
  );
  const people = ids(p.personas, "personas"),
    nets = ids(p.nets, "relation nets"),
    scenes = ids(p.scenes, "scenes");
  p.assets ??= {};
  check(
    record(p.assets) && Object.keys(p.assets).length <= MAX_PROJECT_ARTWORK_FILES,
    "too many artwork files",
  );
  let artworkSize = 0;
  for (const [id, asset] of Object.entries(p.assets)) {
    check(
      /^asset-[a-zA-Z0-9_-]{1,75}$/.test(id) && record(asset),
      "invalid artwork ID",
    );
    check(
      text(asset.name, 200) &&
        typeof asset.data === "string" &&
        asset.data.length <= 4_000_000 &&
        (validatedArtwork.get(asset) === asset.data ||
          /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(asset.data)),
      "artwork must be an embedded PNG, JPEG, or WebP",
    );
    // Cache only the exact validated string, never the mutable asset object as a
    // blanket approval. Replacing bytes (even under the same asset ID) rechecks
    // them; names, IDs, file counts and total size are checked on every call.
    validatedArtwork.set(asset, asset.data);
    const original = value.assets?.[id];
    if (original && typeof original === "object" && original.data === asset.data)
      validatedArtwork.set(original, asset.data);
    artworkSize += asset.data.length;
  }
  check(artworkSize <= MAX_PROJECT_ARTWORK_BYTES,
    `artwork exceeds the ${MAX_PROJECT_ARTWORK_BYTES / 1_000_000} MB project limit`);
  // The generated cover is project artwork, independent of scene panel counts.
  // Invalid optional cover data must not prevent older projects from opening.
  if (p.mangaCover !== undefined && p.mangaCover !== null &&
      (typeof p.mangaCover !== "string" || !Object.hasOwn(p.assets, p.mangaCover))) delete p.mangaCover;
  if (p.mangaCoverSource !== undefined && (!p.mangaCover ||
      typeof p.mangaCoverSource !== "string" || !/^art-v[12]-[a-f0-9]{16}:[a-f0-9]{16}$/.test(p.mangaCoverSource))) delete p.mangaCoverSource;
  // An explicit page fit freezes the planner's image proportions. Replacing
  // artwork must not feed new proportions back into the next page plan.
  if (p.mangaPageFit !== undefined) {
    const source = p.mangaPageFit, aspects = {};
    let count = 0, bounded = record(source) && source.version === 1 && record(source.aspects) &&
      Object.keys(source.aspects).length <= 200;
    if (bounded) for (const [sceneId, entries] of Object.entries(source.aspects)) {
      if (!record(entries)) continue;
      count += Object.keys(entries).length;
      if (Object.keys(entries).length > MAX_MANGA_ART_PER_SCENE || count > MAX_MANGA_PAGE_FIT_PANELS) {
        bounded = false; break;
      }
      if (!scenes.has(sceneId)) continue;
      const values = Object.fromEntries(Object.entries(entries).filter(([key, ratio]) =>
        /^[a-z0-9]{1,16}$/.test(key) && !["constructor", "prototype"].includes(key) && number(ratio, .01, 100)));
      if (Object.keys(values).length) aspects[sceneId] = values;
    }
    if (bounded) p.mangaPageFit = { version: 1, aspects };
    else delete p.mangaPageFit;
  }
  if (p.readingOrder !== undefined)
    check(
      array(p.readingOrder, 200) &&
        new Set(p.readingOrder).size === p.scenes.length &&
        p.readingOrder.length === p.scenes.length &&
        p.readingOrder.every((id) => scenes.has(id)),
      "invalid reading order",
    );
  for (const c of p.personas)
    check(
      text(c.name, 80) &&
        c.name.trim() &&
        text(c.role, 160) &&
        text(c.description, 3000) &&
        /^#[0-9a-f]{6}$/i.test(c.color) &&
        ["bob", "short", "long"].includes(c.hair),
      "invalid persona",
    );
  check(
    new Set(p.personas.map((c) => c.name.toLowerCase())).size ===
      p.personas.length,
    "persona names must be unique",
  );
  const times = new Set();
  for (const n of p.nets) {
    check(
      number(n.time, 0, 1000) && !times.has(n.time) && text(n.label, 160),
      "relation net times must be unique",
    );
    times.add(n.time);
    check(
      array(n.personaIds, 60) &&
        new Set(n.personaIds).size === n.personaIds.length &&
        n.personaIds.every((id) => people.has(id)),
      "unknown persona in relation net",
    );
    check(
      record(n.nodes) &&
        n.personaIds.every(
          (id) =>
            Array.isArray(n.nodes[id]) &&
            n.nodes[id].length === 2 &&
            n.nodes[id].every((v) => number(v, -10000, 10000)),
        ),
      "invalid graph positions",
    );
    check(array(n.relations, 300), "invalid relationships");
    ids(n.relations, "relationships");
    const pairs = new Set();
    for (const r of n.relations) {
      const pair = [r.from, r.to].sort().join(":");
      check(
        n.personaIds.includes(r.from) &&
          n.personaIds.includes(r.to) &&
          r.from !== r.to &&
          text(r.label, 120) &&
          r.label.trim() &&
          !pairs.has(pair),
        "invalid or duplicate relationship",
      );
      pairs.add(pair);
    }
  }
  check(times.has(0), "the first relation net must start at 0");
  for (const s of p.scenes) {
    check(
      text(s.title, 160) &&
        number(s.start, 0, 1000) &&
        number(s.duration, 0.25, 100) &&
        Number.isInteger(s.track) &&
        number(s.track, 0, 3),
      "invalid scene timing",
    );
    check(
      array(s.cast, 60) &&
        new Set(s.cast).size === s.cast.length &&
        s.cast.every(
          (id) =>
            people.has(id) && activeNet(p, s.start).personaIds.includes(id),
        ),
      "scene contains a persona outside its active net",
    );
    check(
      backgrounds.includes(s.background) &&
        ["action", "dialogue", "notes", "draft"].every((k) => text(s[k])),
      "invalid scene content",
    );
    check(
      array(s.placements, 60) &&
        s.placements.every(
          (v) =>
            record(v) &&
            s.cast.includes(v.id) &&
            number(v.x, 0, 100) &&
            number(v.y, 0, 100) &&
            number(v.scale, 0.3, 3),
        ),
      "invalid stage placement",
    );
    check(
      s.placements.length === s.cast.length &&
        new Set(s.placements.map((v) => v.id)).size === s.cast.length,
      "each staged persona needs exactly one placement",
    );
    check(
      record(s.cards) &&
        ["cast", "background", "action", "dialogue", "notes"].every(
          (k) =>
            Array.isArray(s.cards[k]) &&
            s.cards[k].length === 2 &&
            s.cards[k].every((v) => number(v, 0, 90)),
        ),
      "invalid collage positions",
    );
    check(
      array(s.strokes, 300) &&
        s.strokes.every(
          (st) =>
            Array.isArray(st) &&
            st.length <= 3000 &&
            st.every(
              (point) =>
                Array.isArray(point) &&
                point.length === 2 &&
                point.every((v) => number(v, -100000, 100000)),
            ),
        ),
      "invalid sketch",
    );
    if (s.sketchLabels !== undefined) {
      const ids = new Set();
      const claimed = new Set();
      s.sketchLabels = (Array.isArray(s.sketchLabels) ? s.sketchLabels : []).slice(0, MAX_SKETCH_LABELS).filter((item) => {
        if (!record(item) || typeof item.id !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(item.id) ||
          ids.has(item.id) || !text(item.label, MAX_SKETCH_LABEL) || !item.label.trim() ||
          !text(item.prompt ?? "", MAX_SKETCH_PROMPT) || !array(item.strokes, s.strokes.length) ||
          !item.strokes.length || new Set(item.strokes).size !== item.strokes.length ||
          !item.strokes.every((index) => Number.isInteger(index) && s.strokes[index]?.length && !claimed.has(index))) return false;
        ids.add(item.id);
        for (const index of item.strokes) claimed.add(index);
        return true;
      });
      if (!s.sketchLabels.length) delete s.sketchLabels;
    }
    check(
      s.canvas === undefined ||
        (record(s.canvas) &&
          number(s.canvas.x, -1000000, 1000000) &&
          number(s.canvas.y, -1000000, 1000000)),
      "invalid scene canvas position",
    );
    if (s.sync !== undefined) {
      check(
        record(s.sync) &&
          text(s.sync.draft) &&
          (s.sync.dialogue === undefined || text(s.sync.dialogue)) &&
          (s.sync.action === undefined || text(s.sync.action)) &&
          (s.sync.graphSource === undefined ||
            (typeof s.sync.graphSource === "string" && /^[a-f0-9]{16}$/.test(s.sync.graphSource))) &&
          text(s.sync.netId, 80) &&
          typeof s.sync.ready === "boolean" &&
          (s.sync.version === undefined || s.sync.version === 2) &&
          (s.sync.personaIds === undefined ||
            (array(s.sync.personaIds, 60) &&
              s.sync.personaIds.every((id) => text(id, 80)))) &&
          (s.sync.ignored === undefined ||
            (array(s.sync.ignored, 2000) &&
              s.sync.ignored.every((sentence) => text(sentence)))) &&
          (s.sync.background === undefined ||
            backgrounds.includes(s.sync.background)) &&
          array(s.sync.relations, 300) &&
          s.sync.relations.every(
            (r) =>
              record(r) &&
              text(r.from, 80) &&
              text(r.to, 80) &&
              text(r.label, 120),
          ) &&
          array(s.sync.names, 60) &&
          s.sync.names.every(
            (n) => record(n) && text(n.id, 80) && text(n.name, 80),
          ),
        "invalid sync snapshot",
      );
    }
    check(
      s.mangaSource === undefined || text(s.mangaSource, 1000000),
      "invalid manga source",
    );
    // Writing view stager board: sticky notes, reference images, pins. A malformed
    // board is dropped rather than rejecting the whole project.
    if (s.board !== undefined) {
      const b = s.board;
      const pos = (v) => Array.isArray(v) && v.length === 2 && v.every((n) => number(n, 0, 95));
      const okId = (v) => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(v);
      const link = (l) => l === null || l === undefined || (record(l) && ["persona", "card", "note"].includes(l.kind) && text(l.id, 80));
      // Persist a fixed coordinate reference so extending the canvas never
      // stretches existing content. Optional sizes are sanitized separately.
      if (record(b)) {
        if (b.space !== undefined && !(record(b.space) && number(b.space.width, 64, 20000) && number(b.space.height, 64, 20000))) delete b.space;
        if (b.stage !== undefined && !(record(b.stage) && number(b.stage.x, -1000000, 1000000) && number(b.stage.y, -1000000, 1000000) && number(b.stage.width, 200, 10000) && number(b.stage.height, 200, 10000))) delete b.stage;
        for (const [items, minHeight] of [[b.notes, 100], [b.images, 140]])
          if (Array.isArray(items)) for (const item of items) if (record(item)) {
            if (item.width !== undefined && !number(item.width, 160, 4000)) delete item.width;
            if (item.height !== undefined && !number(item.height, minHeight, 4000)) delete item.height;
          }
      }
      // an image's pin (optional) is dropped on its own when malformed
      if (record(b) && Array.isArray(b.images))
        for (const i of b.images) if (record(i)) {
          if (i.link !== undefined && i.link !== null && !link(i.link)) delete i.link;
          if (i.referenceOnly !== undefined && i.referenceOnly !== true) delete i.referenceOnly;
        }
      // a sticky card's kind, link address and library mark (all optional) are dropped on their own when malformed
      if (record(b) && Array.isArray(b.notes))
        for (const n of b.notes) {
          if (!record(n)) continue;
          if (n.kind !== undefined && !NOTE_KINDS.includes(n.kind)) delete n.kind;
          if (n.url !== undefined && (n.kind !== "link" || !okUrl(n.url))) delete n.url;
          if (n.fromLibrary !== undefined && n.fromLibrary !== true) delete n.fromLibrary;
        }
      const ok =
        record(b) &&
        (b.pos === undefined || (record(b.pos) && Object.entries(b.pos).every(([k, v]) => ["cast", "stage", "background", "action", "dialogue", "notes"].includes(k) && pos(v)))) &&
        array(b.notes ?? [], 60) &&
        (b.notes ?? []).every((n) => record(n) && okId(n.id) && text(n.text, 2000) && number(n.x, -100000, 100000) && number(n.y, -100000, 100000) && ["yellow", "pink", "blue", "green"].includes(n.color) && link(n.link)) &&
        array(b.images ?? [], 20) &&
        (b.images ?? []).every((i) => record(i) && okId(i.id) && typeof i.asset === "string" && Object.hasOwn(p.assets, i.asset) && text(i.caption ?? "", 300) && number(i.x, -100000, 100000) && number(i.y, -100000, 100000));
      if (!ok) delete s.board;
    }
    // The scene's background photo: the id of one of its board images, chosen with
    // "Use as background" (optional). Only this photo is ever sent to the image model
    // as the setting; a missing or dangling id is dropped.
    if (s.backgroundImage !== undefined && !(typeof s.backgroundImage === "string" && (s.board?.images || []).some((i) => record(i) && i.id === s.backgroundImage)))
      delete s.backgroundImage;
    // Stager choices (all optional; a malformed value is dropped, the project still opens).
    if (s.settingLocked !== undefined && typeof s.settingLocked !== "boolean") delete s.settingLocked;
    // Earlier local projects stored their setting as an asset rather than a board image.
    if (s.settingImage !== undefined && (typeof s.settingImage !== "string" || !Object.hasOwn(p.assets, s.settingImage))) delete s.settingImage;
    if (s.settingDescription !== undefined && !text(s.settingDescription, 2000)) delete s.settingDescription;
    if (s.expressions !== undefined) {
      if (!record(s.expressions)) delete s.expressions;
      else for (const [k, v] of Object.entries(s.expressions)) if (!people.has(k) || !EXPRESSIONS.includes(v)) delete s.expressions[k];
    }
    if (s.deletedPanelKeys !== undefined) {
      if (!array(s.deletedPanelKeys, MAX_DELETED_PANELS)) delete s.deletedPanelKeys;
      else s.deletedPanelKeys = [...new Set(s.deletedPanelKeys.filter(k => typeof k === "string" && /^[a-z0-9]{1,16}$/.test(k)))];
    }
    // Discard positions from the reverted free-drag lettering experiment.
    delete s.mangaLettering;
    // Speech and thought positions use bounded travel fractions, never raw offsets.
    // Rebuild maps so imported extras/prototypes cannot enter live placement.
    for (const [field, prefix] of [["mangaThoughtPositions", "t"], ["mangaSpeechPositions", "s"]]) {
      if (s[field] === undefined) continue;
      const source = s[field], positions = {};
      if (record(source) && Object.keys(source).length <= MAX_MANGA_ART_PER_SCENE) {
        for (const [panel, entries] of Object.entries(source)) {
          if (!/^[a-z0-9]{1,16}$/.test(panel) || ["constructor", "prototype"].includes(panel) ||
              !record(entries) || Object.keys(entries).length > 60) continue;
          const valid = {};
          for (const [key, position] of Object.entries(entries)) {
            if (!new RegExp(`^${prefix}(?:0|[1-9]\\d{0,2})$`).test(key) || Number(key.slice(1)) > 255 ||
                !record(position) || !number(position.x, 0, 1) || !number(position.y, 0, 1)) continue;
            valid[key] = normalizeBubblePosition(position);
          }
          if (Object.keys(valid).length) positions[panel] = valid;
        }
      }
      if (Object.keys(positions).length) s[field] = positions;
      else delete s[field];
    }
    // Fit pages records an explicit set of overlay bubbles. Its bounded
    // snapshot keeps subsequent dragging independent of page packing.
    if (s.mangaFitOverlays !== undefined) {
      const source = s.mangaFitOverlays, overlays = {};
      if (record(source) && Object.keys(source).length <= MAX_MANGA_ART_PER_SCENE) {
        for (const [panel, entries] of Object.entries(source)) {
          if (!/^[a-z0-9]{1,16}$/.test(panel) || ["constructor", "prototype"].includes(panel) ||
              !Array.isArray(entries) || entries.length > 60) continue;
          const valid = [...new Set(entries.filter(key => typeof key === "string" &&
            /^[st](?:0|[1-9]\d{0,2})$/.test(key) && Number(key.slice(1)) <= 255))];
          if (valid.length) overlays[panel] = valid;
        }
      }
      if (Object.keys(overlays).length) s.mangaFitOverlays = overlays;
      else delete s.mangaFitOverlays;
    }
    // A fitted picture retains its original asset for later fits and Undo.
    // This provenance is optional, bounded metadata, never an authored input.
    if (s.mangaArtFits !== undefined) {
      const source = s.mangaArtFits, fits = {};
      if (record(source) && Object.keys(source).length <= MAX_MANGA_ART_PER_SCENE) {
        for (const [key, fit] of Object.entries(source)) {
          if (!/^[a-z0-9]{1,16}$/.test(key) || ["constructor", "prototype"].includes(key) ||
              !record(fit) || typeof fit.sourceAsset !== "string" || !Object.hasOwn(p.assets, fit.sourceAsset) ||
              !text(fit.sourceStamp, 160) || !number(fit.targetAspect, .01, 100)) continue;
          fits[key] = { sourceAsset: fit.sourceAsset, sourceStamp: fit.sourceStamp, targetAspect: fit.targetAspect };
        }
      }
      if (Object.keys(fits).length) s.mangaArtFits = fits;
      else delete s.mangaArtFits;
    }
    // Bounded character-side corrections for generated pictures; no free offsets.
    if (s.mangaBubbleSides !== undefined) {
      if (!record(s.mangaBubbleSides) || Object.keys(s.mangaBubbleSides).length > MAX_MANGA_ART_PER_SCENE) delete s.mangaBubbleSides;
      else {
        for (const [key, sides] of Object.entries(s.mangaBubbleSides)) {
          if (!/^[a-z0-9]{1,16}$/.test(key) || !record(sides) || Object.keys(sides).length > 60) { delete s.mangaBubbleSides[key]; continue; }
          for (const [id, side] of Object.entries(sides))
            if (!people.has(id) || !["left", "center", "right"].includes(side)) delete sides[id];
          if (!Object.keys(sides).length) delete s.mangaBubbleSides[key];
        }
        if (!Object.keys(s.mangaBubbleSides).length) delete s.mangaBubbleSides;
      }
    }
    // Thought images are display assignments, independent of generated panel
    // art. Keep only bounded references to known characters and raster assets.
    if (s.mangaThoughtImages !== undefined) {
      if (!record(s.mangaThoughtImages) || Object.keys(s.mangaThoughtImages).length > MAX_MANGA_ART_PER_SCENE) delete s.mangaThoughtImages;
      else {
        for (const [key, images] of Object.entries(s.mangaThoughtImages)) {
          if (!/^[a-z0-9]{1,16}$/.test(key) || !record(images) || Object.keys(images).length > 60) { delete s.mangaThoughtImages[key]; continue; }
          for (const [id, asset] of Object.entries(images))
            if (!people.has(id) || typeof asset !== "string" || !Object.hasOwn(p.assets, asset)) delete images[id];
          if (!Object.keys(images).length) delete s.mangaThoughtImages[key];
        }
        if (!Object.keys(s.mangaThoughtImages).length) delete s.mangaThoughtImages;
      }
    }
    // null preserves an explicit choice to use the built-in drawing.
    if (s.mangaArt !== undefined) {
      if (!record(s.mangaArt)) delete s.mangaArt;
      else
        for (const [k, v] of Object.entries(s.mangaArt))
          if (!/^[a-z0-9]{1,16}$/.test(k) || (v !== null && (typeof v !== "string" || !Object.hasOwn(p.assets || {}, v)))) delete s.mangaArt[k];
      if (s.mangaArt && Object.keys(s.mangaArt).length > MAX_MANGA_ART_PER_SCENE) delete s.mangaArt;
    }
    if (s.mangaArtSources !== undefined) {
      if (!record(s.mangaArtSources) || Object.keys(s.mangaArtSources).length > MAX_MANGA_ART_PER_SCENE) delete s.mangaArtSources;
      else for (const [key, value] of Object.entries(s.mangaArtSources))
        if (!s.mangaArt?.[key] || typeof value !== "string" || !/^art-v[12]-[a-f0-9]{16}:[a-f0-9]{16}$/.test(value)) delete s.mangaArtSources[key];
    }
    if (s.storyScope !== undefined) {
      const { questions, source, ...scope } = s.storyScope || {};
      check(
        matchesSchema(scope, scopeSchema) &&
          array(questions, 8) &&
          questions.every((q) => text(q, 1000)) &&
          text(source, 200000),
        "invalid scene scope",
      );
    }
    check(array(s.panels, 100), "too many panels");
    ids(s.panels, "panels");
    for (const panel of s.panels)
      check(
        ["wide", "close", "two-shot"].includes(panel.shot) &&
          (!panel.focus || s.cast.includes(panel.focus)) &&
          (panel.cast === undefined ||
            (array(panel.cast, 60) &&
              panel.cast.every((id) => s.cast.includes(id)))) &&
          (panel.artworkStale === undefined ||
            typeof panel.artworkStale === "boolean") &&
          text(panel.caption, 20000) &&
          text(panel.dialogue, 20000) &&
          (panel.source === undefined || text(panel.source, 6000)) &&
          (panel.beat === undefined || text(panel.beat, 500)) &&
          (panel.visual === undefined || text(panel.visual, 1600)) &&
          (panel.setting === undefined || text(panel.setting, 1000)) &&
          number(panel.duration, 0.5, 30) &&
          motions.includes(panel.motion) &&
          (panel.status === undefined ||
            ["draft", "ready"].includes(panel.status)) &&
          (panel.illustration === undefined ||
            typeof panel.illustration === "boolean") &&
          (!panel.artwork || Object.hasOwn(p.assets, panel.artwork)) &&
          (panel.frame === undefined ||
            (record(panel.frame) &&
              number(panel.frame.x, -1000000, 1000000) &&
              number(panel.frame.y, -1000000, 1000000) &&
              number(panel.frame.width, 180, 1600) &&
              number(panel.frame.height, 220, 1600))),
        "invalid panel",
      );
  }
  // Restore validated review state locally; imported projects request a fresh review.
  if (restoreSuggestions) {
    check(array(p.suggestions, 2000), "invalid suggestions");
    ids(p.suggestions, "suggestions");
    for (const s of p.suggestions) {
      if (!s.baseScene) {
        s.status = "rejected";
        s.baseScene = "legacy review; request a fresh suggestion";
      }
      check(
        ["writing", "relation"].includes(s.kind) &&
          ["pending", "accepted", "rejected"].includes(s.status) &&
          scenes.has(s.sceneId) &&
          text(s.netId, 80) &&
          text(s.baseDraft) &&
          text(s.baseNet, 150000) &&
          text(s.baseScene, 100000) &&
          text(s.reason, 300),
        "invalid suggestion",
      );
      if (s.kind === "writing")
        check(
          text(s.text) && (s.replaceText === undefined || text(s.replaceText)),
          "invalid writing suggestion",
        );
      else
        check(
          people.has(s.from) &&
            people.has(s.to) &&
            s.from !== s.to &&
            text(s.label, 120) &&
            text(s.before, 120) &&
            text(s.excerpt) &&
            number(s.time, 0, 1100),
          "invalid relation suggestion",
        );
    }
  } else p.suggestions = [];
  // Writing view review state: pending graph → text suggestions and one text → graph
  // proposal. Restored only from local storage when well formed; imports start clean.
  const writingOk = (w) => {
    const sid = (v) => typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(v);
    const change = (c) =>
      record(c) &&
      ["persona_added", "persona_removed", "relation_added", "relation_changed", "relation_removed"].includes(c.type) &&
      ["from", "to", "personaId", "label", "previous"].every((k) => c[k] === undefined || c[k] === null || text(c[k], 120));
    const item = (i) =>
      record(i) &&
      sid(i.id) &&
      ["node", "bring", "relation", "remove"].includes(i.kind) &&
      ["pending", "accepted", "rejected"].includes(i.status) &&
      ["tempId", "personaId", "name", "from", "to", "label", "previous"].every((k) => i[k] === undefined || i[k] === null || text(i[k], 120)) &&
      (i.description === undefined || text(i.description, 600)) &&
      (i.evidence === undefined || text(i.evidence, 600)) &&
      (i.x === undefined || number(i.x, -10000, 10000)) &&
      (i.y === undefined || number(i.y, -10000, 10000));
    const baseOk = (b) =>
      record(b) &&
      array(b.personaIds, 60) &&
      b.personaIds.every((id) => people.has(id)) &&
      array(b.relations, 300) &&
      b.relations.every((r) => record(r) && text(r.from, 80) && text(r.to, 80) && text(r.label, 120) && (r.id === undefined || text(r.id, 80)));
    return (
      record(w) &&
      (w.syncDirection === undefined || ["graph", "writing"].includes(w.syncDirection)) &&
      (w.linkedText === undefined || (array(w.linkedText, 500) && w.linkedText.every(link =>
        record(link) && scenes.has(link.sceneId) && nets.has(link.netId) && text(link.text, 4000) &&
        ["from", "to", "personaId", "label"].every(k => link[k] === undefined || link[k] === null || text(link[k], 120))))) &&
      (w.netBase === undefined ||
        (record(w.netBase) &&
          Object.keys(w.netBase).length <= 100 &&
          Object.entries(w.netBase).every(([id, b]) => nets.has(id) && baseOk(b)))) &&
      array(w.suggestions, 500) &&
      w.suggestions.every(
        (s) =>
          record(s) && sid(s.id) && scenes.has(s.sceneId) && nets.has(s.netId) &&
          text(s.text, 2000) && text(s.key, 300) && text(s.from, 300) && change(s.change) &&
          (s.anchor === null || text(s.anchor)) &&
          array(s.history, 50) && s.history.every((h) => text(h, 2000)) &&
          number(s.variant, 0, 1000),
      ) &&
      (w.proposal === null ||
        (record(w.proposal) &&
          sid(w.proposal.id) &&
          number(w.proposal.time, 0, 1000) &&
          nets.has(w.proposal.baseNetId) &&
          (w.proposal.targetNetId === null || nets.has(w.proposal.targetNetId)) &&
          array(w.proposal.paras, 50) &&
          w.proposal.paras.every((x) => record(x) && scenes.has(x.sceneId) && text(x.text)) &&
          array(w.proposal.items, 100) &&
          w.proposal.items.every(item)))
    );
  };
  const syncTimeline = normalizeSyncTimeline(p.writing?.syncTimeline);
  const syncDirection = ["graph", "writing"].includes(p.writing?.syncDirection) ? p.writing.syncDirection : null;
  if (p.writing !== undefined && (!restoreSuggestions || !writingOk(p.writing)))
    p.writing = { suggestions: [], proposal: null };
  if (syncTimeline) p.writing.syncTimeline = syncTimeline;
  else if (record(p.writing)) delete p.writing.syncTimeline;
  if (syncDirection) p.writing.syncDirection = syncDirection;
  // The stager's library of saved cards (optional): malformed items are dropped.
  if (p.library !== undefined) {
    if (!Array.isArray(p.library)) delete p.library;
    else {
      const seen = new Set();
      p.library = p.library.filter((x) => {
        const ok = record(x) && typeof x.id === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(x.id) && !seen.has(x.id) &&
          NOTE_KINDS.includes(x.kind) && text(x.text, 2000) && ["yellow", "pink", "blue", "green"].includes(x.color) &&
          (x.url === undefined || (x.kind === "link" && okUrl(x.url)));
        if (ok) seen.add(x.id);
        return ok;
      }).slice(0, LIBRARY_MAX);
    }
  }
  return p;
}
