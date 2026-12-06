import { resolveSceneReferences } from "./scene-references.js";

/** Uploaded identity shared by the Stager and Build. Local choices win, and
 * inheritance is allowed only when the other scenes agree on one drawing. */
export function assignedCharacterReference(project, scene, personaId) {
  const local = resolveSceneReferences(project, scene);
  const chosen = local.characters.find(reference => reference.personaId === personaId);
  if (chosen) return { ...chosen, sceneId: scene.id, inherited: false };
  const name = project.personas.find(person => person.id === personaId)?.name;
  const namePattern = name && new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "iu");
  if (local.assignments.some(reference => {
    if (reference.kind !== "ambiguous") return false;
    const image = scene?.board?.images?.find(value => value.id === reference.imageId);
    return reference.personaId === personaId || namePattern?.test(`${image?.caption || ""} ${project.assets?.[image?.asset]?.name || ""}`);
  })) return null;
  const candidates = project.scenes.filter(other => other.id !== scene?.id).flatMap(other =>
    resolveSceneReferences(project, other).characters.filter(reference => reference.personaId === personaId && reference.source === "explicit")
      .map(reference => ({ ...reference, sceneId: other.id, inherited: true })));
  const excluded = new Set((scene?.board?.images || []).filter(image => image.referenceOnly === true).map(image => project.assets?.[image.asset]?.data));
  const unique = [...new Map(candidates.filter(reference => !excluded.has(reference.data)).map(reference => [reference.data, reference])).values()];
  return unique.length === 1 ? unique[0] : null;
}
