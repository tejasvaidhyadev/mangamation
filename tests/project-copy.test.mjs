import test from "node:test";
import assert from "node:assert/strict";
import { copy, exampleProject, validateProject } from "../src/model.js";
import { MAX_PROJECT_ARTWORK_FILES } from "../src/project-limits.js";

const drawing = "data:image/png;base64,AAAA";

test("Undo snapshots isolate every editable structure while keeping artwork complete", () => {
  const project = exampleProject();
  project.assets["asset-portrait"] = { name: "portrait.png", data: drawing, metadata: { tags: ["reference"] } };
  const before = copy(project);
  project.assets["asset-portrait"].data = "data:image/png;base64,BBBB";
  project.assets["asset-portrait"].metadata.tags.push("changed");
  project.scenes[0].placements[0].x = 100;
  project.nets[0].relations[0].label = "Changed";
  assert.equal(before.assets["asset-portrait"].data, drawing);
  assert.deepEqual(before.assets["asset-portrait"].metadata.tags, ["reference"]);
  assert.notEqual(before.scenes[0].placements[0].x, 100);
  assert.notEqual(before.nets[0].relations[0].label, "Changed");
  before.scenes[0].cast.pop();
  assert.notDeepEqual(before.scenes[0].cast, project.scenes[0].cast);
});

test("copy preserves shared references, cycles, sparse arrays and safe own properties", () => {
  const shared = { image: drawing };
  const value = JSON.parse('{"__proto__":{"safe":true}}');
  value.a = value.b = shared;
  value.self = value;
  value.sparse = new Array(3);
  value.sparse[1] = undefined;
  const clone = copy(value);
  assert.notEqual(clone, value);
  assert.equal(clone.self, clone);
  assert.equal(clone.a, clone.b);
  assert.notEqual(clone.a, shared);
  assert.equal(Object.getPrototypeOf(clone), Object.prototype);
  assert.equal(Object.hasOwn(clone, "__proto__"), true);
  assert.equal(clone.__proto__.safe, true);
  assert.equal(clone.sparse.length, 3);
  assert.equal(0 in clone.sparse, false);
  assert.equal(1 in clone.sparse, true);
});

test("copy keeps native cloning behavior for non-project types and rejects functions", () => {
  const bytes = new Uint8Array([1, 2]);
  const value = { bytes, repeated: bytes, date: new Date(0), map: new Map([["x", bytes]]) };
  const clone = copy(value);
  assert.deepEqual(clone, value);
  assert.notEqual(clone.bytes, bytes);
  assert.equal(clone.bytes, clone.repeated);
  assert.equal(clone.map.get("x"), clone.bytes);
  assert.throws(() => copy({ callback() {} }), { name: "DataCloneError" });
});

test("cached artwork validation still checks changed bytes, names, IDs and limits", () => {
  const project = exampleProject();
  project.assets["asset-portrait"] = { name: "portrait.png", data: drawing };
  validateProject(project);
  const changed = copy(project);
  changed.assets["asset-portrait"].data = "data:image/svg+xml;base64,AAAA";
  assert.throws(() => validateProject(changed), /embedded PNG/);
  project.assets["asset-portrait"].data = "data:image/png;base64,AAA<script>";
  assert.throws(() => validateProject(project), /embedded PNG/);
  project.assets["asset-portrait"].data = drawing;
  validateProject(project);
  project.assets["asset-portrait"].name = "x".repeat(201);
  assert.throws(() => validateProject(project), /embedded PNG/);
  project.assets["asset-portrait"].name = "portrait.png";
  project.assets.bad = project.assets["asset-portrait"];
  assert.throws(() => validateProject(project), /invalid artwork ID/);
  delete project.assets.bad;
  for (let i = 0; i < MAX_PROJECT_ARTWORK_FILES; i++) project.assets[`asset-extra-${i}`] = project.assets["asset-portrait"];
  assert.throws(() => validateProject(project), /too many artwork/);
});

test("validation returns a separate normalized project without changing the editor", () => {
  const project = exampleProject();
  project.assets["asset-portrait"] = { name: "portrait.png", data: drawing };
  const result = validateProject(project);
  result.assets["asset-portrait"].name = "changed.png";
  result.scenes[0].draft = "Changed";
  assert.equal(project.assets["asset-portrait"].name, "portrait.png");
  assert.notEqual(project.scenes[0].draft, "Changed");
});
