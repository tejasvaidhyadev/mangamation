import test from "node:test";
import assert from "node:assert/strict";
import { newProject, exampleProject, copy, activeNet } from "../src/model.js";
import { renderUI } from "../src/ui.js";
import { workspaceSelection, availableSceneTrack } from "../src/selection.js";
const state = (p, mode = "graph") => ({
  sceneId: p.scenes[0]?.id,
  mode,
  preview: "text",
  tool: "select",
  timeScale: 80,
  projectId: "test",
});

test("new scenes prefer a free track rather than obscuring an existing scene", () => {
  const p = newProject();
  p.scenes = [{ track: 0, start: 4, duration: 2 }];
  assert.equal(availableSceneTrack(p, 5), 1);
  assert.equal(availableSceneTrack(p, 6), 0);
  assert.equal(availableSceneTrack(p, 2), 0);
});

test("the authoring surface exposes relation nets and scenes without a storyboard workflow", () => {
  const p = exampleProject(),
    html = renderUI(p, state(p));
  assert.match(html, /data-action="graph"[^>]*>.*Relation net/);
  assert.match(html, /data-action="stage"[^>]*>.*Scene stager/);
  assert.doesNotMatch(
    html,
    /Storyboard|data-action="board"|canvas-frame|panel-layers|Import script|panels ready/,
  );
  assert.match(html, /aria-label="Story timeline"/);
  assert.doesNotMatch(html, /<details class="timeline/);
});

test("an empty story provides persona and scene entry points without requiring panels", () => {
  const p = newProject();
  assert.match(renderUI(p, state(p)), /Start with your personas/);
  assert.match(renderUI(p, state(p, "stage")), /Stage a scene/);
});

test("scene staging and text preview render from the selected scene and active net", () => {
  const p = exampleProject(),
    u = state(p, "stage");
  u.sceneId = p.scenes[2].id;
  const html = renderUI(p, u),
    s = p.scenes[2];
  assert.match(html, new RegExp(`data-scene-id="${s.id}"`));
  assert.ok(html.includes(activeNet(p, s.start).label));
  for (const card of ["cast", "background", "action", "dialogue", "notes"])
    assert.ok(html.includes(`data-card="${card}"`));
  assert.match(html, /data-action="sync"/);
  assert.doesNotMatch(html, /data-action="add-panel"/);
});

test("manga and existing image controls stay within the selected scene preview", () => {
  const p = exampleProject(),
    u = state(p, "stage");
  u.preview = "manga";
  u.panelId = p.scenes[0].panels[0].id;
  const html = renderUI(p, u);
  assert.match(html, /Manga preview/);
  assert.match(html, /data-action="panel-artwork"/);
  assert.match(html, /data-image-panel="test:/);
  assert.doesNotMatch(html, /data-action="canvas-frame"|data-action="board"/);
});

test("rendering either workspace does not migrate, delete, or rewrite saved content", () => {
  const p = exampleProject();
  p.scenes[0].canvas = { x: 64, y: 64 };
  p.scenes[0].panels[0].frame = { x: 64, y: 128, width: 288, height: 315 };
  const before = copy(p);
  renderUI(p, state(p));
  renderUI(p, state(p, "stage"));
  assert.deepEqual(p, before);
});

test("connection instructions and persona name buttons follow the same two-node workflow", () => {
  const p = exampleProject(),
    u = state(p);
  u.tool = "connect";
  u.connectFrom = "aiko";
  const html = renderUI(p, u);
  assert.match(html, /2\. Connect <strong>Aiko<\/strong> to another persona/);
  assert.match(html, /data-action="graph-persona" data-id="ren"/);
  assert.match(html, /Cancel connection/);
});
test("selecting another net selects a matching scene, never an unrelated draft", () => {
  const p = exampleProject(),
    u = state(p);
  u.netId = "net-alliance";
  const html = renderUI(p, u);
  assert.doesNotMatch(html, /You are viewing a different net/);
  assert.match(html, /data-scene-id="departure"/);
  assert.equal(workspaceSelection(p, u).sceneId, "departure");
  assert.match(html, /Show this scene’s relation net/);
  assert.match(html, /data-active-net="net-beginning"/);
  assert.match(html, /Active from 4 onward/);
});

test("a net with no scenes has an explicit empty preview and creates a scene at that net", () => {
  const p = exampleProject(),
    u = state(p);
  p.nets[1].time = 20;
  u.netId = p.nets[1].id;
  const selected = workspaceSelection(p, u),
    html = renderUI(p, u);
  assert.equal(selected.sceneId, null);
  assert.deepEqual(workspaceSelection(p, { ...u, ...selected }), selected);
  assert.match(html, /No scene uses this net yet/);
  assert.match(html, /data-start="20"/);
  assert.match(html, /data-action="sync"[^>]*disabled/);
  assert.doesNotMatch(html, /id="draft"/);
});

test("choosing a scene follows its active net and keeps a matching selection when possible", () => {
  const p = exampleProject(),
    u = state(p);
  const s = p.scenes[1];
  u.sceneId = s.id;
  u.netId = activeNet(p, s.start).id;
  assert.equal(workspaceSelection(p, u).sceneId, s.id);
  u.netId = null;
  const html = renderUI(p, u);
  assert.ok(html.includes(`data-scene-id="${s.id}"`));
  assert.match(html, /class="sync-status" role="status"/);
});
test("animation is scoped to the selected scene and unavailable when that scene has no panels", () => {
  const p = exampleProject(),
    u = state(p, "stage");
  u.preview = "manga";
  p.scenes[0].panels = [];
  const html = renderUI(p, u);
  assert.match(html, /data-action="play" disabled/);
  assert.match(html, /Play scene animation/);
});

test("a single Sync action replaces the scattered review and build controls", () => {
  const p = exampleProject();
  for (const preview of ["text", "manga"]) {
    const html = renderUI(p, { ...state(p), preview });
    assert.equal((html.match(/data-action="sync"/g) || []).length, 1);
    assert.doesNotMatch(
      html,
      /data-action="(?:suggest-writing|review-text|draft-staging|build-panels)"/,
    );
    assert.match(
      html,
      /<details class="graph-list"><summary>Personas & relationships/,
    );
    assert.equal((html.match(/data-action="add-scene"/g) || []).length, 1);
  }
});
