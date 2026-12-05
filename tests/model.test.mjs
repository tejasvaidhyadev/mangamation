import test from "node:test";
import assert from "node:assert/strict";
import {
  exampleProject,
  figureOneProject,
  newProject,
  copy,
  activeNet,
  sceneCast,
  netAt,
  setRelation,
  reconcileScenes,
  proposeWriting,
  proposeFromText,
  proposeDraftFromStaging,
  acceptSuggestion,
  buildPanels,
  validateProject,
  exportDraft,
  orderedScenes,
} from "../src/model.js";
import { panelSVG, readerHTML } from "../src/art.js";

test("example and empty projects round trip through validation", () => {
  for (const p of [exampleProject(), newProject()])
    assert.deepEqual(validateProject(p), p);
});
test("scene order follows start time and track even with an older saved reading order", () => {
  const scenes = [
    { id: "end", start: 8, track: 0 },
    { id: "overlap", start: 2, track: 1 },
    { id: "start", start: 2, track: 0 },
  ];
  const project = { scenes, readingOrder: ["end", "overlap", "start"] };
  assert.deepEqual(orderedScenes(project).map((s) => s.id), ["start", "overlap", "end"]);
});
test("active net uses scene start, includes exact boundaries and ignores array ordering", () => {
  const p = exampleProject();
  p.nets.reverse();
  assert.equal(activeNet(p, 3.99).id, "net-beginning");
  assert.equal(activeNet(p, 4).id, "net-alliance");
  assert.equal(activeNet(p, 999).id, "net-alliance");
});
test("new nets clone active state without modifying earlier moments", () => {
  const p = exampleProject(),
    n = netAt(p, 2, "Crossroads");
  setRelation(p, n, "aiko", "ren", "Rivals");
  assert.equal(activeNet(p, 1).relations[0].label, "Strangers");
  assert.equal(activeNet(p, 3).relations[0].label, "Rivals");
  assert.equal(activeNet(p, 4).relations[0].label, "Allies");
  assert.throws(() => netAt(p, 2), /already exists/);
});
test("moving a scene to an earlier net rebinds cast and panel focus", () => {
  const p = exampleProject(),
    s = p.scenes.find((s) => s.id === "departure");
  p.nets[0].personaIds = ["aiko"];
  p.nets[0].relations = [];
  s.start = 1;
  assert.deepEqual(
    sceneCast(p, s).map((p) => p.id),
    ["aiko"],
  );
  reconcileScenes(p);
  assert.deepEqual(s.cast, ["aiko"]);
  assert.equal(s.placements.length, 1);
  assert.ok(s.panels.every((v) => !v.focus || v.focus === "aiko"));
  validateProject(p);
});
test("graph changes only propose writing; approve, edit, reject are independent", () => {
  const p = exampleProject(),
    s = p.scenes[2],
    original = s.draft;
  setRelation(p, activeNet(p, s.start), "aiko", "ren", "Rivals");
  const proposal = proposeWriting(p, s);
  assert.equal(s.draft, original);
  assert.match(proposal.text, /rivals/);
  proposal.text = "Aiko and Ren compete for the same map.";
  acceptSuggestion(p, proposal);
  assert.ok(s.draft.endsWith(proposal.text));
  assert.equal(proposal.status, "accepted");
  assert.throws(() => acceptSuggestion(p, proposal), /already/);
});
test("text-to-net proposals preserve past nets and require explicit approval", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  s.draft = "Aiko and Ren no longer trust each other.";
  const list = proposeFromText(p, s);
  assert.equal(list.length, 1);
  assert.equal(list[0].label, "Distrust");
  assert.equal(p.nets.length, 2);
  acceptSuggestion(p, list[0]);
  assert.equal(p.nets.length, 3);
  assert.equal(activeNet(p, 6).relations[0].label, "Allies");
  assert.equal(activeNet(p, 7).relations[0].label, "Distrust");
  assert.equal(s.draft, "Aiko and Ren no longer trust each other.");
  validateProject(p);
});
test("ambiguous text is not inferred and repeated reviews do not duplicate proposals", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  s.draft = "They are now rivals.";
  assert.equal(proposeFromText(p, s).length, 0);
  s.draft = "Aiko and Ren are now rivals.";
  assert.equal(proposeFromText(p, s).length, 1);
  assert.equal(proposeFromText(p, s).length, 0);
});
test("stale text, stale graph, and net-time collisions cannot silently overwrite work", () => {
  for (const mutation of ["text", "net", "move", "collision"]) {
    const p = exampleProject(),
      s = p.scenes[2];
    s.draft = "Aiko and Ren are now rivals.";
    const [suggestion] = proposeFromText(p, s);
    if (mutation === "text") s.draft += " A new sentence.";
    if (mutation === "net")
      setRelation(p, activeNet(p, s.start), "aiko", "ren", "Friends");
    if (mutation === "move") s.start = 1;
    if (mutation === "collision") netAt(p, 7, "Existing moment");
    const before = copy(p);
    assert.throws(
      () => acceptSuggestion(p, suggestion),
      /changed|already exists/,
    );
    assert.deepEqual(p, before);
  }
});
test("one scene can be rebuilt without touching any other panel", () => {
  const p = exampleProject(),
    s = p.scenes[2],
    other = copy(p.scenes[0]);
  s.panels[0].caption = "A custom caption";
  s.panels = buildPanels(p, s);
  assert.deepEqual(p.scenes[0], other);
  assert.equal(s.panels.length, Math.ceil(s.duration));
  assert.ok(s.panels[0].caption.includes("Aiko reaches down"));
  assert.notEqual(s.panels[0].caption, "A custom caption");
});
test("persona appearance updates are reflected by the same panel identity", () => {
  const p = exampleProject(),
    s = p.scenes[2],
    panel = s.panels[0],
    before = panelSVG(p, s, panel);
  p.personas[0].hair = "long";
  assert.notEqual(panelSVG(p, s, panel), before);
  assert.equal(s.panels[0].id, panel.id);
});
test("invalid project imports reject unsafe geometry and broken references", () => {
  const cases = [
    (p) => (p.version = 1),
    (p) => (p.personas[0].id = 'x" onload="alert(1)'),
    (p) => (p.personas[0].color = "red"),
    (p) => (p.nets[0].time = 4),
    (p) => (p.nets[0].nodes.aiko = [Infinity, 0]),
    (p) => (p.nets[0].relations[0].to = "missing"),
    (p) => p.scenes[0].cast.push("missing"),
    (p) => (p.scenes[0].duration = -1),
    (p) => (p.scenes[0].track = 1.5),
    (p) => (p.scenes[0].cards.action = ["x", 4]),
    (p) => (p.scenes[0].panels[0].motion = "evil"),
    (p) => (p.scenes[0].strokes = [[[100001, 0]]]),
  ];
  for (const mutate of cases) {
    const p = exampleProject();
    mutate(p);
    assert.throws(() => validateProject(p), /Invalid project/);
  }
});
test("standalone manga reader escapes user text and has no external dependencies", () => {
  const p = exampleProject(),
    hostile = '</script><img src=x onerror="alert(1)">';
  p.title = hostile;
  p.personas[0].name = hostile;
  p.scenes[0].panels[0].caption = hostile;
  const html = readerHTML(p);
  assert.ok(!html.includes(hostile));
  assert.equal((html.match(/<script>/g) || []).length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.ok(!html.includes("http://127.0.0.1"));
  assert.ok(!html.includes("<script src="));
  assert.match(html, /Play animation/);
  assert.match(html, /Print \/ Save PDF/);
  assert.match(exportDraft(p), /Track 2/);
});

test("review queue survives local reload but is cleared on file import", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  s.draft = "Aiko and Ren are now rivals.";
  proposeFromText(p, s);
  const restored = validateProject(JSON.parse(JSON.stringify(p)), {
    restoreSuggestions: true,
  });
  assert.equal(restored.suggestions.length, 1);
  acceptSuggestion(restored, restored.suggestions[0]);
  assert.equal(activeNet(restored, 7).relations[0].label, "Rivals");
  assert.deepEqual(validateProject(p).suggestions, []);
});
test("graph suggestion replaces an explicit conflicting passage after approval", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  s.draft = "The sun rises. Aiko and Ren are now rivals. The gates open.";
  const suggestion = proposeWriting(p, s);
  assert.equal(suggestion.replaceText, "Aiko and Ren are now rivals.");
  assert.match(s.draft, /rivals/);
  acceptSuggestion(p, suggestion);
  assert.equal(
    s.draft,
    "The sun rises. Aiko and Ren are allies. The gates open.",
  );
});
test("negated relationships and substrings of other names are not inferred", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  for (const text of [
    "Aiko and Ren are not rivals.",
    "Aiko and Ren are no longer friends.",
    "Aiko and Renata are rivals.",
  ]) {
    s.draft = text;
    assert.equal(proposeFromText(p, s).length, 0);
  }
  s.draft = "Aiko and Ren cannot trust one another.";
  assert.equal(proposeFromText(p, s)[0].label, "Distrust");
});
test("same-net timing edits and renamed cast invalidate a pending review", () => {
  for (const change of [(s) => (s.duration = 4), (s) => (s.start = 4.5)]) {
    const p = exampleProject(),
      s = p.scenes[2];
    s.draft = "Aiko and Ren are now rivals.";
    const [q] = proposeFromText(p, s);
    change(s);
    assert.throws(() => acceptSuggestion(p, q), /changed/);
  }
  const p = exampleProject(),
    s = p.scenes[2],
    q = proposeWriting(p, s);
  p.personas[0].name = "Akira";
  assert.throws(() => acceptSuggestion(p, q), /changed/);
});
test("a failed proposed net operation leaves no partial net behind", () => {
  const p = exampleProject(),
    s = p.scenes[2];
  s.draft = "Aiko and Ren are now rivals.";
  const [q] = proposeFromText(p, s);
  q.label = "";
  const before = copy(p);
  assert.throws(() => acceptSuggestion(p, q), /label/);
  assert.deepEqual(p, before);
});

test("staging notes produce an approval-gated draft and detect changed source notes", () => {
  const p = exampleProject(),
    s = p.scenes[2],
    original = s.draft;
  const q = proposeDraftFromStaging(p, s);
  assert.equal(s.draft, original);
  assert.equal(q.text, s.action + "\n\n" + s.dialogue);
  acceptSuggestion(p, q);
  assert.equal(s.draft, q.text);
  s.action = "A new action.";
  const q2 = proposeDraftFromStaging(p, s);
  s.action = "A newer action.";
  assert.throws(() => acceptSuggestion(p, q2), /changed/);
});

test("a net interval groups scenes by their start, including overlapping scenes and exact boundaries", async () => {
  const { netWindow } = await import("../src/model.js");
  const p = exampleProject();
  p.scenes[0].start = 3;
  p.scenes[0].duration = 4;
  p.scenes[1].start = 4;
  p.scenes[1].track = 1;
  p.scenes[2].start = 4;
  p.scenes[2].track = 2;
  p.nets.reverse();
  assert.deepEqual(
    netWindow(
      p,
      p.nets.find((n) => n.id === "net-beginning"),
    ),
    { start: 0, end: 4, sceneIds: [p.scenes[0].id] },
  );
  assert.deepEqual(
    netWindow(
      p,
      p.nets.find((n) => n.id === "net-alliance"),
    ),
    { start: 4, end: null, sceneIds: [p.scenes[1].id, p.scenes[2].id] },
  );
});

test("stager fields are optional; malformed ones are dropped and the project still opens", () => {
  const p = figureOneProject();
  p.scenes[0].settingLocked = true;
  p.scenes[1].settingLocked = "yes";
  const v = validateProject(JSON.parse(JSON.stringify(p)));
  assert.equal(v.scenes[0].settingLocked, true, "kept through export and import");
  assert.equal("settingLocked" in v.scenes[1], false);
});

test("an image on the stager can be pinned; a malformed pin is dropped, the board kept", () => {
  const p = figureOneProject();
  p.assets = { "asset-img1": { name: "ref.png", data: "data:image/png;base64,iVBORw0KGgo=" } };
  p.scenes[0].board = { pos: {}, notes: [], images: [
    { id: "i1", asset: "asset-img1", caption: "B's coat", x: 10, y: 10, link: { kind: "persona", id: "pb" } },
    { id: "i2", asset: "asset-img1", caption: "", x: 20, y: 20, link: { kind: "nowhere", id: 7 } },
  ] };
  const v = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(v.scenes[0].board.images[0].link, { kind: "persona", id: "pb" });
  assert.equal("link" in v.scenes[0].board.images[1], false);
  assert.equal(v.scenes[0].board.images.length, 2);
});

test("faces chosen on the stage are kept; unknown people or faces are dropped", () => {
  const p = figureOneProject();
  p.scenes[0].expressions = { pa: "smile", pb: "furious", ghost: "sad" };
  p.scenes[1].expressions = "sad";
  const v = validateProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(v.scenes[0].expressions, { pa: "smile" }, "kept through export and import");
  assert.equal("expressions" in v.scenes[1], false);
});

test("typed board cards and the library: optional, validated, kept through export and import", async () => {
  const { saveToLibrary, addFromLibrary, addBoardNote } = await import("../src/writing/writing-model.js");
  const p = figureOneProject();
  const s = p.scenes[0];
  s.board = { pos: {}, images: [], notes: [
    { id: "n1", text: "a red umbrella", x: 5, y: 5, color: "blue", link: null, kind: "prop" },
    { id: "n2", text: "", x: 5, y: 5, color: "blue", link: null, kind: "link", url: "https://example.org/ref" },
    { id: "n3", text: "x", x: 5, y: 5, color: "yellow", link: null, kind: "spell", url: "javascript:alert(1)", fromLibrary: "yes" },
    { id: "n4", text: "y", x: 5, y: 5, color: "yellow", link: null, kind: "note", url: "https://example.org" },
  ] };
  p.library = [
    { id: "lib1", kind: "outfit", text: "a torn blazer", color: "pink" },
    { id: "lib2", kind: "link", text: "", color: "blue", url: "ftp://nope" },
    { id: "lib1", kind: "note", text: "duplicate id", color: "yellow" },
    "junk",
  ];
  const v = validateProject(JSON.parse(JSON.stringify(p)));
  const notes = v.scenes[0].board.notes;
  assert.equal(notes.length, 4, "the board and every card are kept");
  assert.equal(notes[0].kind, "prop");
  assert.equal(notes[1].url, "https://example.org/ref");
  assert.ok(!("kind" in notes[2]) && !("url" in notes[2]) && !("fromLibrary" in notes[2]), "malformed kind, url and mark are dropped");
  assert.ok(!("url" in notes[3]), "only a link card has an address");
  assert.deepEqual(v.library, [{ id: "lib1", kind: "outfit", text: "a torn blazer", color: "pink" }]);
  const w = validateProject(JSON.parse(JSON.stringify({ ...p, library: "nope" })));
  assert.equal("library" in w, false);
  // a plain note is stored exactly as before (no kind field)
  const fresh = figureOneProject();
  const plain = addBoardNote(fresh.scenes[0], { text: "hi" });
  assert.deepEqual(Object.keys(plain).sort(), ["color", "id", "link", "text", "x", "y"]);
  // library: a copy, marked, and edits don't spread
  const item = saveToLibrary(fresh, { kind: "prop", text: "a lantern", color: "blue" });
  const a = addFromLibrary(fresh, fresh.scenes[0], item.id, { x: 10, y: 10 });
  const b = addFromLibrary(fresh, fresh.scenes[1], item.id);
  assert.equal(a.kind, "prop"); assert.equal(a.fromLibrary, true); assert.notEqual(a.id, b.id);
  a.text = "a broken lantern";
  assert.equal(b.text, "a lantern"); assert.equal(fresh.library[0].text, "a lantern");
  fresh.library = Array.from({ length: 200 }, (_, i) => ({ id: "l" + i, kind: "note", text: "", color: "yellow" }));
  assert.throws(() => saveToLibrary(fresh, { text: "one too many" }), /200/);
});
