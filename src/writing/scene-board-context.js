import { sketchLabels } from "./sketch-labels.js";
import { resolveSceneReferences, boardOnlyImage } from "./scene-references.js";

const kinds = {
  note: "Note", prop: "Prop", outfit: "Outfit", place: "Place detail",
  sfx: "Sound effect", mood: "Mood", quote: "Quote", link: "Reference description",
};

/** A custom setting replaces the preset; unnamed photos do not imply a location. */
export function sceneSettingText(project, scene) {
  const description = scene?.settingDescription?.trim();
  if (description) return description;
  const setting = resolveSceneReferences(project, scene).setting;
  if (!setting) return scene?.background || "";
  const images = (scene?.board?.images || []).filter(image => !boardOnlyImage(scene, image) &&
    (setting.imageId ? image.id === setting.imageId : image.asset === setting.assetId));
  const captions = [...new Set(images.map(image => image.caption?.trim()).filter(Boolean))];
  return captions.length === 1 ? captions[0] : "Custom setting reference (location not described)";
}

// Use the author's card text and captions. Link targets stay in the project.
export function sceneBoardText(project, scene) {
  const assignments = resolveSceneReferences(project, scene).assignments;
  const target = (item, assignment = null) => {
    const link = item.link;
    const personaId = assignment?.kind === "persona" ? assignment.personaId
      : assignment?.kind === "setting" ? null : link?.kind === "persona" && link.id;
    const name = personaId && project.personas.find((p) => p.id === personaId)?.name;
    return name ? ` for ${name}` : "";
  };
  const lines = [
    ...sketchLabels(scene).map((item, index) => `Sketch ${index + 1}: ${item.label}${item.prompt ? ` · Direction: ${item.prompt}` : ""}`),
    // Mood/quote/link cards are private board material. SFX lettering is
    // rendered separately; sending it here invites duplicate text in the art.
    ...(scene?.board?.notes || []).filter(item => ["note", "prop", "outfit", "place"].includes(item.kind || "note") &&
      (item.link?.kind !== "persona" || scene.cast.includes(item.link.id))).map((item) => {
      const text = item.text?.trim();
      return text ? `${kinds[item.kind] || kinds.note}${target(item)}: ${text}` : "";
    }),
    ...(scene?.board?.images || []).filter(item => {
      const assignment = assignments.find(value => value.imageId === item.id);
      return !boardOnlyImage(scene, item) && assignment?.kind !== "ambiguous" &&
        !(assignment?.kind === "reference" && assignment.personaId) &&
        (item.link?.kind !== "persona" || scene.cast.includes(item.link.id));
    }).map((item) => {
      const caption = item.caption?.trim();
      const assignment = assignments.find(value => value.imageId === item.id);
      return caption ? `Image reference${target(item, assignment)}: ${caption}` : "";
    }),
  ];
  return lines.filter(Boolean).join("\n");
}

