import { sketchLabels } from "./sketch-labels.js";

const kinds = {
  note: "Note", prop: "Prop", outfit: "Outfit", place: "Place detail",
  sfx: "Sound effect", mood: "Mood", quote: "Quote", link: "Reference description",
};

// Use the author's card text and captions. Link targets stay in the project.
export function sceneBoardText(project, scene) {
  const target = (item) => {
    const link = item.link;
    const name = link?.kind === "persona" && project.personas.find((p) => p.id === link.id)?.name;
    return name ? ` for ${name}` : "";
  };
  const lines = [
    ...sketchLabels(scene).map((item, index) => `Sketch ${index + 1}: ${item.label}${item.prompt ? ` · Direction: ${item.prompt}` : ""}`),
    ...(scene?.board?.notes || []).map((item) => {
      const text = item.text?.trim();
      return text ? `${kinds[item.kind] || kinds.note}${target(item)}: ${text}` : "";
    }),
    ...(scene?.board?.images || []).map((item) => {
      const caption = item.caption?.trim();
      return caption ? `Image reference${target(item)}: ${caption}` : "";
    }),
  ];
  return lines.filter(Boolean).join("\n");
}

