// Dry runs of Sync, shared by the Sync button's preview, the scene-bar badges
// and Sync itself (prepareSync takes its graph changes and passages from here).
// Nothing in this module changes the project or calls a model: each plan works
// on a light copy that leaves out images, boards and manga panels.

import { activeNet } from "../model.js";
import { syncTimelineChanges } from "./sync-timeline.js";
import { preferredSyncDirection, sceneActionChanged } from "./sync-direction.js";
import { syncContextChanges } from "./sync-context.js";
import { initializeSync } from "../sync.js";
import {
  ensureWriting, graphChanges, unsyncedParagraphs, describeChange, nameOf,
  paragraphs, sentences, scenesByTime, paragraphKey,
} from "./writing-model.js";
import { sentenceForChange } from "./writing-rules.js";
import { writeGraphChange } from "./writing-sync.js";

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** What Sync reads and writes, copied; personas are shared and only read. */
function probe(p) {
  return {
    personas: p.personas,
    assets: p.assets, // Read only, for image-caption assignment; never sent to the writing model.
    nets: clone(p.nets),
    scenes: p.scenes.map((s) => ({
      id: s.id, title: s.title, start: s.start, duration: s.duration, track: s.track,
      background: s.background, action: s.action || "", draft: s.draft, dialogue: s.dialogue, sync: clone(s.sync),
      cast: s.cast, expressions: s.expressions, notes: s.notes, settingDescription: s.settingDescription,
      board: s.board, sketchLabels: s.sketchLabels, backgroundImage: s.backgroundImage, settingImage: s.settingImage,
    })),
    writing: clone({
      suggestions: p.writing?.suggestions || [],
      linkedText: p.writing?.linkedText || [],
      netBase: p.writing?.netBase || {},
      proposal: p.writing?.proposal ?? null,
      syncTimeline: p.writing?.syncTimeline, syncDirection: p.writing?.syncDirection,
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
  const passages = [
    ...unsyncedParagraphs(src),
    ...src.scenes.filter(s => s.sync?.dialogue !== undefined && s.dialogue !== s.sync.dialogue && s.dialogue.trim())
      .map(s => ({ sceneId: s.id, index: -1, time: s.start, text: s.dialogue, field: "dialogue" })),
  ].sort((a, b) => a.time - b.time);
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
        return { index: x.index, text: x.text, time: x.time, field: x.field, sentences: ranges };
      }),
    });
  }
  const editedOnly = src.scenes.filter((s) => (s.draft !== s.sync?.draft || s.dialogue !== s.sync?.dialogue) && !passages.some((x) => x.sceneId === s.id)).map((s) => s.id);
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
  for (const id of graph.editedOnly) {
    const scene = project.scenes.find(s => s.id === id), d = out.get(id);
    if (d && (paragraphKey(scene.draft) !== paragraphKey(scene.sync?.draft || "") ||
      (scene.sync?.dialogue !== undefined && scene.dialogue !== scene.sync.dialogue))) {
      d.unsynced++;
      d.unsyncedItems.push({ index: null, label: "Writing was removed or edited" });
    }
  }
  for (const id of syncTimelineChanges(project).sceneIds) {
    const d = out.get(id);
    if (d) { d.pending++; d.pendingItems.push({ index: null, label: "Relationship timing changed" }); }
  }
  for (const scene of project.scenes.filter(sceneActionChanged)) {
    const d = out.get(scene.id);
    d.pending++;
    d.pendingItems.push({ index: null, label: "What happens changed" });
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
  for (const id of syncContextChanges(project)) {
    const d = out.get(id);
    if (!d.pending) {
      d.pending++;
      d.pendingItems.push({ index: null, label: "Character or scene guidance changed" });
    }
  }
  const draftLength = (id) => paragraphs(project.scenes.find((s) => s.id === id)?.draft).length;
  for (const [id, d] of out) d.pendingItems.sort((a, b) => (a.index ?? draftLength(id)) - (b.index ?? draftLength(id)));
  return out;
}

/** Scene targets shared by the hover preview and directional execution. */
export function planDirectionalUpdate(project, plans = {}) {
  const writing = plans.writing || planWritingUpdate(project);
  const graph = plans.graph || planGraphUpdate(project);
  const timeline = syncTimelineChanges(project);
  const changedNets = new Set(writing.map(item => item.netId));
  const graphScenes = new Set([
    ...timeline.sceneIds,
    ...syncContextChanges(project),
    ...project.scenes.filter(sceneActionChanged).map(scene => scene.id),
    ...project.scenes.filter(scene => changedNets.has(activeNet(project, scene.start).id) ||
      project.nets.some(net => changedNets.has(net.id) && net.time > scene.start && net.time < scene.start + scene.duration))
      .map(s => s.id),
  ]);
  const writingScenes = new Set(graph.scenes.map(s => s.sceneId));
  for (const s of project.scenes) if (paragraphKey(s.draft) !== paragraphKey(s.sync?.draft || "") ||
    (s.sync?.dialogue !== undefined && s.dialogue !== s.sync.dialogue)) writingScenes.add(s.id);
  const direction = plans.direction || preferredSyncDirection(project, { graph: graphScenes.size || writing.length + timeline.count, writing: writingScenes.size });
  const sceneIds = scenesByTime(project).filter(s => graphScenes.has(s.id) || writingScenes.has(s.id)).map(s => s.id);
  return { direction, sceneIds, graphSceneIds: [...graphScenes], writingSceneIds: [...writingScenes], timeline };
}

/** Predict scope, never promise exact AI wording or individual sentence edits. */
export function previewSummary(project, plans, { ai = false, direction } = {}) {
  const scope = planDirectionalUpdate(project, { ...plans, direction });
  const names = scope.sceneIds.map(id => project.scenes.find(s => s.id === id).title);
  const n = names.length;
  const lines = n ? [
    scope.direction === "graph" ? "Graph → writing: the graph guides this update" : "Writing → graph: your writing guides this update",
    `AI revises prose and dialogue in ${n} scene${n === 1 ? "" : "s"}: ${names.join(", ")}`,
  ] : [];
  const extra = n ? ["Neighboring scenes provide context; only highlighted scenes are rewritten.",
    "Conflicts follow this direction. Review the result before applying Sync."] : [];
  if (n && !ai) extra.unshift("Connect OpenAI to sync. No offline rewrite will be substituted.");
  return { lines, extra, inSync: !n, ...scope };
}
