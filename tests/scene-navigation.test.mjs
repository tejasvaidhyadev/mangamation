import test from "node:test";
import assert from "node:assert/strict";
import { newProject, netAt, setRelation, activeNet, copy } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { newSceneAt, newPersona, ensureWriting } from "../src/writing/writing-model.js";
import { stagerNavigation } from "../src/writing/scene-navigation.js";
import { planWritingUpdate, divergence, planDirectionalUpdate } from "../src/writing/writing-plan.js";
import { prepareSync, applySyncPlan } from "../src/writing/writing-sync.js";

function mystery() {
  const p = newProject(), first = newSceneAt(p, 0, 2);
  initializeSync(p); ensureWriting(p);
  const a = newPersona(p, { name: "Mara" }), b = newPersona(p, { name: "Theo" });
  const g1 = p.nets[0];
  g1.personaIds.push(a.id, b.id); g1.nodes[a.id] = [30, 40]; g1.nodes[b.id] = [70, 40];
  setRelation(p, g1, a.id, b.id, "Strangers");
  const second = newSceneAt(p, 2, 3); second.title = "The hidden lining";
  initializeSync(p);
  const g2 = netAt(p, 2, "A new clue");
  return { p, first, second, g1, g2 };
}

test("returning through the Stager tab keeps the newly selected scene despite an older draft selection", () => {
  const { p, first, second, g2 } = mystery();
  const state = { sceneId: second.id, rightSceneId: first.id, playhead: 2 };
  const before = copy(p);
  const target = stagerNavigation(p, state);
  assert.deepEqual(target, { sceneId: second.id, playhead: 2 });
  assert.equal(activeNet(p, target.playhead).id, g2.id);
  assert.deepEqual(state, { sceneId: second.id, rightSceneId: first.id, playhead: 2 });
  assert.deepEqual(p, before, "navigation cannot settle pending Sync or mutate story data");
});

test("the explicit writing-to-Stager arrow follows its draft scene and excludes the old scene's end boundary", () => {
  const { p, first, second, g1 } = mystery();
  const state = { sceneId: second.id, rightSceneId: first.id, playhead: 2 };
  assert.deepEqual(stagerNavigation(p, state, { fromWriting: true }), { sceneId: first.id, playhead: 0 });
  const explicit = stagerNavigation(p, state, { sceneId: first.id });
  assert.equal(activeNet(p, explicit.playhead).id, g1.id);
  assert.deepEqual(stagerNavigation(p, { ...state, sceneId: first.id, playhead: 1.5 }), { sceneId: first.id, playhead: 1.5 });
  assert.deepEqual(stagerNavigation({ ...p, scenes: [] }, state), {});
});

test("pending graph previews never place synthetic first-scene paragraphs under a later scene's net", async () => {
  const { p, first, second, g1, g2 } = mystery();
  const earlier = divergence(p).get(first.id).pending;
  g2.relations[0].label = "Trusts";
  const before = copy(p), writing = planWritingUpdate(p);
  const later = writing.filter(item => item.netId === g2.id);
  assert.equal(later.length, 1);
  assert.equal(later[0].change.label, "Trusts");
  assert.deepEqual(later[0].targets, [{ kind: "insert", sceneId: second.id, before: null }]);
  assert.ok(writing.filter(item => item.netId === g1.id).every(item => item.targets.every(target => target.sceneId === first.id)));
  const badges = divergence(p, { writing });
  assert.equal(badges.get(first.id).pending, earlier);
  assert.ok(badges.get(second.id).pendingItems.some(item => item.label.includes("Trusts")));
  assert.deepEqual(new Set(planDirectionalUpdate(p, { writing, direction: "graph" }).sceneIds), new Set([first.id, second.id]));
  assert.deepEqual(p, before);
  // The same helper serves legacy plans: applying must also keep each net's facts in its own interval.
  const result = applySyncPlan(await prepareSync(p)).project;
  assert.match(result.scenes.find(scene => scene.id === first.id).draft, /strangers/i);
  assert.doesNotMatch(result.scenes.find(scene => scene.id === first.id).draft, /trusts/i);
  assert.match(result.scenes.find(scene => scene.id === second.id).draft, /trusts/i);
  assert.equal(p.scenes[0].draft, ""); assert.equal(p.scenes[1].draft, "");
  assert.deepEqual(p, before);
});
