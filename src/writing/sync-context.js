import { activeNet, EXPRESSIONS } from "../model.js";
import { sceneBoardText } from "./scene-board-context.js";

/** Only explicit expressions on this scene's staged, available characters guide prose. */
export function sceneExpressions(project, scene) {
  const available = new Set(activeNet(project, scene.start).personaIds);
  const known = new Set(project.personas.map(persona => persona.id));
  return [...new Set(scene.cast || [])].filter(id => available.has(id) && known.has(id) &&
    EXPRESSIONS.includes(scene.expressions?.[id])).sort().map(personaId =>
    ({ personaId, expression: scene.expressions[personaId] }));
}

/** Authored scene guidance only; coordinates, image bytes and generated art are not prose edits. */
export function sceneGraphContext(project, scene) {
  const nets = [...project.nets].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  const active = activeNet(project, scene.start);
  const interval = nets.filter(net => net.id === active.id ||
    (net.time > scene.start && net.time < scene.start + scene.duration));
  const ids = new Set([...interval.flatMap(net => net.personaIds), ...(scene.cast || [])]);
  const expressions = sceneExpressions(project, scene);
  return {
    nets: interval.map(net => net.id),
    personas: project.personas.filter(persona => ids.has(persona.id)).map(({ id, name, role, description }) =>
      ({ id, name, role: role || "", description: description || "" })).sort((a, b) => a.id.localeCompare(b.id)),
    cast: [...(scene.cast || [])].sort(),
    // Keep existing expression-free baselines stable when upgrading a saved story.
    ...(expressions.length ? { expressions } : {}),
    background: scene.background || "", settingDescription: scene.settingDescription || "",
    notes: scene.notes || "", boardContext: sceneBoardText(project, scene),
  };
}

/** Compact persisted comparison key, not a security or content-integrity hash. */
export function sceneGraphSource(project, scene) {
  const value = JSON.stringify(sceneGraphContext(project, scene));
  let first = 2166136261, second = 3339675911;
  for (let i = 0; i < value.length; i++) {
    first = Math.imul(first ^ value.charCodeAt(i), 16777619);
    second = Math.imul(second ^ value.charCodeAt(i), 2246822519);
  }
  return [first, second].map(n => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

export function initializeSyncContext(project) {
  for (const scene of project.scenes) if (scene.sync && scene.sync.graphSource === undefined)
    scene.sync.graphSource = sceneGraphSource(project, scene);
}

export function settleSyncContext(project) {
  for (const scene of project.scenes) if (scene.sync) scene.sync.graphSource = sceneGraphSource(project, scene);
}

export function syncContextChanges(project) {
  return project.scenes.filter(scene => typeof scene.sync?.graphSource === "string" &&
    scene.sync.graphSource !== sceneGraphSource(project, scene)).map(scene => scene.id);
}
