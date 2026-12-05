// Projects saved before the stager changes, and a digest of everything the
// renderer makes from them (beats, pages, strip, AI-art prompts). The digests in
// fixtures/render-before.json were recorded from main before those changes.
import { createHash } from "node:crypto";
import { figureOneProject, exampleProject, setRelation } from "../src/model.js";
import { initializeSync } from "../src/sync.js";
import { graphChanges, addSuggestions, acceptSuggestion, unsyncedParagraphs, inferWithRules, buildProposal, ensureWriting, confirmProposal } from "../src/writing/writing-model.js";
import { chapterBeats, renderPages, artPlan } from "../src/writing/manga-render.js";

/** Run `fn` with predictable IDs, so the digests do not depend on random UUIDs. */
function seeded(fn) {
  const real = globalThis.crypto.randomUUID;
  let n = 0;
  globalThis.crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  try { return fn(); } finally { globalThis.crypto.randomUUID = real; }
}
function figureOneAfterFlow() {
  return seeded(afterFlow);
}
function afterFlow() {
  const p = figureOneProject();
  initializeSync(p);
  ensureWriting(p);
  setRelation(p, p.nets[1], "pa", "pb", "Allies");
  acceptSuggestion(p, addSuggestions(p, graphChanges(p))[0].id);
  const dep = p.scenes.find((s) => s.id === "departure");
  dep.draft += "\n\nOn the road, B is ambushed by D, a rival who has been following them since the village.";
  dep.notes += " D in shadow.";
  const paras = unsyncedParagraphs(p);
  p.writing.proposal = buildProposal(p, { paras, time: paras[0].time, inferred: inferWithRules(p, paras) });
  confirmProposal(p);
  return p;
}
/** Old-style content the new features must not reinterpret. */
function variety() {
  const p = figureOneProject();
  const v = p.scenes.find((s) => s.id === "village-encounter");
  v.notes = "Low angle, close-up of B, then a two-shot in shadow; a wide view";
  v.dialogue = "Rinn: Hello there.\nB: Fine, thanks!\nJust a line.";
  v.draft += "\n\nA feels sympathy as they search the square.";
  const d = p.scenes.find((s) => s.id === "departure");
  d.placements = [{ id: "pa", x: 60, y: 50, scale: 1 }, { id: "pb", x: 30, y: 58, scale: 1 }];
  d.draft += "\n\n“We should go,” A says. “Yes,” B answers. “Now!” A says.";
  return p;
}
export const OLD_PROJECTS = { example: exampleProject, figureOne: figureOneProject, figureOneAfterFlow, variety };

const originalKey = key => key.replace(/x[a-z0-9]{7}$/, "");
const visual = svg => svg.replace(/ data-scene="[^"]*"(?= transform=)/g, "").replace(/data-beat="([a-z0-9]+)x[a-z0-9]{7}"/g, 'data-beat="$1"');
const sha = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex").slice(0, 16);
export function renderDigest(p) {
  return {
    beats: sha(chapterBeats(p).map(({ key, ...beat }) => beat)),
    pages: sha(visual(renderPages(p, { rtl: true }).join(""))),
    strip: sha(visual(renderPages(p, { layout: "strip" }).join(""))),
    prompts: sha(artPlan(p).map((x) => [originalKey(x.key), x.size, x.prompt, x.label])),
  };
}
