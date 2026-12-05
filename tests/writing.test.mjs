import test from "node:test";
import assert from "node:assert/strict";
import { newProject, figureOneProject, setRelation, validateProject, activeNet, exampleProject } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import {
  newSceneAt, addToCast, graphChanges, addSuggestions, acceptSuggestion, rejectSuggestion, paragraphStatus, unsyncedParagraphs,
  inferWithRules, buildProposal, proposalSummary, confirmProposal, discardProposal, setItemStatus,
  ensureWriting, paragraphs, netName, addStagedScene, scenesOfNet,
} from "../src/writing/writing-model.js";
import { inferFromText, sentenceForChange } from "../src/writing/writing-rules.js";

const fresh = () => {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  return p;
};
const g2 = (p) => p.nets.find((n) => n.id === "net-g2");
const departure = (p) => p.scenes.find((s) => s.id === "departure");

test("the Figure 1 example validates and starts in sync", () => {
  const p = fresh();
  validateProject(p, { restoreSuggestions: true });
  assert.deepEqual(graphChanges(p), []);
  assert.deepEqual(unsyncedParagraphs(p), []);
  assert.equal(netName(p, g2(p)), "G2");
});

test("Figure 1b: turning A–B into Allies suggests a sentence where the scene reading G2 begins", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  const changes = graphChanges(p);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].type, "relation_changed");
  assert.equal(changes[0].sceneId, "departure");
  const [s] = addSuggestions(p, changes);
  assert.equal(s.text, "They agree to travel together.");
  assert.equal(s.from, "A–B Strangers → Allies");
  assert.equal(s.anchor, "The two leave the village.");
  // a pending suggestion is not suggested twice
  assert.deepEqual(graphChanges(p), []);
  validateProject(p, { restoreSuggestions: true });
  acceptSuggestion(p, s.id);
  assert.deepEqual(paragraphs(departure(p).draft), ["They agree to travel together.", "The two leave the village."]);
  assert.ok(paragraphStatus(departure(p)).every((x) => x === "synced"));
  assert.deepEqual(graphChanges(p), []);
  // the Studio's Sync baseline now matches the net exactly
  assert.deepEqual(departure(p).sync.relations, g2(p).relations);
});

test("rejecting a suggestion keeps the graph edit and leaves the text alone", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Rivals");
  const [s] = addSuggestions(p, graphChanges(p));
  const before = departure(p).draft;
  rejectSuggestion(p, s.id);
  assert.equal(departure(p).draft, before);
  assert.equal(g2(p).relations.find((r) => r.id === "ab2").label, "Rivals");
  assert.deepEqual(graphChanges(p), []);
});

test("Figure 1d: typed text proposes 1 node, 2 relations and a new net inside Departure", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  acceptSuggestion(p, addSuggestions(p, graphChanges(p))[0].id);
  departure(p).draft += "\n\nOn the road, B is ambushed by D, a rival who has been following them since the village.";
  const paras = unsyncedParagraphs(p);
  assert.equal(paras.length, 1);
  assert.equal(paras[0].time, 3.9);
  const inferred = inferWithRules(p, paras);
  assert.deepEqual(inferred.newPersonas.map((n) => n.name), ["D"]);
  assert.deepEqual(
    inferred.relations.map((r) => [r.from, r.to, r.label]),
    [["new-D", "pb", "Rivals"], ["new-D", "pa", "Pursues"]],
  );
  const prop = buildProposal(p, { paras, time: paras[0].time, inferred });
  assert.equal(proposalSummary(prop), "1 node, 2 relations");
  assert.equal(prop.targetNetId, null);
  ensureWriting(p).proposal = prop;
  validateProject(p, { restoreSuggestions: true });
  const net = confirmProposal(p);
  assert.equal(net.time, 3.9);
  assert.equal(netName(p, net), "G3");
  const d = p.personas.find((x) => x.name === "D");
  assert.ok(net.personaIds.includes(d.id));
  assert.equal(net.relations.find((r) => r.from === d.id && r.to === "pa").label, "Pursues");
  assert.deepEqual(unsyncedParagraphs(p), []);
  assert.deepEqual(graphChanges(p), []);
  // earlier story time is untouched
  assert.ok(!g2(p).personaIds.includes(d.id));
  validateProject(p, { restoreSuggestions: true });
});

test("rejecting the new persona rejects its relations; deciding every item settles the proposal", () => {
  const p = fresh();
  departure(p).draft += "\n\nOn the road, B is ambushed by D, a rival who has been following them since the village.";
  const paras = unsyncedParagraphs(p);
  const prop = buildProposal(p, { paras, time: paras[0].time, inferred: inferWithRules(p, paras) });
  ensureWriting(p).proposal = prop;
  const node = prop.items.find((i) => i.kind === "node");
  assert.equal(setItemStatus(p, node.id, "rejected"), "discard");
  assert.ok(prop.items.every((i) => i.status === "rejected"));
  discardProposal(p);
  assert.equal(p.writing.proposal, null);
  assert.deepEqual(unsyncedParagraphs(p), [], "discarding keeps the text as prose only");
  assert.equal(p.nets.length, 2);
});

test("a proposal at an existing net time edits that net instead of adding one", () => {
  const p = fresh();
  const paras = [{ sceneId: "departure", index: 0, text: "A betrays C.", time: 3 }];
  const prop = buildProposal(p, { paras, time: 3, inferred: inferFromText(p.personas, g2(p), ["A betrays C."]) });
  assert.equal(prop.targetNetId, "net-g2");
  assert.equal(prop.items[0].previous, "Mentor");
  ensureWriting(p).proposal = prop;
  confirmProposal(p);
  assert.equal(p.nets.length, 2);
  assert.equal(g2(p).relations.find((r) => r.id === "ac2").label, "Betrays");
});

test("rules do not read negated or article-only sentences as relationships", () => {
  const p = fresh();
  const net = activeNet(p, 0);
  assert.deepEqual(inferFromText(p.personas, net, ["A is not B’s rival."]).relations, []);
  assert.deepEqual(inferFromText(p.personas, net, ["A rival appears at the gate."]).newPersonas, []);
});

test("sentences cycle through variants for Regenerate", () => {
  const name = (id) => ({ pa: "A", pb: "B" })[id];
  const c = { type: "relation_changed", from: "pa", to: "pb", label: "Allies" };
  const seen = new Set([0, 1, 2].map((variant) => sentenceForChange(name, c, { variant })));
  assert.equal(seen.size, 3);
});

test("the stager adds a scene to the draft with personas from the net in force", () => {
  const p = fresh();
  const s = addStagedScene(p, {
    title: "Ambush", start: 4.2, end: 5, cast: ["pa", "pb"], placements: { pa: { x: 20, y: 40 } },
    what: "B is ambushed on the road. A draws a sword.", dialogue: "", notes: "",
  });
  assert.deepEqual(paragraphs(s.draft), ["B is ambushed on the road.", "A draws a sword."]);
  assert.equal(s.track, 0);
  assert.equal(s.duration, 0.8);
  assert.deepEqual(scenesOfNet(p, g2(p)).map((x) => x.id), ["departure", s.id]);
  initializeSync(p);
  validateProject(p, { restoreSuggestions: true });
});

test("imports drop review state; invalid stored review state is reset, not fatal", () => {
  const p = fresh();
  setRelation(p, g2(p), "pa", "pb", "Allies");
  addSuggestions(p, graphChanges(p));
  assert.equal(validateProject(p).writing.suggestions.length, 0);
  assert.equal(validateProject(p, { restoreSuggestions: true }).writing.suggestions.length, 1);
  p.writing.suggestions[0].sceneId = "missing";
  assert.equal(validateProject(p, { restoreSuggestions: true }).writing.suggestions.length, 0);
});

test("the existing example still validates with the writing field", () => {
  const p = exampleProject();
  initializeSync(p);
  assert.equal(validateProject(p, { restoreSuggestions: true }).writing, undefined);
  ensureWriting(p);
  assert.deepEqual(validateProject(p, { restoreSuggestions: true }).writing, { suggestions: [], linkedText: [], proposal: null, netBase: {} });
});

test("a net placed inside a running scene gets its own baseline and writes at that point", () => {
  const p = fresh();
  // text-derived net inside Village encounter (t=2.3)
  const paras = [{ sceneId: "village-encounter", index: 1, text: "A helps B back to their feet.", time: 2.3 }];
  const prop = buildProposal(p, { paras, time: 2.3, inferred: { newPersonas: [], relations: [{ from: "pa", to: "pb", label: "Allies" }] } });
  ensureWriting(p).proposal = prop;
  const g = confirmProposal(p);
  assert.equal(g.time, 2.3);
  assert.deepEqual(graphChanges(p), [], "the text-derived change is not suggested back");
  // a later graph edit on that net is suggested inside the running scene, after the passage at t≈2.3
  setRelation(p, g, "pa", "pc", "Rivals");
  const [c] = graphChanges(p);
  assert.equal(c.sceneId, "village-encounter");
  assert.equal(c.anchor, null);
  const [s] = addSuggestions(p, [c]);
  acceptSuggestion(p, s.id);
  assert.equal(paragraphs(p.scenes.find((x) => x.id === "village-encounter").draft).at(-1), s.text);
  assert.deepEqual(graphChanges(p), []);
  validateProject(p, { restoreSuggestions: true });
  // editing G1 does not leak into the scene-less net's baseline
  setRelation(p, p.nets.find((n) => n.id === "net-g1"), "pb", "pc", "Friends");
  assert.deepEqual(graphChanges(p).map((x) => x.netId), ["net-g1"]);
});

test("text edited in the manga goes back to the draft, dialogue and titles", async () => {
  const { setParagraph, setDialogueLine, setSceneTitle, dialogueLines } = await import("../src/writing/writing-model.js");
  const p = fresh();
  const enc = p.scenes.find((s) => s.id === "village-encounter");
  assert.ok(setParagraph(p, "village-encounter", 1, "A pulls B up\nby the hand."));
  assert.deepEqual(paragraphs(enc.draft), ["A arrives in the village and meets B at the old gate.", "A pulls B up by the hand."]);
  assert.deepEqual(paragraphStatus(enc), ["synced", "unsynced"], "the edited paragraph waits for Update graph from text");
  assert.ok(setDialogueLine(p, "village-encounter", 0, { text: "Thanks. Shall we go?" }));
  assert.equal(enc.dialogue, "B: Thanks. Shall we go?");
  assert.ok(setDialogueLine(p, "village-encounter", 0, { text: "Thanks. Shall we go?", speakerId: "pa" }));
  assert.equal(enc.dialogue, "A: Thanks. Shall we go?");
  assert.ok(setDialogueLine(p, "village-encounter", 1, { text: "Let’s.", speakerId: "pb" }));
  assert.deepEqual(dialogueLines(enc), ["A: Thanks. Shall we go?", "B: Let’s."]);
  assert.ok(setDialogueLine(p, "village-encounter", 0, { text: "" }));
  assert.deepEqual(dialogueLines(enc), ["B: Let’s."]);
  assert.ok(setParagraph(p, "village-encounter", 0, ""));
  assert.equal(paragraphs(enc.draft).length, 1);
  assert.ok(!setSceneTitle(p, "village-encounter", "  "));
  assert.ok(setSceneTitle(p, "village-encounter", "At the gate"));
  assert.equal(enc.title, "At the gate");
  validateProject(p, { restoreSuggestions: true });
});

test("the stager board keeps notes, images and pins, and survives validation", async () => {
  const { ensureBoard, newSceneAt, freeSlot, addBoardNote, addBoardImage, writeActionIntoDraft } = await import("../src/writing/writing-model.js");
  const { removeUnusedArtwork } = await import("../src/media.js");
  const p = fresh();
  const slot = freeSlot(p, 1.5);
  assert.deepEqual(slot, { start: 4.2, end: 5.2 }, "a new scene starts after the scenes already on the track");
  const s = newSceneAt(p, slot.start, slot.end);
  assert.equal(s.title, "Untitled scene");
  assert.deepEqual(s.cast, []);
  const note = addBoardNote(s, { text: "A’s scarf is torn", color: "pink" });
  note.link = { kind: "persona", id: "pa" };
  p.assets["asset-ref1"] = { name: "ref.png", data: "data:image/png;base64,AAAA" };
  addBoardImage(s, "asset-ref1", { caption: "Road at dusk" });
  s.action = "D blocks the road. B draws a blade.";
  assert.equal(writeActionIntoDraft(s), 2);
  assert.equal(writeActionIntoDraft(s), 0, "sentences already in the draft are not added twice");
  initializeSync(p);
  const v = validateProject(p, { restoreSuggestions: true });
  const b = v.scenes.find((x) => x.id === s.id).board;
  assert.equal(b.notes[0].link.id, "pa");
  assert.equal(b.images[0].asset, "asset-ref1");
  removeUnusedArtwork(p);
  assert.ok(p.assets["asset-ref1"], "board images are not treated as unused artwork");
  const { cardPos, BOARD_LAYOUT } = await import("../src/writing/writing-model.js");
  assert.deepEqual(cardPos(s, "stage"), BOARD_LAYOUT.stage, "cards start from the board layout");
  s.board.pos.stage = [40, 12];
  assert.deepEqual(validateProject(p, { restoreSuggestions: true }).scenes.find((x) => x.id === s.id).board.pos.stage, [40, 12], "moved cards keep their place");
  s.board.pos.poster = [1, 1];
  assert.equal(validateProject(p, { restoreSuggestions: true }).scenes.find((x) => x.id === s.id).board, undefined, "unknown card positions are not accepted");
  delete s.board.pos.poster;
  s.board.notes[0].color = "chartreuse";
  assert.equal(validateProject(p, { restoreSuggestions: true }).scenes.find((x) => x.id === s.id).board, undefined, "a malformed board is dropped, the project still opens");
  ensureBoard(s);
});

// ------------------------------------------------------------------ stager: dialogue rows
import { dialogueRows, setDialogueRow, renamePersona, dialogueLines } from "../src/writing/writing-model.js";
import { chapterBeats as beatsOf } from "../src/writing/manga-render.js";

test("dialogue rows round-trip the stored text; editing one row leaves the others as typed", () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "village-encounter");
  s.dialogue = "b:  Thank you.\nRinn: Who are you?\nJust a line.";
  const rows = dialogueRows(p, s);
  assert.deepEqual(rows.map((r) => [r.speakerId, r.name, r.text, r.unknown]), [
    ["pb", "b", "Thank you.", false], [null, "Rinn", "Who are you?", true], [null, null, "Just a line.", false]]);
  setDialogueRow(p, s.id, 2, { text: "Just one line." });
  assert.equal(s.dialogue, "b:  Thank you.\nRinn: Who are you?\nJust one line.", "untouched rows keep their exact text");
  setDialogueRow(p, s.id, 1, { speakerId: "pa", text: "Who are you?" });
  assert.equal(dialogueLines(s)[1], "A: Who are you?", "picking a speaker fixes an unknown name");
  setDialogueRow(p, s.id, 1, { speakerId: "", text: "Who are you?" });
  assert.equal(dialogueLines(s)[1], "Who are you?", "no speaker drops the prefix");
  setDialogueRow(p, s.id, 3, { speakerId: "pb", text: "Let’s go." });
  setDialogueRow(p, s.id, 0, { text: "" });
  assert.deepEqual(dialogueLines(s), ["Who are you?", "Just one line.", "B: Let’s go."]);
});

test("an unknown speaker is flagged; the manga gives its line to the first on stage (unchanged)", () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "departure");
  s.dialogue = "Rinn: Over here!";
  assert.equal(dialogueRows(p, s)[0].unknown, true);
  const line = beatsOf(p).flatMap((b) => b.dialogue).find((d) => d.text === "Over here!");
  assert.equal(line.speakerId, "pa", "A stands left-most on the Departure stage");
});

test("renaming a persona updates Name: prefixes in dialogue in the same step", () => {
  const p = figureOneProject();
  const s = p.scenes.find((x) => x.id === "village-encounter");
  assert.match(s.dialogue, /^B: /);
  renamePersona(p, "pb", "Rin");
  assert.match(s.dialogue, /^Rin: Thank you/);
  assert.equal(dialogueRows(p, s)[0].speakerId, "pb");
});

test("onion skin: the previous scene's shared people, and carrying their positions over", async () => {
  const { previousStage, carryOverPositions, stagePlace } = await import("../src/writing/writing-model.js");
  const { figureOneProject } = await import("../src/model.js");
  const p = figureOneProject();
  const [first, second] = [...p.scenes].sort((a, b) => a.start - b.start);
  assert.equal(previousStage(p, first.id), null, "the first scene has none");
  const prev = previousStage(p, second.id);
  assert.equal(prev.scene.id, first.id);
  assert.deepEqual(prev.shared, second.cast.filter((id) => first.cast.includes(id)));
  assert.ok(prev.shared.length >= 1);
  const id = prev.shared[0];
  first.placements = first.placements.filter((v) => v.id !== id);
  const i = first.cast.indexOf(id);
  assert.deepEqual(previousStage(p, second.id).places.find((v) => v.id === id), { id, x: ((i + 1) * 100) / (first.cast.length + 1), y: 50 }, "someone never dragged stands in their default spot");
  first.placements.push({ id, x: 12, y: 80, scale: 1 });
  const before = JSON.stringify(p.scenes.filter((s) => s.id !== second.id));
  const n = carryOverPositions(p, second.id);
  assert.ok(n >= 1);
  assert.deepEqual(stagePlace(second, id), { x: 12, y: 80 });
  for (const s of prev.shared) assert.deepEqual(stagePlace(second, s), stagePlace(first, s));
  assert.equal(JSON.stringify(p.scenes.filter((s) => s.id !== second.id)), before, "only this scene changes");
  assert.equal(carryOverPositions(p, second.id), 0, "a second time moves nobody");
});

test("paste and drop: a lone web address is a link card, other text a note; limits add what fits and count the rest", async () => {
  const { classifyText, addDropped, addBoardNote, addBoardImage } = await import("../src/writing/writing-model.js");
  const { figureOneProject } = await import("../src/model.js");
  assert.deepEqual(classifyText("  https://example.org/a?b=1  "), { kind: "link", text: "", url: "https://example.org/a?b=1" });
  assert.equal(classifyText("see https://example.org").kind, "note", "a URL inside a sentence stays a note");
  assert.equal(classifyText("javascript:alert(1)").kind, "note");
  assert.equal(classifyText("www.example.org").kind, "note", "only http(s) addresses become links");
  assert.equal(classifyText("   "), null);
  assert.equal(classifyText("x".repeat(2500)).text.length, 2000, "keeps the first 2000 characters");
  const p = figureOneProject();
  const s = p.scenes[0];
  const img = (n) => ({ name: `pic${n}.png`, data: `data:image/png;base64,iVBORw0KGgo${n}` });
  // two images and a link in one go
  let r = addDropped(p, s, { assets: [img(1), img(2)], texts: ["https://example.org"] }, { x: 40, y: 20 });
  assert.deepEqual(r, { added: 3, skipped: 0 });
  assert.equal(s.board.images.length, 2);
  assert.deepEqual(s.board.images.map((i) => i.caption), ["pic1", "pic2"]);
  assert.equal(s.board.notes.at(-1).kind, "link");
  assert.equal(s.board.images[0].x, 40, "the first lands at the drop point");
  // fill the board almost to the limits, then drop more than fits
  while (s.board.images.length < 19) addBoardImage(s, Object.keys(p.assets)[0]);
  while (s.board.notes.length < 59) addBoardNote(s, { text: "n" });
  r = addDropped(p, s, { assets: [img(3), img(4), img(5)], texts: ["a", "b", "c"] });
  assert.deepEqual(r, { added: 2, skipped: 4 });
  assert.equal(s.board.images.length, 20);
  assert.equal(s.board.notes.length, 60);
  assert.equal(addDropped(p, s, { texts: ["  "] }).added, 0, "blank text adds nothing");
});

test("Stager adds a named character to the scene and graph once and reuses them across graph changes", () => {
  const p = newProject();
  const a = newSceneAt(p, 0, 1);
  assert.equal(addToCast(p, a, { name: "  " }), false);
  assert.equal(addToCast(p, a, { name: "  Mina " }), true);
  assert.equal(addToCast(p, a, { name: "mina" }), false);
  const id = a.cast[0];
  assert.deepEqual(p.nets[0].personaIds, [id]);
  assert.deepEqual(p.nets[0].nodes[id], [50, 50]);
  p.nets.push({ ...p.nets[0], id: "next", time: 1, personaIds: [], nodes: {}, relations: [] });
  const b = newSceneAt(p, 1, 2);
  assert.ok(addToCast(p, b, { name: "Mina", position: { x: 18, y: 45 } }));
  assert.equal(p.personas.length, 1);
  assert.deepEqual(b.placements, [{ id, x: 18, y: 45, scale: 1 }]);
  assert.deepEqual(p.nets[1].personaIds, [id]);
  validateProject(p);
});
