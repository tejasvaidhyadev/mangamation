// Builds the full test story (docs/test-stories/test-story.mangamation.json), an
// original six-scene chapter that exercises everything the manga can draw: every
// shot kind, an ambush with a drawn blade and a fall (sound effects), a sad beat,
// a shocked reaction, a newcomer in silhouette, an expression override, four
// relation nets (strangers → allies → a betrayal → reconciliation), an indoor
// scene, and a station scene whose background photo slot holds a placeholder.
//
//   node scripts/make-test-story.mjs           writes the file
//   import { buildTestStory } from it          the same project, for the tests
//
// Everything is deterministic (fixed ids, a generated placeholder image), so the
// file can be checked against this script.

import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { newProject, makeScene, validateProject } from "../src/model.js";
import { initializeSync, refreshPanels } from "../src/sync.js";
import { ensureWriting } from "../src/writing/writing-model.js";
import { makePNG } from "./png.mjs";

/** The placeholder "photo" of the station: an evening sky, a roof, a platform and rails. */
export function stationPlaceholder() {
  const png = makePNG(96, 64, (x, y) => {
    if (y < 10 && x > 10 && x < 86) return [70, 74, 82]; // canopy roof
    if (y >= 10 && y < 12 && (x % 24 === 12)) return [70, 74, 82]; // pillars' tops
    if (y >= 12 && y < 40 && (x % 24 === 12 || x % 24 === 13)) return [90, 92, 98]; // pillars
    if (y < 40) return [214 - y * 2, 178 - y, 150 + y]; // evening sky
    if (y < 46) return [176, 170, 160]; // platform edge
    if (y < 52) return [120, 116, 110]; // platform
    if (y === 56 || y === 60) return [60, 60, 64]; // rails
    return [96, 84, 72]; // ballast
  });
  return "data:image/png;base64," + png.toString("base64");
}

// ---------------------------------------------------------------- the story
const scene = (id, title, start, duration, background, cast, fields, places) => {
  const s = { ...makeScene(start, 0, cast), id, title, duration, background, ...fields };
  s.placements = cast.map((pid, i) => ({ id: pid, x: places[i][0], y: places[i][1], scale: 1 }));
  return s;
};
const rel = (id, from, to, label) => ({ id, from, to, label });

export function buildTestStory() {
  const p = newProject();
  p.title = "The Night Train Letter";
  p.subtitle = "Test story · Chapter 1";
  p.personas = [
    { id: "hina", name: "Hina", role: "Courier", description: "A young courier with a short bob, a yellow rain cape and a satchel holding a sealed letter.", color: "#e0a030", hair: "bob" },
    { id: "toma", name: "Toma", role: "Forest guard", description: "A tall forest guard with short spiky hair, a long green coat and a sheathed sword.", color: "#2f8f6f", hair: "short" },
    { id: "mei", name: "Mei", role: "Stationmaster's daughter", description: "The stationmaster's daughter, long dark hair tied with a red ribbon, a conductor's cap.", color: "#c0392b", hair: "long" },
    { id: "sora", name: "Sora", role: "Rival courier", description: "A rival courier in a black hooded cloak, long silver hair and a curved blade.", color: "#5b4b8a", hair: "long" },
  ];
  const nodes = { hina: [20, 14], toma: [62, 14], mei: [20, 60], sora: [62, 60] };
  p.nets = [
    { id: "net-g1", time: 0, label: "Strangers on the road", personaIds: ["hina", "toma", "mei", "sora"], nodes, relations: [
      rel("g1-ht", "hina", "toma", "Strangers"), rel("g1-hm", "hina", "mei", "Friends"), rel("g1-ts", "toma", "sora", "Rivals")] },
    { id: "net-g2", time: 4, label: "Allies after the ambush", personaIds: ["hina", "toma", "mei", "sora"], nodes, relations: [
      rel("g2-ht", "hina", "toma", "Allies"), rel("g2-hm", "hina", "mei", "Friends"), rel("g2-ts", "toma", "sora", "Rivals")] },
    { id: "net-g3", time: 8, label: "The letter is sold", personaIds: ["hina", "toma", "mei", "sora"], nodes, relations: [
      rel("g3-ht", "hina", "toma", "Allies"), rel("g3-mh", "mei", "hina", "Betrays"), rel("g3-ms", "mei", "sora", "Allies"), rel("g3-ts", "toma", "sora", "Rivals")] },
    { id: "net-g4", time: 10, label: "Making it right", personaIds: ["hina", "toma", "mei", "sora"], nodes, relations: [
      rel("g4-ht", "hina", "toma", "Allies"), rel("g4-hm", "hina", "mei", "Friends"), rel("g4-ts", "toma", "sora", "Rivals")] },
  ];

  const village = scene("village-dawn", "Dawn in the village", 0, 2, "village", ["hina", "mei"], {
    notes: "Wide shot of the village gate at dawn, then two-shot of Hina and Mei.",
    dialogue: "Mei: You made it before the rain!\nHina: Only just. I need a guide to the mountain station.",
    draft: [
      "Hina arrives in the village at dawn with a sealed letter in her satchel.",
      "Mei waves from the well. “You made it before the rain!”",
      "Hina smiles. “Only just. I need a guide to the mountain station.”",
      "The two set off toward the forest road.",
    ].join("\n\n"),
  }, [[30, 46], [68, 46]]);

  const road = scene("forest-road", "Strangers on the forest road", 2, 2, "forest", ["hina", "toma"], {
    notes: "Over-the-shoulder from behind Hina, then close-up of Toma.",
    dialogue: "Toma: This road is closed to couriers.\nHina: Then I will walk it alone.",
    draft: [
      "Toma blocks the forest path with his arm across it.",
      "Toma frowns. “This road is closed to couriers.”",
      "Hina does not step back. “Then I will walk it alone.”",
      "Toma sighs and offers her a hand over the mossy log.",
    ].join("\n\n"),
  }, [[34, 50], [64, 42]]);

  const ambush = scene("forest-ambush", "Ambush in the woods", 4, 2, "forest", ["hina", "toma"], {
    notes: "Silhouette in the shadows, then close-up of hands.",
    dialogue: "Toma: Get behind me!",
    draft: [
      "Sora steps out of the shadows and ambushes them!",
      "Sora draws her blade and strikes at Toma.",
      "Toma draws his sword. “Get behind me!”",
      "Hina falls into the ferns, the satchel clutched to her chest.",
      "Toma helps Hina to her feet as Sora vanishes between the trees.",
    ].join("\n\n"),
  }, [[30, 52], [62, 44]]);

  const station = scene("mountain-station", "The mountain station", 6, 2, "station", ["hina", "toma", "mei"], {
    notes: "Establishing shot of the station platform, then two-shot of Mei and Hina.",
    dialogue: "Mei: The night train leaves at nine. I kept you two seats.\nHina: You are a true friend.",
    draft: [
      "The night train waits at the mountain station, steam rising under the lamps.",
      "Mei meets them on the platform with two tickets.",
      "Mei grins. “The night train leaves at nine. I kept you two seats.”",
      "Hina laughs. “You are a true friend.”",
    ].join("\n\n"),
  }, [[24, 48], [48, 40], [72, 48]]);

  const teahouse = scene("city-teahouse", "The teahouse in the city", 8, 2, "city", ["hina", "mei", "sora"], {
    notes: "Close-up of Hina in shadow, then over-the-shoulder.",
    dialogue: "Hina: Mei... why?\nMei: I am sorry. They promised to save my father.",
    draft: [
      "The streets of the city are loud with the festival.",
      "Inside the teahouse room, Mei hands the sealed letter to Sora.",
      "Hina gasps at the door. “Mei... why?”",
      "Mei lowers her eyes, crying. “I am sorry. They promised to save my father.”",
    ].join("\n\n"),
    expressions: { mei: "sad" },
  }, [[22, 50], [50, 44], [76, 46]]);

  const rooftop = scene("rooftop-dusk", "Rooftop at dusk", 10, 2, "rooftop", ["hina", "mei", "toma"], {
    notes: "Over-the-shoulder from behind Hina as Mei apologizes.",
    dialogue: "Mei: I was wrong. Let me make it right.\nHina: Together, then.",
    draft: [
      "On the rooftop above the city, Mei returns the sealed letter to Hina.",
      "Mei bows her head. “I was wrong. Let me make it right.”",
      "Hina takes her hand. “Together, then.”",
      "Toma watches them from the chimney, smiling for the first time.",
    ].join("\n\n"),
  }, [[30, 48], [62, 48], [84, 36]]);

  p.scenes = [village, road, ambush, station, teahouse, rooftop];

  // the station's background photo slot: a placeholder to replace with your own photo
  p.assets = { "asset-station-photo": { name: "station-placeholder.png", data: stationPlaceholder() } };
  station.board = {
    notes: [{ id: "note-photo", text: "Your own station photo: paste or drop it on this board (or + Add → Image), then press Use as background on it. Remove the placeholder with ×.", x: 2, y: 86, color: "yellow" }],
    images: [{ id: "img-station-photo", asset: "asset-station-photo", caption: "Placeholder: use your own station photo", x: 68, y: 86 }],
    pos: {},
  };
  station.backgroundImage = "img-station-photo";

  // in sync: the draft and the graph agree, panels are current, "Up to date"
  initializeSync(p);
  ensureWriting(p);
  for (const s of p.scenes) refreshPanels(p, s);
  // fixed panel ids, so the file is the same each time it is written
  for (const s of p.scenes) s.panels.forEach((x, i) => (x.id = `${s.id}-panel-${i + 1}`));
  return validateProject(p, { restoreSuggestions: true });
}

export const STORY_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../docs/test-stories/test-story.mangamation.json");

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const p = buildTestStory();
  mkdirSync(dirname(STORY_FILE), { recursive: true });
  writeFileSync(STORY_FILE, JSON.stringify(p, null, 2) + "\n");
  console.log(`Wrote ${STORY_FILE} (${p.scenes.length} scenes).`);
}
