import { resolveSceneReferences, boardOnlyImage } from "./scene-references.js";

function inheritedCandidates(project, scene, personaId) {
  const candidates = project.scenes.filter(other => other.id !== scene?.id).flatMap(other =>
    resolveSceneReferences(project, other).characters.filter(reference => reference.personaId === personaId && reference.source === "explicit")
      .map(reference => ({ ...reference, sceneId: other.id, inherited: true })));
  const excluded = new Set((scene?.board?.images || []).filter(image => boardOnlyImage(scene, image)).map(image => project.assets?.[image.asset]?.data));
  return [...new Map(candidates.filter(reference => !excluded.has(reference.data)).map(reference => [reference.data, reference])).values()];
}

/** Conflicting inherited drawings need an explicit local choice, not a guessed face. */
export function inheritedCharacterReferenceIssue(project, scene, personaId) {
  if (resolveSceneReferences(project, scene).characters.some(reference => reference.personaId === personaId)) return null;
  if (inheritedCandidates(project, scene, personaId).length < 2) return null;
  return { label: `Design of ${project.personas.find(person => person.id === personaId)?.name || personaId}`,
    reason: scene
      ? "Different scenes assign different drawings to this character. Assign the intended drawing in this scene before generating."
      : "Different scenes assign different drawings to this character. Use one consistent identity drawing for this character across the scenes before generating the cover." };
}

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
  const unique = inheritedCandidates(project, scene, personaId);
  return unique.length === 1 ? unique[0] : null;
}
