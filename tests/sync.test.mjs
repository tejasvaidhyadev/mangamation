import test from "node:test";
import assert from "node:assert/strict";
import {
  newProject,
  makeScene,
  setRelation,
  activeNet,
  copy,
  validateProject,
  buildPanels,
} from "../src/model.js";
import {
  initializeSync,
  planSync,
  relationStatements,
  needsSync,
  imagePrompt,
  relationshipIssues,
  syncStatus,
} from "../src/sync.js";
const pair = "aiko:ren";
function story() {
  const p = newProject();
  p.personas = [
    {
      id: "aiko",
      name: "Aiko",
      role: "Explorer",
      description: "Red scarf",
      hair: "bob",
      color: "#aa4444",
    },
    {
      id: "ren",
      name: "Ren",
      role: "Traveller",
      description: "Blue coat",
      hair: "short",
      color: "#448888",
    },
  ];
  Object.assign(p.nets[0], {
    personaIds: ["aiko", "ren"],
    nodes: { aiko: [25, 50], ren: [75, 50] },
  });
  setRelation(p, p.nets[0], "aiko", "ren", "Allies");
  const s = makeScene(2, 0, ["aiko", "ren"]);
  s.draft = "The train arrives.\n\nAiko and Ren are allies.\n\nRen: Let’s go.";
  p.scenes.push(s);
  initializeSync(p);
  return planSync(p, s.id).project;
}
test("graph changes sync corresponding sentences, retaining unrelated prose and dialogue", () => {
  const p = story(),
    s = p.scenes[0],
    before = copy(p);
  setRelation(p, p.nets[0], "aiko", "ren", "Rivals");
  const result = planSync(p, s.id),
    next = result.project;
  assert.equal(result.conflicts.length, 0);
  assert.match(next.scenes[0].draft, /rivals/);
  assert.match(next.scenes[0].draft, /The train arrives/);
  assert.match(next.scenes[0].draft, /Ren: Let’s go/);
  assert.doesNotMatch(next.scenes[0].draft, /allies/i);
  assert.equal(p.scenes[0].draft, before.scenes[0].draft);
  assert.equal(next.nets.length, 1);
  assert.equal(needsSync(next, next.scenes[0]), false);
  assert.deepEqual(planSync(next, s.id).project, next);
});

test("ambiguous pronouns cannot silently report success; explicit interpretation previews both edges", () => {
  const p = story(),
    s = p.scenes[0];
  p.personas.push({ ...p.personas[0], id: "juni", name: "Juni" });
  const sentence = "We have juni as their enemy";
  s.draft += "\n\n" + sentence;
  const before = copy(p),
    pending = planSync(p, s.id);
  assert.equal(pending.project, null);
  assert.equal(pending.issues[0].sentence, sentence);
  assert.deepEqual(pending.issues[0].named, ["juni"]);
  assert.match(syncStatus(p, s), /needs review/);
  const plan = planSync(
    p,
    s.id,
    {},
    {
      [sentence]: { from: "juni", targets: ["aiko", "ren"], label: "Enemies" },
    },
  );
  assert.deepEqual(p, before);
  assert.deepEqual(plan.changes.addedPersonas, ["Juni"]);
  assert.equal(plan.changes.relationships.length, 2);
  assert.equal(
    activeNet(plan.project, s.start).relations.filter((r) =>
      /enemies/i.test(r.label),
    ).length,
    2,
  );
  assert.match(plan.project.scenes[0].draft, /Juni and Aiko/);
  assert.match(plan.project.scenes[0].draft, /Juni and Ren/);
  assert.ok(plan.project.scenes[0].cast.includes("juni"));
  assert.equal(activeNet(plan.project, 0).personaIds.includes("juni"), false);
  assert.equal(needsSync(plan.project, plan.project.scenes[0]), false);
  validateProject(plan.project, { restoreSuggestions: true });
});

test("an author may keep ambiguous wording as prose, with that choice retained on reload", () => {
  const p = story(),
    s = p.scenes[0],
    sentence = "They were friends.";
  s.draft += "\n\n" + sentence;
  const result = planSync(
    p,
    s.id,
    {},
    { [sentence]: { ignore: true } },
  ).project;
  assert.match(result.scenes[0].draft, /They were friends/);
  assert.deepEqual(
    activeNet(result, s.start).relations,
    activeNet(p, s.start).relations,
  );
  const reloaded = validateProject(result, { restoreSuggestions: true });
  assert.deepEqual(relationshipIssues(reloaded, reloaded.scenes[0]), []);
  reloaded.scenes[0].draft += "\n\nThey are enemies now.";
  assert.equal(planSync(reloaded, s.id).issues.length, 1);
});

test("rephrasing or removing a relationship sentence does not delete a graph edge or reinsert prose", () => {
  const p = story(),
    s = p.scenes[0];
  s.draft = "The train arrives.\n\nThey board the train.";
  const result = planSync(p, s.id).project;
  assert.equal(activeNet(result, s.start).relations[0].label, "Allies");
  assert.equal(result.scenes[0].draft, s.draft);
});

test("a single named enemy is recognized and mentor direction respects lowercase names", () => {
  const p = story();
  const enemy = relationStatements("Aiko is Ren’s enemy.", p.personas)[0];
  assert.equal(enemy.label, "Enemies");
  const mentor = relationStatements("ren is aiko’s mentor.", p.personas)[0];
  assert.equal(mentor.from, "ren");
  assert.equal(mentor.to, "aiko");
  assert.equal(
    relationshipIssues(p, { draft: "Aiko and Ren are not friends." }).length,
    1,
  );
});

test("inserting a paragraph preserves art on its matching panel, without duplicating it onto new prose", () => {
  const p = story(),
    s = p.scenes[0];
  s.duration = 3;
  s.panels = buildPanels(p, s);
  const original = s.panels[0];
  original.artwork = "asset-test";
  p.assets["asset-test"] = {
    name: "Example",
    data: "data:image/png;base64,AAAA",
  };
  original.duration = 7;
  s.duration = 4; // add one timeline unit for the added picture
  s.draft = "Clouds drift overhead.\n\n" + s.draft;
  const result = planSync(p, s.id).project.scenes[0];
  assert.notEqual(result.panels[0].artwork, "asset-test");
  assert.equal(result.panels[1].artwork, "asset-test");
  assert.equal(result.panels[1].id, original.id);
  assert.equal(result.panels[1].duration, 7);
});

test("sync review names other scenes whose active net will change", () => {
  const p = story(),
    s = p.scenes[0],
    later = makeScene(4, 0, [...s.cast]);
  later.title = "Later scene";
  p.scenes.push(later);
  initializeSync(p);
  s.draft = s.draft.replace("allies", "friends");
  const result = planSync(p, s.id);
  assert.deepEqual(result.changes.affectedScenes, ["Later scene"]);
  assert.equal(result.changes.newNet, true);
  assert.equal(needsSync(result.project, result.project.scenes[1]), true);
});

test("older saved sync states are reviewed again without overwriting authored data on open", () => {
  const p = story(),
    s = p.scenes[0];
  delete s.sync.version;
  const before = copy(p);
  initializeSync(p);
  assert.deepEqual(p, before);
  assert.equal(needsSync(p, s), true);
});
test("text changes create a scene-start net and keep earlier story relationships intact", () => {
  const p = story(),
    s = p.scenes[0];
  s.draft = s.draft.replace("allies", "friends");
  const next = planSync(p, s.id).project;
  assert.equal(next.nets.length, 2);
  assert.equal(activeNet(next, 1).relations[0].label, "Allies");
  assert.equal(activeNet(next, 2).relations[0].label, "Friends");
  assert.equal(planSync(next, s.id).project.nets.length, 2);
  assert.deepEqual(validateProject(next, { restoreSuggestions: true }), next);
});
test("simultaneous contradictory edits require a choice and do not partially apply", () => {
  const p = story(),
    s = p.scenes[0];
  s.draft = s.draft.replace("allies", "friends");
  setRelation(p, p.nets[0], "aiko", "ren", "Rivals");
  const before = copy(p);
  const plan = planSync(p, s.id);
  assert.equal(plan.project, null);
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(p, before);
  const fromText = planSync(p, s.id, { [pair]: "text" }).project;
  assert.equal(activeNet(fromText, 2).relations[0].label, "Friends");
  const fromGraph = planSync(p, s.id, { [pair]: "graph" }).project;
  assert.match(fromGraph.scenes[0].draft, /rivals/);
  assert.doesNotMatch(fromGraph.scenes[0].draft, /friends/);
});
test("deleting a graph relationship removes its explicit sentence without restoring the edge", () => {
  const p = story(),
    s = p.scenes[0];
  p.nets[0].relations = [];
  const next = planSync(p, s.id).project;
  assert.equal(next.nets[0].relations.length, 0);
  assert.doesNotMatch(next.scenes[0].draft, /allies/i);
  assert.match(next.scenes[0].draft, /train arrives/);
});
test("known persona renames propagate while names inside other words remain intact", () => {
  const p = story(),
    s = p.scenes[0];
  p.personas[0].name = "Akira";
  const next = planSync(p, s.id).project;
  assert.match(next.scenes[0].draft, /Akira/);
  assert.doesNotMatch(next.scenes[0].draft, /Aiko/);
  assert.equal(
    relationStatements("Aikona and Ren are rivals.", p.personas).length,
    0,
  );
  assert.equal(
    relationStatements("Akira and Ren are not friends.", p.personas).length,
    0,
  );
});
test("manga uses draft paragraphs and graph personas instead of unrelated staging placeholders", () => {
  const p = story(),
    s = p.scenes[0];
  s.duration = 3;
  s.action = "OLD ACTION";
  s.dialogue = "OLD DIALOGUE";
  const panels = buildPanels(p, s);
  assert.equal(panels.length, 3);
  assert.match(panels.map((p) => p.caption).join(" "), /train arrives/);
  assert.match(panels[2].dialogue, /Ren: Let’s go/);
  assert.deepEqual(panels[2].cast, ["ren"]);
  assert.equal(panels[2].focus, "ren");
  assert.doesNotMatch(JSON.stringify(panels), /OLD ACTION|OLD DIALOGUE/);
});
test("sync keeps artwork and animation settings while identifying images needing refresh", () => {
  const p = story(),
    s = p.scenes[0];
  p.assets["asset-test"] = {
    name: "Example",
    data: "data:image/png;base64,AAAA",
  };
  Object.assign(s.panels[0], {
    artwork: "asset-test",
    duration: 7,
    motion: "pan-right",
  });
  const id = s.panels[0].id;
  s.draft = s.draft.replace("arrives", "departs");
  const next = planSync(p, s.id).project,
    panel = next.scenes[0].panels[0];
  assert.equal(panel.artwork, "asset-test");
  assert.equal(panel.id, id);
  assert.equal(panel.duration, 7);
  assert.equal(panel.motion, "pan-right");
  assert.equal(panel.artworkStale, true);
  assert.deepEqual(next.assets, p.assets);
});
test("image prompt contains the active graph, full scene context and the particular panel", () => {
  const p = story(),
    s = p.scenes[0];
  const prompt = imagePrompt(p, s, s.panels[0], { prompt: "Moonlight" });
  for (const part of [
    "train arrives",
    "allies",
    "Red scarf",
    "Blue coat",
    "Moonlight",
  ])
    assert.ok(prompt.includes(part));
  assert.ok(prompt.length <= 8000);
});
test("sync metadata survives reload; layout-only edits do not mark manga as stale", () => {
  const p = story(),
    s = p.scenes[0];
  p.nets[0].nodes.aiko = [40, 60];
  assert.equal(needsSync(p, s), false);
  const restored = validateProject(p, { restoreSuggestions: true });
  setRelation(restored, restored.nets[0], "aiko", "ren", "Friends");
  assert.match(planSync(restored, s.id).project.scenes[0].draft, /friends/);
});

test("unrelated edits on different pairs merge without a conflict", () => {
  const p = story(),
    s = p.scenes[0];
  p.personas.push({
    id: "sora",
    name: "Sora",
    role: "Guide",
    description: "",
    hair: "long",
    color: "#555555",
  });
  p.nets[0].personaIds.push("sora");
  p.nets[0].nodes.sora = [50, 80];
  s.cast.push("sora");
  s.placements.push({ id: "sora", x: 60, y: 30, scale: 1 });
  setRelation(p, p.nets[0], "ren", "sora", "Strangers");
  const synced = planSync(p, s.id).project;
  synced.scenes[0].draft = synced.scenes[0].draft.replace(
    "Aiko and Ren are allies.",
    "Aiko and Ren are friends.",
  );
  setRelation(synced, synced.nets[0], "ren", "sora", "Rivals");
  const result = planSync(synced, s.id);
  assert.equal(result.conflicts.length, 0);
  assert.match(result.project.scenes[0].draft, /Aiko and Ren are friends/);
  assert.match(result.project.scenes[0].draft, /Ren and Sora.*rivals/);
});
test("custom labels round-trip and contradictory text requires an explicit edit", () => {
  const p = story(),
    s = p.scenes[0];
  setRelation(p, p.nets[0], "aiko", "ren", "Siblings");
  const next = planSync(p, s.id).project;
  assert.deepEqual(planSync(next, s.id).project, next);
  next.scenes[0].draft += "\n\nAiko and Ren are rivals.";
  const before = copy(next);
  assert.throws(() => planSync(next, s.id), /more than one relationship/);
  assert.deepEqual(next, before);
});

test("an explicit supported text setting updates the manga background without overriding a new stage edit", () => {
  const p = story(),
    s = p.scenes[0];
  s.draft = s.draft.replace("train arrives", "train arrives at the station");
  const synced = planSync(p, s.id).project;
  assert.equal(synced.scenes[0].background, "station");
  synced.scenes[0].background = "rooftop";
  synced.scenes[0].draft += "\n\nThe station is empty.";
  assert.equal(planSync(synced, s.id).project.scenes[0].background, "rooftop");
});

test("removing a persona from the net removes its explicit relationship and panel references", () => {
  const p = story(),
    s = p.scenes[0];
  p.nets[0].personaIds = ["aiko"];
  p.nets[0].relations = [];
  delete p.nets[0].nodes.ren;
  const next = planSync(p, s.id).project;
  assert.deepEqual(next.scenes[0].cast, ["aiko"]);
  assert.doesNotMatch(next.scenes[0].draft, /Aiko and Ren/);
  assert.ok(next.scenes[0].panels.every((p) => !p.cast.includes("ren")));
  validateProject(next, { restoreSuggestions: true });
});

test("Sync rebuilds missing panels but never resurrects deliberately cleared text from old notes", () => {
  const p = story(),
    s = p.scenes[0];
  s.panels = [];
  assert.equal(needsSync(p, s), true);
  assert.equal(planSync(p, s.id).project.scenes[0].panels.length, Math.ceil(s.duration));
  s.action = "Outdated stage action.";
  s.dialogue = "Outdated dialogue.";
  s.draft = "";
  const next = planSync(p, s.id).project;
  assert.equal(next.scenes[0].draft, "");
  assert.equal(next.scenes[0].panels.length, Math.ceil(s.duration));
  assert.ok(next.scenes[0].panels.every(panel => !panel.caption && !panel.dialogue), "timeline pictures stay silent after the text is cleared");
});
