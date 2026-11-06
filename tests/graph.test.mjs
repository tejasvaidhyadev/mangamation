import test from "node:test";
import assert from "node:assert/strict";
import { exampleProject, copy, validateProject } from "../src/model.js";
import { graphElements, graphPosition, arrangeGraph } from "../src/graph.js";
import { renderUI } from "../src/ui.js";
test("graph movement supports free canvas positions and round trips through project validation", () => {
  const p = exampleProject();
  p.nets[0].nodes.aiko = graphPosition({ x: -1600, y: 1500 });
  assert.deepEqual(p.nets[0].nodes.aiko, [-200, 300]);
  assert.deepEqual(validateProject(copy(p)).nets[0].nodes.aiko, [-200, 300]);
  assert.deepEqual(graphElements(p, p.nets[0])[0].position, {
    x: -1600,
    y: 1500,
  });
  assert.deepEqual(graphPosition({ x: 1e9, y: -1e9 }), [10000, -10000]);
});
test("Cytoscape arrangement separates overlapping nodes and leaves authored data untouched", () => {
  const p = exampleProject(),
    n = p.nets[0];
  for (const id of n.personaIds) n.nodes[id] = [50, 50];
  const before = copy(p),
    positions = arrangeGraph(p, n);
  assert.deepEqual(p, before);
  assert.deepEqual(Object.keys(positions).sort(), [...n.personaIds].sort());
  const values = Object.values(positions);
  for (let i = 0; i < values.length; i++)
    for (let j = i + 1; j < values.length; j++)
      assert.ok(
        Math.abs(values[i][0] - values[j][0]) * 8 > 132 ||
          Math.abs(values[i][1] - values[j][1]) * 5 > 52,
        "cards must not overlap",
      );
  n.nodes = positions;
  validateProject(p);
});
test("graph UI keeps the renderer first, selected controls explicit, and only one arrange action", () => {
  const p = exampleProject(),
    n = p.nets[0],
    u = {
      sceneId: p.scenes[0].id,
      mode: "graph",
      preview: "text",
      tool: "select",
      timeScale: 80,
      graphSelection: { type: "node", id: "aiko", netId: n.id },
    };
  const html = renderUI(p, u);
  assert.match(
    html,
    /<div class="graph-board dotted"><div id="cy-graph" tabindex="0"/,
  );
  assert.match(html, /data-action="edit-graph-selection"/);
  assert.equal((html.match(/data-action="arrange-graph"/g) || []).length, 1);
  assert.match(html, /Double-click to edit|graph-selection/);
});
