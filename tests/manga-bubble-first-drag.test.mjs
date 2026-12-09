import test from "node:test";
import assert from "node:assert/strict";
import { figureOneProject } from "../src/model.js";
import { artPlan, renderScenePanels } from "../src/writing/manga-render.js";
import { captureArtworkJob } from "../src/writing/art-job.js";
import { setMangaSpeechPosition } from "../src/writing/manga-speech-position.js";
import { setMangaThoughtPosition } from "../src/writing/manga-thought-position.js";
import { makePNG } from "../scripts/png.mjs";

const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
const near = (a, b) => assert.ok(Math.abs(a - b) < .001, `${a} should remain ${b}`);

for (const kind of ["speech", "thought"]) test(`first ${kind} drag stays at the released point when artwork expands into its old lane`, () => {
  for (const [iw, ih] of [[2, 3], [3, 2]]) {
    const p = figureOneProject(), scene = p.scenes[0]; p.scenes = [scene];
    Object.assign(scene, { duration: 1, draft: `A ${kind === "speech" ? "says" : "thinks"}, “Meet me at the gate.”`,
      dialogue: "", notes: "Close-up of A.", cast: ["pa"] });
    p.assets.demo = { name: "portrait.png", data: "data:image/png;base64," + makePNG(iw, ih, () => [80, 90, 100]).toString("base64") };
    for (const item of artPlan(p, { rtl: false })) (scene.mangaArt ??= {})[item.key] = "demo";
    const plan = artPlan(p, { rtl: false }), sources = plan.map(item => captureArtworkJob(p, plan, item).source);
    const read = () => attrs(renderScenePanels(p, scene.id, { rtl: false })[0].svg
      .match(new RegExp(`<g class="m-edit"[^>]*data-${kind}-index[^>]*>`))[0]);
    const before = read(), n = key => Number(before["data-drag-" + key]);
    assert.ok(before["data-drag-drop-art-height"], "renderer supplies the pixels that will exist after the first drop");
    const x = n("bound-x") + .35 * (n("bound-width") - n("width"));
    const y = n("bound-y") + .2 * (n("bound-height") - n("height"));
    const position = { x: .35, y: .2, anchor: {
      x: (x + n("width") / 2 - n("drop-art-x")) / n("drop-art-width"),
      y: (y + n("height") / 2 - n("drop-art-y")) / n("drop-art-height"),
    } };
    const target = { scene: before["data-scene"], panel: before["data-panel"], speaker: before["data-speaker"],
      [kind + "Index"]: before[`data-${kind}-index`] };
    assert.ok((kind === "speech" ? setMangaSpeechPosition : setMangaThoughtPosition)(p, target, position));
    const after = read();
    near(Number(after["data-drag-x"]), x); near(Number(after["data-drag-y"]), y);
    assert.ok(Number(after["data-drag-art-height"]) > n("art-height"), "the saved picture actually gained space");
    const next = artPlan(p, { rtl: false });
    assert.deepEqual(next.map(item => captureArtworkJob(p, next, item).source), sources);
  }
});
