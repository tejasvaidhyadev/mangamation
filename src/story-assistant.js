import {
  activeNet,
  netWindow,
  copy,
  netAt,
  setRelation,
  mentions,
  validateProject,
} from "./model.js";
import {
  finalizeReviewedScene,
  syncChanges,
  relationStatements,
} from "./sync.js";
import { validateRevision, SceneSyncValidationError } from "./story-schema.js";

export function sceneGraphEdits(context, baseline) {
  const pair = (r) => [r.from, r.to].sort().join(":");
  const before = new Map(baseline.relations.map((r) => [pair(r), r]));
  const after = new Map(context.net.relationships.map((r) => [pair(r), r]));
  const statements = relationStatements(context.scene.draft, context.personas);
  const name = (id) =>
    context.personas.find((p) => p.id === id)?.name ||
    baseline.names?.find((p) => p.id === id)?.name ||
    id;
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) => {
    const old = before.get(key),
      current = after.get(key);
    if (old?.label.toLowerCase() === current?.label.toLowerCase()) return [];
    const relation = current || old;
    return [
      {
        from: relation.from,
        fromName: name(relation.from),
        to: relation.to,
        toName: name(relation.to),
        previous: old?.label || null,
        current: current?.label || null,
        passagesToRevise: statements
          .filter(
            (r) =>
              pair(r) === key &&
              r.label.toLowerCase() === old?.label.toLowerCase() &&
              !/\b(once|used to|formerly|previously|had been|no longer)\b/i.test(
                r.sentence,
              ),
          )
          .map((r) => r.sentence),
      },
    ];
  });
}

export function validateGraphSyncDraft(revision, context, baseline) {
  if (revision.questions.length) return;
  const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
  for (const edit of sceneGraphEdits(context, baseline))
    if (
      edit.passagesToRevise.some((sentence) =>
        normalize(revision.draft).includes(normalize(sentence)),
      )
    )
      throw new SceneSyncValidationError(
        "The model kept a sentence that contradicts your graph edit. The writing has not been synced.",
      );
}

export function sceneStoryContext(project, scene) {
  const net = activeNet(project, scene.start);
  const neighbors = [...project.scenes].sort(
    (a, b) => a.start - b.start || a.track - b.track,
  );
  const i = neighbors.findIndex((s) => s.id === scene.id);
  return {
    projectTitle: project.title,
    scene: {
      id: scene.id,
      title: scene.title,
      start: scene.start,
      duration: scene.duration,
      background: scene.background,
      cast: [...scene.cast],
      draft: scene.draft,
      action: scene.action.slice(0, 4000),
      dialogue: scene.dialogue.slice(0, 4000),
      notes: scene.notes.slice(0, 4000),
    },
    net: {
      id: net.id,
      label: net.label,
      time: net.time,
      until: netWindow(project, net).end,
      personaIds: [...net.personaIds],
      relationships: net.relations.map(({ from, to, label }) => ({
        from,
        to,
        label,
      })),
    },
    personas: project.personas.map(({ id, name, role, description }) => ({
      id,
      name,
      role,
      description: description.slice(0, 600),
    })),
    adjacentScenes: [neighbors[i - 1], neighbors[i + 1]]
      .filter(Boolean)
      .map((s) => ({
        title: s.title,
        start: s.start,
        draftExcerpt: s.draft.slice(0, 1200),
      })),
  };
}
export const storyFingerprint = (project, scene) =>
  JSON.stringify(sceneStoryContext(project, scene));
export function planStoryRevision(project, sceneId, proposal, expectedSource) {
  const original = project.scenes.find((s) => s.id === sceneId);
  if (!original || storyFingerprint(project, original) !== expectedSource)
    throw new Error(
      "This scene or its context changed. Request a new revision before applying it.",
    );
  validateRevision(proposal, project.personas);
  const next = copy(project),
    scene = next.scenes.find((s) => s.id === sceneId);
  let net = activeNet(next, scene.start);
  const changes = proposal.relationshipUpdates.filter(
    (r) =>
      !net.relations.some(
        (old) =>
          [old.from, old.to].sort().join(":") ===
            [r.from, r.to].sort().join(":") &&
          old.label.toLowerCase() === r.label.toLowerCase(),
      ),
  );
  if (changes.length) {
    if (net.time < scene.start) net = netAt(next, scene.start, scene.title);
    for (const r of changes) {
      for (const id of [r.from, r.to])
        if (!net.personaIds.includes(id)) {
          net.personaIds.push(id);
          net.nodes[id] = [20 + net.personaIds.length * 12, 65];
        }
      setRelation(next, net, r.from, r.to, r.label);
    }
  }
  scene.draft = proposal.draft;
  scene.cast = [
    ...new Set([
      ...scene.cast,
      ...changes.flatMap((r) => [r.from, r.to]),
      ...next.personas
        .filter(
          (p) => net.personaIds.includes(p.id) && mentions(scene.draft, p.name),
        )
        .map((p) => p.id),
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
  finalizeReviewedScene(next, scene);
  scene.storyScope = {
    ...copy(proposal.scope),
    questions: [...proposal.questions],
    source: storyFingerprint(next, scene),
  };
  validateProject(next, { restoreSuggestions: true });
  return {
    project: next,
    changes: syncChanges(project, next, sceneId),
    netId: net.id,
  };
}
