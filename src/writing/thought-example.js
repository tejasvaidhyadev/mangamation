import { newProject, makeScene, copy, validateProject } from "../model.js";
import { chapterBeats } from "./manga-render.js";
import { mangaLetteringEntries } from "./manga-lettering-display.js";

/** An editable demonstration with supplied illustrations, not a paid build. */
export function thoughtCloudExampleProject(assets) {
  const project = newProject();
  project.title = "Thought cloud examples";
  project.subtitle = "Memory · Clue · Imagination";
  project.personas = [{ id: "edda", name: "Edda", role: "Traveller", description: "An adult woman with dark wavy hair, round glasses and a scarf.", color: "#42796b", hair: "bob" }];
  Object.assign(project.nets[0], { personaIds: ["edda"], nodes: { edda: [280, 180] } });
  project.assets = copy(assets);
  const examples = [
    ["Memory", "Earlier that evening.", "An envelope on the station bench.", "memory"],
    ["Clue", "The clue was inside.", "A key beneath the paper lining.", "clue"],
    ["Imagination", "What waits upstairs?", "A garden above the station.", "destination"],
  ];
  project.scenes = examples.map(([title, caption, thought], index) => {
    const scene = makeScene(index, 0, ["edda"]);
    Object.assign(scene, { title, duration: 1, background: "station", draft: `${caption} Edda thinks, “${thought}”`,
      notes: "Close-up of Edda on the rain-soaked railway platform. Keep her glasses, face and scarf visible.",
      placements: [{ id: "edda", x: 30, y: 50, scale: 1 }] });
    return scene;
  });
  const beats = chapterBeats(project);
  for (const beat of beats) {
    const index = project.scenes.findIndex(scene => scene.id === beat.sceneId), scene = project.scenes[index];
    (scene.mangaArt ??= {})[beat.key] = "asset-thought-character";
    if (mangaLetteringEntries(beat, { personas: project.personas }).some(entry => entry.kind === "thought"))
      (scene.mangaThoughtImages ??= {})[beat.key] = { edda: `asset-thought-${examples[index][3]}` };
  }
  project.mangaCover = "asset-thought-character";
  return validateProject(project);
}
