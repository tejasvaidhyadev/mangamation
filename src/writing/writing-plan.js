// Dry runs of Sync, shared by the Sync button's preview, the scene-bar badges
// and Sync itself (prepareSync takes its graph changes and passages from here).
// Nothing in this module changes the project or calls a model: each plan works
// on a light copy that leaves out images, boards and manga panels.

import { initializeSync } from "../sync.js";
import {
  ensureWriting, graphChanges, unsyncedParagraphs, describeChange, nameOf,
  paragraphs, sentences, scenesByTime,
} from "./writing-model.js";
import { sentenceForChange } from "./writing-rules.js";
import { writeGraphChange } from "./writing-sync.js";

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** What Sync reads and writes, copied; personas are shared and only read. */
function probe(p) {
  return {
    personas: p.personas,
    nets: clone(p.nets),
    scenes: p.scenes.map((s) => ({
      id: s.id, title: s.title, start: s.start, duration: s.duration, track: s.track,
      background: s.background, draft: s.draft, sync: clone(s.sync),
    })),
    writing: clone({
      suggestions: p.writing?.suggestions || [],
      linkedText: p.writing?.linkedText || [],
      netBase: p.writing?.netBase || {},
      proposal: p.writing?.proposal ?? null,
    }),
  };
}
const prepared = (p) => {
  const q = probe(p);
  initializeSync(q);
  ensureWriting(q);
  return q;
};

const SYMBOL = { rewrite: "↻", insert: "+", remove: "−", keep: "✓", none: "·" };

/**
 * Graph → text. One item per graph change Sync will write, in Sync's order:
 * { change, netId, sceneId (the earliest scene under the net), kind, label, targets }.
 * kind is "rewrite" | "insert" | "remove" | "keep" | "none"; targets are the
 * operations writeGraphChange performs, with paragraph indexes in the current draft.
 */
export function planWritingUpdate(project) {
  const src = prepared(project);
  src.writing.suggestions = []; // Sync re-plans changes that legacy suggestions held
  const changes = graphChanges(src);
  const work = { ...src, nets: clone(src.nets), scenes: clone(src.scenes), writing: clone(src.writing) };
  const name = nameOf(src);
  return changes.map((change) => {
    const { ops } = writeGraphChange(work, src, { ...change, text: sentenceForChange(name, change) });
    const has = (k) => ops.some((o) => o.kind === k);
    const kind = ["insert", "rewrite", "remove", "keep"].find(has) || "none";
    return {
      change, netId: change.netId, sceneId: change.sceneId, kind,
      label: `${SYMBOL[kind]} ${describeChange(src, change)}`,
      targets: ops.filter((o) => o.kind !== "skip"),
    };
  });
}

/**
 * Text → graph. The paragraphs Sync will read, in story order (`passages`, the
 * exact list prepareSync uses), grouped by scene with their sentence ranges, and
 * scenes whose only edits are deletions (`editedOnly`: nothing new to read).
 */
export function planGraphUpdate(project) {
  const src = prepared(project);
  const passages = unsyncedParagraphs(src).sort((a, b) => a.time - b.time);
  const scenes = [];
  for (const s of scenesByTime(src)) {
    const own = passages.filter((x) => x.sceneId === s.id);
    if (!own.length) continue;
    scenes.push({
      sceneId: s.id, title: s.title,
      paragraphs: own.map((x) => {
        let from = 0;
        const ranges = sentences(x.text).map((t) => {
          const start = x.text.indexOf(t, from);
          from = start + t.length;
          return [start, from];
        });
        return { index: x.index, text: x.text, time: x.time, sentences: ranges };
      }),
    });
  }
  const editedOnly = src.scenes.filter((s) => s.draft !== s.sync?.draft && !passages.some((x) => x.sceneId === s.id)).map((s) => s.id);
  return { passages, scenes, editedOnly, sentences: scenes.reduce((n, s) => n + s.paragraphs.reduce((m, x) => m + x.sentences.length, 0), 0) };
}

/**
 * Where writing and graph disagree, per scene, for the badges:
 * unsynced = paragraphs not yet in the graph (✎); pending = graph changes not
 * yet written into this scene (◆). `items` lists where each one is, in draft order.
 */
export function divergence(project, plans = {}) {
  const writing = plans.writing || planWritingUpdate(project);
  const graph = plans.graph || planGraphUpdate(project);
  const out = new Map(project.scenes.map((s) => [s.id, { unsynced: 0, pending: 0, unsyncedItems: [], pendingItems: [] }]));
  for (const s of graph.scenes) {
    const d = out.get(s.sceneId);
    if (!d) continue;
    d.unsynced = s.paragraphs.length;
    d.unsyncedItems = s.paragraphs.map((x) => ({ index: x.index }));
  }
  for (const item of writing) {
    const writes = item.targets.filter((t) => t.kind !== "keep");
    // A change that writes nothing (already stated, or only settles a baseline) still belongs to its scene.
    const places = writes.length ? writes : [{ sceneId: item.sceneId, index: null, before: null }];
    for (const sceneId of new Set(places.map((t) => t.sceneId))) {
      const d = out.get(sceneId);
      if (!d) continue;
      d.pending++;
      const t = places.find((x) => x.sceneId === sceneId);
      d.pendingItems.push({ index: t.index ?? t.before ?? null, label: item.label });
    }
  }
  const draftLength = (id) => paragraphs(project.scenes.find((s) => s.id === id)?.draft).length;
  for (const [id, d] of out) d.pendingItems.sort((a, b) => (a.index ?? draftLength(id)) - (b.index ?? draftLength(id)));
  return out;
}

/** The Sync button's summary lines. `ai` is whether OpenAI will read the text. */
export function previewSummary(project, plans, { ai = false } = {}) {
  const { writing, graph } = plans;
  const title = (id) => project.scenes.find((s) => s.id === id)?.title || "?";
  const lines = [];
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  if (writing.length) {
    const n = (k) => writing.filter((x) => x.kind === k).length;
    const parts = [
      n("rewrite") && plural(n("rewrite"), "rewrite"),
      n("insert") && plural(n("insert"), "new sentence"),
      n("remove") && plural(n("remove"), "removed sentence"),
      n("keep") + n("none") && `${n("keep") + n("none")} already written`,
    ].filter(Boolean);
    const where = [...new Set(writing.flatMap((x) => x.targets.filter((t) => t.kind !== "keep").map((t) => t.sceneId)))].map(title);
    lines.push(`Graph → text: ${parts.join(", ")}${where.length ? ` (${where.join(", ")})` : ""}`);
  }
  if (graph.passages.length)
    lines.push(`Text → graph: ${plural(graph.passages.length, "paragraph")} in ${plural(graph.scenes.length, "scene")}`);
  else if (graph.editedOnly.length)
    lines.push(`Text → graph: nothing new to read; Sync records the edits in ${graph.editedOnly.map(title).join(", ")}`);
  const extra = [];
  if (graph.passages.length && !ai) extra.push("Offline rules: detects names and a few relationship verbs");
  if (writing.length && graph.passages.length) extra.push("Both sides changed: text is read first, and the review shows the combined result");
  return { lines, extra, inSync: !lines.length };
}
