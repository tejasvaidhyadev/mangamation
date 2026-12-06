import {
  activeNet,
  buildPanels,
  copy,
  mentions,
  netAt,
  relationSentence,
  setRelation,
} from "./model.js";
import { initializeSyncContext, sceneGraphSource } from "./writing/sync-context.js";

const keyFor = (r) => [r.from, r.to].sort().join(":");
const labelOf = (r) => r?.label?.toLowerCase() || "";
const rules = [
  [
    /\b(no longer trust|distrust|betray\w*|doubt\w*|cannot trust|can’t trust|can't trust|trust.*fracture)\b/i,
    "Distrust",
  ],
  [
    /\b(ally|allies|alliance|travel together|go together|join forces)\b/i,
    "Allies",
  ],
  [/\b(rival|rivals)\b/i, "Rivals"],
  [/\b(enemy|enemies)\b/i, "Enemies"],
  [/\b(stranger|strangers|never met|do not know)\b/i, "Strangers"],
  [/\b(friend|friends|friendship)\b/i, "Friends"],
  [/\bmentor\b/i, "Mentor"],
];

// Deliberately require two explicit known names. Never guess pronouns or new personas.
export function relationStatements(draft, people) {
  return draft.split(/(?<=[.!?])\s+|\n+/).flatMap((sentence) => {
    const named = people.filter((p) => mentions(sentence, p.name));
    if (named.length !== 2) return [];
    const custom = /^The relationship between .+ is (.+?)[.!?]?$/i.exec(
      sentence.trim(),
    );
    const rule = custom
      ? [null, custom[1]]
      : rules.find(([pattern]) => pattern.test(sentence));
    if (
      !rule ||
      (rule[1] !== "Distrust" &&
        rule[1] !== "Strangers" &&
        /\b(not|never|no longer|aren't|aren’t|cannot|can't|can’t)\b/i.test(
          sentence,
        ))
    )
      return [];
    // Preserve the subject/object direction of mentor statements.
    const ordered = [...named].sort(
      (a, b) =>
        sentence.toLowerCase().indexOf(a.name.toLowerCase()) -
        sentence.toLowerCase().indexOf(b.name.toLowerCase()),
    );
    return [
      { from: ordered[0].id, to: ordered[1].id, label: rule[1], sentence },
    ];
  });
}
export function relationshipIssues(project, scene, draft = scene.draft) {
  const parsed = new Set(
    relationStatements(draft, project.personas).map((r) => r.sentence.trim()),
  );
  const ignored = scene.sync?.ignored || [];
  return [...new Set(draft.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()))]
    .filter(
      (s) =>
        s &&
        !parsed.has(s) &&
        !ignored.includes(s) &&
        rules.some(([pattern]) => pattern.test(s)),
    )
    .map((sentence) => ({
      sentence,
      named: project.personas
        .filter((p) => mentions(sentence, p.name))
        .map((p) => p.id),
    }));
}
function snapshot(project, scene, ready = false, ignored = []) {
  const net = activeNet(project, scene.start);
  return {
    netId: net.id,
    background: scene.background,
    draft: scene.draft,
    dialogue: scene.dialogue,
    action: scene.action,
    graphSource: sceneGraphSource(project, scene),
    relations: copy(net.relations),
    personaIds: [...net.personaIds],
    names: project.personas.map(({ id, name }) => ({ id, name })),
    ready,
    version: 2,
    ignored,
  };
}
export function initializeSync(project) {
  for (const scene of project.scenes) {
    scene.sync ??= snapshot(project, scene);
    scene.sync.dialogue ??= scene.dialogue;
    scene.sync.action ??= scene.action;
  }
  initializeSyncContext(project);
}
export function mangaSource(project, scene) {
  const net = activeNet(project, scene.start);
  return JSON.stringify({
    duration: scene.duration,
    draft: scene.draft,
    action: scene.action,
    dialogue: scene.dialogue,
    notes: scene.notes,
    background: scene.background,
    cast: scene.cast,
    personas: project.personas.filter((p) => net.personaIds.includes(p.id)),
    relations: net.relations,
  });
}
export function needsSync(project, scene) {
  if (!scene) return false;
  const net = activeNet(project, scene.start),
    base = scene.sync;
  return (
    !base?.ready ||
    base.version !== 2 ||
    (!scene.panels.length && Boolean(scene.draft.trim())) ||
    base.draft !== scene.draft ||
    base.netId !== net.id ||
    JSON.stringify(base.relations) !== JSON.stringify(net.relations) ||
    scene.mangaSource !== mangaSource(project, scene)
  );
}
export function syncStatus(project, scene) {
  if (!scene) return "Choose a scene to sync";
  if (relationshipIssues(project, scene).length)
    return "Relationship wording needs review";
  if (!needsSync(project, scene)) {
    if (scene.panels.some((p) => p.artwork && p.artworkStale))
      return "Story & graph synced · refresh changed artwork";
    if (scene.panels.some((p) => !p.artwork))
      return scene.panels.some((p) => p.visual)
        ? "Story & graph synced · manga plan ready"
        : "Basic sync complete · layout preview";
    return "Story, graph & artwork up to date";
  }
  const text = scene.sync?.draft !== scene.draft;
  const net = activeNet(project, scene.start);
  const graph =
    scene.sync?.netId !== net.id ||
    JSON.stringify(scene.sync?.relations) !== JSON.stringify(net.relations);
  return text && graph
    ? "Text & graph changed · Sync to review"
    : text
      ? "Text changed · Sync to review"
      : graph
        ? "Graph changed · Sync to review"
        : "Sync to review manga updates";
}
export function refreshPanels(project, scene) {
  const source = mangaSource(project, scene);
  if (source === scene.mangaSource && scene.panels.length) return;
  const old = [...scene.panels],
    used = new Set(),
    built = buildPanels(project, scene);
  // Reserve all exact matches first, so inserting a paragraph cannot steal another panel's art.
  const matches = built.map((next) => {
    const previous = old.find(
      (p) =>
        !used.has(p.id) &&
        p.caption === next.caption &&
        p.dialogue === next.dialogue,
    );
    if (previous) used.add(previous.id);
    return previous;
  });
  scene.panels = built.map((next, i) => {
    const previous =
      matches[i] ||
      (old.length === built.length && old[i] && !used.has(old[i].id)
        ? old[i]
        : undefined);
    if (!previous) return next;
    used.add(previous.id);
    return {
      ...previous,
      source: next.source,
      beat: next.beat,
      visual: next.visual,
      setting: next.setting,
      caption: next.caption,
      dialogue: next.dialogue,
      cast: next.cast,
      focus: next.cast.includes(previous.focus) ? previous.focus : next.focus,
      illustration: previous.artwork ? previous.illustration : true,
      artworkStale: Boolean(
        previous.artwork &&
        (previous.artworkStale || source !== scene.mangaSource),
      ),
    };
  });
  scene.mangaSource = source;
}
/**
 * Keep each scene's panels in step with its story, as part of the edit that changed
 * it: called with the project as it was before the edit, it refreshes only scenes
 * whose manga source this edit changed (or new scenes). Untouched scenes, including
 * those of an old project that has only been opened, keep their stored panels.
 */
export function refreshChangedPanels(before, project) {
  for (const scene of project.scenes) {
    const old = before?.scenes?.find((s) => s.id === scene.id);
    if (old && mangaSource(before, old) === mangaSource(project, scene)) continue;
    refreshPanels(project, scene);
  }
}
function replaceName(text, old, name) {
  const escaped = old.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu"),
    () => name,
  );
}

export function finalizeReviewedScene(project, scene) {
  initializeSync(project);
  refreshPanels(project, scene);
  const ignored = [
    ...new Set([
      ...(scene.sync.ignored || []).filter((line) =>
        scene.draft.includes(line),
      ),
      ...relationshipIssues(project, scene).map((issue) => issue.sentence),
    ]),
  ];
  scene.sync = snapshot(project, scene, true, ignored);
}

// Work on a copy: conflicts, validation failures, or Cancel leave authored data untouched.
export function planSync(
  project,
  sceneId,
  resolutions = {},
  clarifications = {},
) {
  const next = copy(project),
    scene = next.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error("Choose a scene to sync.");
  initializeSync(next);
  const base = scene.sync;
  let net = activeNet(next, scene.start);
  const people = next.personas;
  let draft =
    scene.draft.trim() || base.ready || base.draft.trim()
      ? scene.draft
      : [scene.action, scene.dialogue].filter(Boolean).join("\n\n");
  for (const person of people) {
    const previous = base.names.find((p) => p.id === person.id);
    if (previous && previous.name !== person.name)
      draft = replaceName(draft, previous.name, person.name);
  }
  const issues = relationshipIssues(next, scene, draft);
  const unresolved = issues.filter((issue) => !clarifications[issue.sentence]);
  if (unresolved.length)
    return { issues: unresolved, conflicts: [], project: null };
  const ignored = (base.ignored || []).filter((sentence) =>
    draft.includes(sentence),
  );
  for (const issue of issues) {
    const choice = clarifications[issue.sentence];
    if (choice.ignore) {
      ignored.push(issue.sentence);
      continue;
    }
    if (
      !people.some((p) => p.id === choice.from) ||
      !choice.targets?.length ||
      !choice.label?.trim() ||
      choice.label.length > 120
    )
      throw new Error(
        "Choose the personas and a relationship, or keep this sentence as prose.",
      );
    const targets = [...new Set(choice.targets)];
    if (
      targets.some(
        (id) => id === choice.from || !people.some((p) => p.id === id),
      )
    )
      throw new Error(
        "Choose a different persona for each end of a relationship.",
      );
    draft = draft.replace(issue.sentence, () =>
      targets
        .map((to) =>
          relationSentence(next, {
            from: choice.from,
            to,
            label: choice.label.trim(),
          }),
        )
        .join(" "),
    );
  }
  const previouslyPresent = base.personaIds || [
    ...new Set(base.relations.flatMap((r) => [r.from, r.to])),
  ];
  for (const statement of relationStatements(draft, base.names)) {
    if (
      [statement.from, statement.to].some(
        (id) => previouslyPresent.includes(id) && !net.personaIds.includes(id),
      )
    )
      draft = draft.replace(statement.sentence, "");
  }
  const mentioned = people
    .filter(
      (p) =>
        mentions(draft, p.name) &&
        (!previouslyPresent.includes(p.id) || net.personaIds.includes(p.id)),
    )
    .map((p) => p.id);
  const cast = new Set([
    ...scene.cast.filter((id) => net.personaIds.includes(id)),
    ...mentioned,
    ...net.relations
      .filter(
        (r) =>
          !base.relations.some(
            (old) => keyFor(old) === keyFor(r) && labelOf(old) === labelOf(r),
          ),
      )
      .flatMap((r) => [r.from, r.to]),
  ]);
  const statements = relationStatements(draft, people);
  const oldStatements = relationStatements(base.draft, base.names);
  const text = new Map(statements.map((r) => [keyFor(r), r]));
  const oldText = new Map(oldStatements.map((r) => [keyFor(r), r]));
  const graph = new Map(
    net.relations
      .filter((r) => cast.has(r.from) && cast.has(r.to))
      .map((r) => [keyFor(r), r]),
  );
  const oldGraph = new Map(base.relations.map((r) => [keyFor(r), r]));
  const keys = new Set([...graph.keys(), ...text.keys(), ...oldText.keys()]);
  const conflicts = [],
    resolved = new Map();
  for (const key of keys) {
    const g = graph.get(key),
      t = text.get(key),
      bg = oldGraph.get(key),
      bt = oldText.get(key);
    const graphChanged = base.netId !== net.id || labelOf(g) !== labelOf(bg);
    // Removing or rephrasing a sentence is not evidence that an edge was deleted.
    const textChanged = Boolean(t) && labelOf(t) !== labelOf(bt);
    const ambiguous =
      new Set(statements.filter((r) => keyFor(r) === key).map(labelOf)).size >
      1;
    if (ambiguous)
      throw new Error(
        "The text gives this pair more than one relationship. Keep one current relationship, then Sync again.",
      );
    const conflict =
      (graphChanged && textChanged && labelOf(g) !== labelOf(t)) ||
      (!base.ready &&
        !graphChanged &&
        !textChanged &&
        t &&
        labelOf(g) !== labelOf(t));
    if (conflict && !resolutions[key]) {
      const r = t || g || bt;
      conflicts.push({
        key,
        from: r.from,
        to: r.to,
        text: t?.label || "No relationship",
        graph: g?.label || "No relationship",
      });
      continue;
    }
    const choice = conflict
      ? resolutions[key] === "text"
        ? t
        : g
      : textChanged && !graphChanged
        ? t
        : g || (!base.ready ? t : undefined);
    resolved.set(key, choice);
  }
  if (conflicts.length) return { issues: [], conflicts, project: null };
  const graphChanges = [...resolved].filter(
    ([key, r]) => labelOf(r) !== labelOf(graph.get(key)),
  );
  const newPersonas = [...cast].filter((id) => !net.personaIds.includes(id));
  if (graphChanges.length || newPersonas.length) {
    if (net.time < scene.start) net = netAt(next, scene.start, scene.title);
    for (const id of newPersonas) {
      net.personaIds.push(id);
      net.nodes[id] = [25 + (net.personaIds.length % 3) * 25, 70];
    }
    for (const [key, relation] of graphChanges) {
      if (relation)
        setRelation(next, net, relation.from, relation.to, relation.label);
      else net.relations = net.relations.filter((r) => keyFor(r) !== key);
    }
  }
  // Replace only explicit relationship sentences; unrelated prose and dialogue remain intact.
  for (const [key, relation] of resolved) {
    const passages = statements.filter((r) => keyFor(r) === key);
    if (passages.length) {
      let kept = false;
      for (const passage of passages) {
        if (relation && labelOf(passage) === labelOf(relation)) {
          kept = true;
          continue;
        }
        draft = draft.replace(passage.sentence, () =>
          relation && !kept ? relationSentence(next, relation) : "",
        );
        kept = true;
      }
    } else if (
      relation &&
      (!base.ready || labelOf(relation) !== labelOf(oldGraph.get(key)))
    )
      draft = [draft.trim(), relationSentence(next, relation)]
        .filter(Boolean)
        .join("\n\n");
  }
  draft = draft.replace(/\n{3,}/g, "\n\n").trim();
  if (draft.length > 20000)
    throw new Error(
      "Sync would exceed this scene’s text limit. Shorten the draft first.",
    );
  // Use an unambiguous supported setting in changed text; keep an explicitly edited stage setting.
  if (
    (!base.ready || base.draft !== draft) &&
    (!base.background || base.background === scene.background)
  ) {
    const settings = [
      ["station", /\b(station|platform)\b/i],
      ["forest", /\b(forest|woods)\b/i],
      ["rooftop", /\brooftop\b/i],
      ["city", /\b(city|downtown)\b/i],
      ["village", /\bvillage\b/i],
    ].filter(([, pattern]) => pattern.test(draft));
    if (settings.length === 1) scene.background = settings[0][0];
  }
  scene.draft = draft;
  scene.cast = [...cast];
  scene.placements = scene.cast.map(
    (id, i) =>
      scene.placements.find((p) => p.id === id) || {
        id,
        x: 20 + (i % 3) * 27,
        y: 30,
        scale: 1,
      },
  );
  refreshPanels(next, scene);
  scene.sync = snapshot(next, scene, true, ignored);
  // Existing suggestions are superseded only for the scene explicitly synchronized.
  for (const suggestion of next.suggestions.filter(
    (s) => s.sceneId === sceneId && s.status === "pending",
  ))
    suggestion.status = "rejected";
  return {
    issues: [],
    conflicts: [],
    project: next,
    netId: net.id,
    panelCount: scene.panels.length,
    changes: syncChanges(project, next, sceneId),
  };
}

export function syncChanges(before, after, sceneId) {
  const old = before.scenes.find((s) => s.id === sceneId),
    scene = after.scenes.find((s) => s.id === sceneId);
  const oldNet = activeNet(before, old.start),
    net = activeNet(after, scene.start);
  const name = (id) => after.personas.find((p) => p.id === id)?.name || id;
  const prior = new Map(oldNet.relations.map((r) => [keyFor(r), r]));
  const current = new Map(net.relations.map((r) => [keyFor(r), r]));
  const relationships = [
    ...new Set([...prior.keys(), ...current.keys()]),
  ].flatMap((key) => {
    const a = prior.get(key),
      b = current.get(key),
      r = b || a;
    return labelOf(a) === labelOf(b)
      ? []
      : [
          `${name(r.from)} ↔ ${name(r.to)}: ${a?.label || "None"} → ${b?.label || "None"}`,
        ];
  });
  const affectedScenes = before.scenes
    .filter(
      (s) =>
        s.id !== sceneId &&
        JSON.stringify(activeNet(before, s.start)) !==
          JSON.stringify(activeNet(after, s.start)),
    )
    .map((s) => s.title);
  return {
    relationships,
    addedPersonas: net.personaIds
      .filter((id) => !oldNet.personaIds.includes(id))
      .map(name),
    newNet: net.id !== oldNet.id,
    background:
      old.background !== scene.background
        ? `${old.background} → ${scene.background}`
        : null,
    textChanged: old.draft !== scene.draft,
    affectedScenes,
  };
}

export function imagePrompt(
  project,
  scene,
  panel,
  { prompt = "", style = "Manga ink" } = {},
) {
  const net = activeNet(project, scene.start);
  const people = project.personas.filter(
    (p) => scene.cast.includes(p.id) && net.personaIds.includes(p.id),
  );
  const relations = net.relations.filter(
    (r) =>
      people.some((p) => p.id === r.from) && people.some((p) => p.id === r.to),
  );
  const visible = people.filter((p) =>
    (panel.cast || scene.cast).includes(p.id),
  );
  return [
    `Scene: ${scene.title}. Setting: ${panel.setting || scene.background}. Shot: ${panel.shot}.`,
    "Draw one manga panel with clear visual storytelling, consistent character identity and readable staging. Do not draw lettering; the app adds the approved dialogue and captions. Leave space at the upper right for dialogue when present and along the lower edge for captions.",
    "If a reference image is supplied, preserve character appearance, clothing and ink style. Depict THIS panel’s action and framing, not a copy of the reference composition.",
    panel.beat ? `This panel's visual beat: ${panel.beat}` : "",
    panel.visual ? `Draw this specific moment: ${panel.visual}` : "",
    panel.source ? `Source passage: ${panel.source.slice(0, 600)}` : "",
    `Panel text:\n${[panel.caption, panel.dialogue].filter(Boolean).join("\n").slice(0, 1200)}`,
    `Scene text:\n${scene.draft.slice(0, 1000)}`,
    `Visible personas in this panel (draw only these people):\n${
      visible.length
        ? visible
            .map((p) => `${p.name}: ${p.description || p.role}`)
            .join("\n")
            .slice(0, 1200)
        : "None. Show the setting without characters."
    }`,
    `Relationships (context only; do not add off-panel characters):\n${relations
      .map((r) => relationSentence(project, r))
      .join("\n")
      .slice(0, 900)}`,
    `Visual notes: ${scene.notes.slice(0, 400)}`,
    prompt ? `Additional direction: ${prompt.slice(0, 1200)}` : "",
    style !== "No added style" ? `Style: ${style}.` : "",
    "Illustrate this panel consistently with the named personas, relationships and scene text. Do not add lettering, captions or speech bubbles.",
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 8000);
}
