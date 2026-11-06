import {
  activeNet,
  copy,
  netAt,
  setRelation,
  uid,
  validateProject,
} from "./model.js";
import {
  sceneStoryContext,
  storyFingerprint,
  validateGraphSyncDraft,
} from "./story-assistant.js";
import { finalizeReviewedScene, syncChanges, mangaSource } from "./sync.js";
import { validateSceneSync } from "./story-schema.js";
const pair = (r) => [r.from, r.to].sort().join(":");
const edges = (items) =>
  JSON.stringify(items.map((r) => [pair(r), r.label.toLowerCase()]).sort());
export function syncBaseline(scene) {
  return {
    draft: scene.sync?.draft || "",
    relations: (scene.sync?.relations || []).map(({ from, to, label }) => ({
      from,
      to,
      label,
    })),
    personaIds: [...(scene.sync?.personaIds || [])],
    names: copy(scene.sync?.names || []),
  };
}
export function syncIntent(project, scene) {
  const base = syncBaseline(scene),
    net = activeNet(project, scene.start);
  const textChanged = base.draft !== scene.draft;
  const graphChanged =
    edges(base.relations) !== edges(net.relations) ||
    JSON.stringify([...base.personaIds].sort()) !==
      JSON.stringify([...net.personaIds].sort()) ||
    base.names.some((old) =>
      project.personas.some((p) => p.id === old.id && p.name !== old.name),
    );
  return {
    textChanged,
    graphChanged,
    authority:
      !scene.draft.trim() && !base.draft.trim() && net.personaIds.length
        ? "graph"
        : graphChanged
          ? textChanged
            ? "merge"
            : "graph"
          : "text",
  };
}
export const sceneSyncFingerprint = (project, scene) =>
  JSON.stringify({
    story: storyFingerprint(project, scene),
    baseline: syncBaseline(scene),
  });
export function planSceneSync(
  project,
  sceneId,
  proposal,
  expectedSource,
  authority,
  direction = "",
) {
  const original = project.scenes.find((s) => s.id === sceneId);
  if (!original || sceneSyncFingerprint(project, original) !== expectedSource)
    throw new Error(
      "The scene or graph changed. Sync again before applying this review.",
    );
  validateSceneSync(
    proposal,
    sceneStoryContext(project, original),
    authority,
    direction,
    syncBaseline(original),
  );
  if (authority === "graph")
    validateGraphSyncDraft(
      proposal,
      sceneStoryContext(project, original),
      syncBaseline(original),
    );
  if (proposal.questions.length)
    throw new Error(
      "Answer the relationship questions before applying this scene.",
    );
  const next = copy(project),
    scene = next.scenes.find((s) => s.id === sceneId);
  const oldPanels = [...scene.panels];
  const colors = ["#67887c", "#9a7d99", "#a88261", "#7289a1"];
  for (const p of proposal.newPersonas)
    next.personas.push({
      id: p.id,
      name: p.name,
      role: p.role,
      description: p.description,
      hair: "short",
      color: colors[next.personas.length % colors.length],
    });
  let net = activeNet(next, scene.start);
  const incoming = [
    ...new Set([
      ...proposal.newPersonas.map((p) => p.id),
      ...proposal.panelPlan.flatMap((p) => p.cast),
      ...proposal.relationshipUpdates
        .filter((r) => r.operation === "set")
        .flatMap((r) => [r.from, r.to]),
    ]),
  ];
  if (
    authority === "graph" &&
    incoming.some((id) => !net.personaIds.includes(id))
  )
    throw new Error(
      "A graph-to-story panel includes a persona outside this relation net.",
    );
  const changed = proposal.relationshipUpdates.filter((r) =>
    r.operation === "remove"
      ? net.relations.some((old) => pair(old) === pair(r))
      : !net.relations.some(
          (old) =>
            pair(old) === pair(r) &&
            old.label.toLowerCase() === r.label.toLowerCase(),
        ),
  );
  if (changed.length || incoming.some((id) => !net.personaIds.includes(id))) {
    if (net.time < scene.start) net = netAt(next, scene.start, scene.title);
    for (const id of incoming)
      if (!net.personaIds.includes(id)) {
        net.personaIds.push(id);
        net.nodes[id] = [25 + (net.personaIds.length % 3) * 25, 70];
      }
    for (const r of changed)
      if (r.operation === "remove")
        net.relations = net.relations.filter((old) => pair(old) !== pair(r));
      else setRelation(next, net, r.from, r.to, r.label);
  }
  scene.draft = proposal.draft;
  const setting = proposal.scope.setting.trim();
  const supportedSetting = [
    "village",
    "forest",
    "station",
    "rooftop",
    "city",
  ].filter((value) => new RegExp(`\\b${value}\\b`, "i").test(setting));
  if (supportedSetting.length === 1) scene.background = supportedSetting[0];
  scene.cast = [
    ...new Set([
      ...scene.cast.filter((id) => net.personaIds.includes(id)),
      ...incoming,
    ]),
  ];
  scene.placements = scene.cast.map(
    (id, i) =>
      scene.placements.find((p) => p.id === id) || {
        id,
        x: 20 + (i % 3) * 27,
        y: 30,
        scale: 1,
      },
  );
  const used = new Set();
  scene.panels = proposal.panelPlan.map((p, i) => {
    const prior = oldPanels.find(
      (old) =>
        !used.has(old.id) &&
        old.caption === p.caption &&
        old.dialogue === p.dialogue &&
        old.visual === p.visual,
    );
    if (prior) used.add(prior.id);
    return {
      ...(prior || {}),
      id: prior?.id || uid("panel"),
      source: p.source,
      beat: p.beat,
      visual: p.visual,
      setting:
        setting && !/^not established\.?$/i.test(setting)
          ? setting
          : scene.background,
      shot: p.shot,
      cast: [...p.cast],
      focus: p.focus,
      caption: p.caption,
      dialogue: p.dialogue,
      duration: prior?.duration || 3,
      motion: prior?.motion || (i === 0 ? "push-in" : "still"),
      illustration: true,
      artworkStale: !!prior?.artwork,
    };
  });
  scene.mangaSource = mangaSource(next, scene); // Finalize the approved panels without paragraph rebuilding.
  finalizeReviewedScene(next, scene);
  scene.storyScope = {
    ...copy(proposal.scope),
    questions: [],
    source: storyFingerprint(next, scene),
  };
  validateProject(next, { restoreSuggestions: true });
  return {
    project: next,
    netId: net.id,
    changes: syncChanges(project, next, sceneId),
    addedCast: scene.cast
      .filter((id) => !original.cast.includes(id))
      .map((id) => next.personas.find((p) => p.id === id).name),
    savedArtwork: oldPanels.filter((p) => p.artwork && !used.has(p.id)).length,
  };
}
