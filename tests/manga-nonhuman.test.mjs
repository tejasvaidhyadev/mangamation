import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { figureOneProject, validateProject } from "../src/model.js";
import { isNonhumanPersona } from "../src/writing/character-form.js";
import { artPlan, mangaBuildPlan, chapterBeats } from "../src/writing/manga-render.js";
import { preflightMangaBuild, previewMangaBuildRequests } from "../src/writing/manga-build-plan.js";
import { aiRequestFor, MAX_IMAGE_PROMPT } from "../src/writing/manga-ai-plan.js";

test("only an explicit nonhuman description overrides human form defaults", () => {
  assert.equal(isNonhumanPersona({ description: "A nonhuman creature made of empty bubbles." }), true);
  assert.equal(isNonhumanPersona({ role: "Non-human robot" }), true);
  assert.equal(isNonhumanPersona({ name: "Bubble", description: "Bubble is a nonhuman creature made of bubbles." }), true);
  assert.equal(isNonhumanPersona({ description: "Form: nonhuman cloud." }), true);
  assert.equal(isNonhumanPersona({ description: "An artist drawing a monster.", role: "Human student" }), false);
  assert.equal(isNonhumanPersona({ description: "Not a nonhuman creature." }), false);
  for (const description of ["A human researcher studying nonhuman animals.", "Carries a nonhuman robot.", 'She says "A nonhuman monster".', '"A nonhuman monster" is printed on her shirt.', "Form: not nonhuman.", "Bubble is not a nonhuman creature.", "A human woman; her companion is a nonhuman robot."])
    assert.equal(isNonhumanPersona({ name: "Bubble", description, role: "Human student" }), false, description);
  const p = figureOneProject();
  const plan = artPlan(p);
  assert.ok(plan.some(item => /Look: short spiky hair/.test(item.prompt)));
  assert.ok(plan.every(item => !item.prompt.includes("authored nonhuman body")));
});

test("a nonhuman close-up uses authored form rather than human face, shoulder and hair defaults", () => {
  const p = figureOneProject(), scene = p.scenes[0], person = p.personas[0];
  p.scenes = [scene]; scene.cast = [person.id]; scene.duration = 1;
  Object.assign(person, { name: "Bubble", description: "A nonhuman creature made of three empty speech-bubble shapes. Two dot eyes; no human body.", role: "Bubble creature" });
  Object.assign(scene, { draft: "Bubble waits.", dialogue: "", notes: "Close-up of Bubble.", expressions: {} });
  const item = artPlan(p)[0];
  assert.match(item.prompt, /Close-up of Bubble's authored nonhuman form/);
  assert.doesNotMatch(item.prompt, /face and shoulders|Look:|no speech balloons/);
  assert.match(item.prompt, /Empty balloon-shaped forms are allowed only/);
  assert.match(item.prompt, /Draw no text/);
});

test("the complete Gulf build keeps nonhuman form in panel, cover and generated-reference instructions", () => {
  const raw = JSON.parse(readFileSync(new URL("../docs/test-stories/mind-the-gulf.mangamation.json", import.meta.url)));
  const p = validateProject(raw), before = structuredClone(p), beats = chapterBeats(p);
  const plan = mangaBuildPlan(p, { rtl: false });
  const requests = previewMangaBuildRequests(p, plan, { scope: "all", targets: plan });
  assert.equal(preflightMangaBuild(p, plan, { scope: "all", targets: plan }).length, plan.length);
  assert.ok(requests.every(({ job }) => job.request.references.filter(ref => ref.role !== "sketch").length <= 4 && job.request.references.length <= 5 && job.request.prompt.length <= MAX_IMAGE_PROMPT));
  const monster = requests.filter(({ item }) => item.cast.includes("promptzilla"));
  assert.ok(monster.length > 1 && monster.some(({ item }) => item.kind === "cover"));
  for (const { item, job } of monster) {
    const prompt = job.request.prompt;
    assert.match(prompt, /Preserve the authored nonhuman body/);
    assert.match(prompt, /Empty balloon-shaped forms are allowed only/);
    assert.doesNotMatch(prompt, /no speech balloons/);
    const character = prompt.match(/^- Promptzilla[^\n]*/m)?.[0];
    if (character) assert.doesNotMatch(character, /Look:|short spiky hair/);
    const ref = job.request.references.findIndex(image => image.label.includes("Design of Promptzilla"));
    if (ref >= 0) {
      const instruction = prompt.split("\n").find(line => line.startsWith(`Image ${ref + 1} shows`));
      assert.match(instruction, /nonhuman shape/);
      assert.doesNotMatch(instruction, /keep their face, hair, age|character's face, hair, age/i);
    }
    if (item.kind === "close" && item.cast[0] === "promptzilla") assert.match(prompt, /Close-up of Promptzilla's authored nonhuman form/);
  }
  assert.deepEqual(chapterBeats(p), beats, "prompt form handling leaves panel order and writing untouched");
  assert.deepEqual(p, before);
  assert.equal(aiRequestFor(p, plan, plan.at(-1)).promptOverflow, null);
});
