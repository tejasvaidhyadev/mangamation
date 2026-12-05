// Only authored meaning changes the direction. Moving graph nodes, changing
// artwork or opening a review must not reverse the user's next Sync.
import { sceneGraphSource } from "./sync-context.js";

export function syncEditState(project) {
  const sorted = (items) => [...items].sort((a, b) => a.id.localeCompare(b.id));
  return {
    graph: JSON.stringify({
      personas: sorted(project.personas).map(({ id, name, role, description }) => ({ id, name, role, description })),
      nets: sorted(project.nets).map(({ id, time, personaIds, relations }) => ({
        id, time, personaIds: [...personaIds].sort(),
        relations: sorted(relations).map(({ id, from, to, label }) => ({ id, from, to, label })),
      })),
      actions: sorted(project.scenes).map(({ id, action }) => ({ id, action: action || "" })),
      context: sorted(project.scenes).map(scene => ({ id: scene.id, source: sceneGraphSource(project, scene) })),
    }),
    writing: JSON.stringify(sorted(project.scenes).map(({ id, draft, dialogue }) => ({ id, draft, dialogue }))),
  };
}

/** Persisted baseline, so action-only changes survive closing and reopening the story. */
export function sceneActionChanged(scene) {
  return typeof scene.sync?.action === "string" && (scene.action || "") !== scene.sync.action;
}

export function changedSyncDirection(before, after) {
  if (!before) return null;
  // A graph command such as renaming a persona can also update its prose.
  if (before.graph !== after.graph) return "graph";
  if (before.writing !== after.writing) return "writing";
  return null;
}

export function preferredSyncDirection(project, pending) {
  const saved = project.writing?.syncDirection;
  return ["graph", "writing"].includes(saved) ? saved :
    pending.writing && !pending.graph ? "writing" : "graph";
}
