import test from "node:test";
import assert from "node:assert/strict";
import {
  newProject,
  exampleProject,
  validateProject,
  orderedScenes,
  activeNet,
  netAt,
  exportDraft,
  copy,
} from "../src/model.js";
import {
  parseScript,
  appendScript,
  SCRIPT_EXAMPLE,
  makePanel,
  movePanel,
  duplicatePanel,
  reorderScenes,
  projectProgress,
} from "../src/authoring.js";
import { addArtwork, removeUnusedArtwork } from "../src/media.js";
import { readerHTML, panelSVG } from "../src/art.js";
const data =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4XmP4DwQACfsD/YcUtbcAAAAASUVORK5CYII=";
const populated = () => {
  const p = newProject();
  appendScript(p, parseScript(SCRIPT_EXAMPLE));
  return p;
};

test("Markdown headings and paragraphs become editable panels with a shared named cast", () => {
  const parsed = parseScript(SCRIPT_EXAMPLE);
  assert.equal(parsed.scenes.length, 2);
  assert.equal(parsed.panelCount, 5);
  assert.deepEqual(parsed.names, ["Mika", "Ren"]);
  const p = populated();
  assert.equal(p.personas.length, 2);
  assert.equal(
    p.scenes[0].panels[1].dialogue,
    "Mika: You came.\nRen: I said I would.",
  );
  assert.equal(p.scenes[0].panels[0].illustration, false);
  assert.deepEqual(validateProject(p), p);
  appendScript(p, parsed);
  assert.equal(p.personas.length, 2);
  assert.equal(p.scenes.length, 4);
});
test("Script import accepts prose without headings and treats HTML as literal text", () => {
  const p = newProject();
  appendScript(p, parseScript("<img src=x onerror=alert(1)>\n\nMika: Hello."));
  assert.equal(p.scenes[0].title, "Opening scene");
  const html = readerHTML(p);
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(!html.includes("<img src=x"));
});
test("Empty scripts, oversized scenes, and excessive panel counts produce useful errors", () => {
  for (const s of ["", "---"])
    assert.throws(() => parseScript(s), /Paste|Add at least/);
  assert.throws(() => parseScript("# Scene\n" + "x".repeat(20001)), /20,000/);
  assert.throws(
    () => parseScript("# Scene\n" + Array(31).fill("A beat.").join("\n\n")),
    /30 paragraphs/,
  );
  const p = exampleProject();
  p.scenes[0].start = 999;
  const before = copy(p);
  assert.throws(() => appendScript(p, parseScript(SCRIPT_EXAMPLE)), /timeline/);
  assert.deepEqual(p, before);
});
test("New characters join each time-appropriate net when a script crosses a turning point", () => {
  const p = newProject();
  netAt(p, 2, "Later");
  appendScript(p, parseScript("# One\nMika: Hi.\n\n# Two\nMika: Again."));
  const id = p.personas[0].id;
  for (const s of p.scenes)
    assert.ok(activeNet(p, s.start).personaIds.includes(id));
  validateProject(p);
});
test("Changing reading order preserves story times and drives all exports", () => {
  const p = populated(),
    times = p.scenes.map((s) => s.start),
    ids = p.scenes.map((s) => s.id).reverse();
  reorderScenes(p, ids);
  assert.deepEqual(
    orderedScenes(p).map((s) => s.id),
    ids,
  );
  assert.deepEqual(
    p.scenes.map((s) => s.start),
    times,
  );
  assert.ok(
    exportDraft(p).indexOf("A SMALL PROMISE") <
      exportDraft(p).indexOf("THE LAST TRAIN"),
  );
  assert.ok(
    readerHTML(p).indexOf("A small promise · Panel") <
      readerHTML(p).indexOf("The last train · Panel"),
  );
  assert.throws(() => reorderScenes(p, [ids[0], ids[0]]), /exactly once/);
  validateProject(p);
});
test("Moving a panel across scenes preserves words and art and reconciles its focus", () => {
  const p = populated(),
    [a, b] = p.scenes,
    panel = a.panels[1];
  b.cast = [];
  b.placements = [];
  b.panels.forEach((p) => (p.focus = ""));
  movePanel(p, a.id, b.id, panel.id, 0);
  assert.equal(b.panels[0].dialogue, "Mika: You came.\nRen: I said I would.");
  assert.equal(b.panels[0].focus, "");
  assert.equal(a.panels.length, 2);
  validateProject(p);
  const count = b.panels.length;
  movePanel(p, b.id, b.id, panel.id, 2);
  assert.equal(b.panels[2].id, panel.id);
  assert.equal(b.panels.length, count);
});
test("A full destination rejects a move without removing the source panel", () => {
  const p = populated(),
    [a, b] = p.scenes;
  b.panels = Array.from({ length: 30 }, () => makePanel());
  const before = copy(p);
  assert.throws(() => movePanel(p, a.id, b.id, a.panels[0].id, 0), /30 panels/);
  assert.deepEqual(p, before);
});
test("Duplicating a finished panel preserves content and creates an independent draft", () => {
  const p = populated(),
    s = p.scenes[0];
  s.panels[0].status = "ready";
  const dupe = duplicatePanel(s, s.panels[0].id);
  assert.notEqual(dupe.id, s.panels[0].id);
  assert.equal(dupe.status, "draft");
  dupe.caption = "changed";
  assert.notEqual(dupe.caption, s.panels[0].caption);
});
test("Artwork is deduplicated and cleanup retains every referenced image", () => {
  const p = populated(),
    asset = { name: "sample.png", data };
  const id = addArtwork(p, asset);
  assert.equal(addArtwork(p, asset), id);
  p.scenes[0].panels[0].artwork = id;
  addArtwork(p, { name: "unused.png", data: data.replace("AAAC", "AAAD") });
  assert.equal(Object.keys(p.assets).length, 2);
  removeUnusedArtwork(p);
  assert.deepEqual(Object.keys(p.assets), [id]);
  assert.equal(projectProgress(p).artwork, 1);
  assert.ok(panelSVG(p, p.scenes[0], p.scenes[0].panels[0]).includes(data));
  assert.ok(readerHTML(p).includes(data));
  validateProject(p);
});
test("Import rejects remote or executable artwork, dangling references, and invalid reading order", () => {
  const p = populated(),
    id = addArtwork(p, { name: "a.png", data });
  p.scenes[0].panels[0].artwork = id;
  for (const unsafe of [
    "https://example.org/a.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "javascript:alert(1)",
  ]) {
    const bad = copy(p);
    bad.assets[id].data = unsafe;
    assert.throws(() => validateProject(bad), /embedded PNG/);
  }
  const dangling = copy(p);
  dangling.scenes[0].panels[0].artwork = "asset-missing";
  assert.throws(() => validateProject(dangling), /invalid panel/);
  const order = copy(p);
  order.readingOrder = ["unknown"];
  assert.throws(() => validateProject(order), /reading order/);
  const status = copy(p);
  status.scenes[0].panels[0].status = "published";
  assert.throws(() => validateProject(status), /invalid panel/);
});
test("Older version-two projects remain readable without new artwork or progress fields", () => {
  const p = exampleProject();
  delete p.assets;
  const normalized = validateProject(p);
  assert.deepEqual(normalized.assets, {});
  assert.equal(
    projectProgress(normalized).total,
    p.scenes.reduce((n, s) => n + s.panels.length, 0),
  );
  assert.equal(projectProgress(normalized).ready, 0);
});
