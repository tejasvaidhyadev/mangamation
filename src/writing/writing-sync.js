// One review for both directions. Existing proposal/suggestion primitives still
// own graph operations; all planning happens on copies until Apply sync.
import { activeNet, copy, validateProject } from "../model.js";
import { initializeSync, refreshPanels, relationStatements } from "../sync.js";
import {
  ensureWriting, initializeNetBase, paragraphs, paragraphTime, graphChanges, unsyncedParagraphs,
  scenesOfNet, pairKey, isMutual, inferWithRules, buildProposal,
  confirmProposal, settleChange, describeChange, nameOf,
  diffAgainst, markParagraphsSynced, paragraphStatus, paragraphKey, sentences,
} from "./writing-model.js";
import { inferFromText, normLabel, sentenceForChange, escapeRe } from "./writing-rules.js";
import { initializeSyncTimeline, settleSyncTimeline, syncTimelineChanges } from "./sync-timeline.js";
import { planWritingUpdate, planGraphUpdate, planDirectionalUpdate } from "./writing-plan.js";
import { sceneActionChanged } from "./sync-direction.js";
import { sceneGraphSource, settleSyncContext, syncContextChanges } from "./sync-context.js";

const signature = (r) => !r || r.operation === "remove" ? "" :
  `${normLabel(r.label)}:${isMutual(r.label) ? pairKey(r.from, r.to) : `${r.from}>${r.to}`}`;
const samePair = (a, b) => a.from && b.from && pairKey(a.from, a.to) === pairKey(b.from, b.to);
const hasName = (s, name) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(name)}(?![\\p{L}\\p{N}_])`, "iu").test(s);
const sentenceParts = (text) => text.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);

const writingChanged = (scene) => scene.draft !== scene.sync?.draft ||
  (scene.sync?.dialogue !== undefined && scene.dialogue !== scene.sync.dialogue);

// Only rewrite explicit relationship statements. Prose about the same people
// (or a dialogue line that mentions a relationship) is not a replacement target.
function statements(p, text) {
  return sentenceParts(text).flatMap(sentence => {
    if (/^[^:]{1,80}:/.test(sentence)) return [];
    const people = p.personas.filter(q => hasName(sentence, q.name));
    if (people.length !== 2) return [];
    const literal = relationStatements(sentence, people);
    const inferred = inferFromText(people, { relations: [] }, [sentence]).relations;
    return (literal.length ? literal : inferred).map(r => ({ ...r, sentence }));
  });
}

export function syncFingerprint(p) {
  // Includes authored data, timing and review decisions; excludes camera/UI state.
  return JSON.stringify(p);
}

/**
 * What Sync has to do, from the dry runs in writing-plan.js, the one source for
 * the Sync button's count, the scene badges and the Manga tab's status line
 * (pass `plans` = { writing, graph } when they are already worked out). Nothing
 * here changes the project.
 *   graph       graph changes Sync would write into the draft
 *   paragraphs  paragraphs Sync would read into the graph
 *   count       graph + paragraphs: the Sync button's n; 0 means "Up to date"
 *   writing     scenes whose draft differs from their last sync at all, including
 *               punctuation-only and deletion-only edits. Sync records those as the
 *               new baseline when it runs, but they add nothing to `count`.
 */
export function syncPending(p, plans = {}) {
  const writing = plans.writing || planWritingUpdate(p);
  const graph = plans.graph || planGraphUpdate(p);
  const edited = new Set([...graph.scenes.map((s) => s.sceneId), ...graph.editedOnly]).size;
  const timeline = syncTimelineChanges(p);
  const actions = p.scenes.filter(sceneActionChanged).length;
  const covered = new Set([...syncTimelineChanges(p).sceneIds, ...p.scenes.filter(sceneActionChanged).map(s => s.id),
    ...scenesForChanges(p, writing.map(item => item.change)).map(s => s.id)]);
  const context = syncContextChanges(p).filter(id => !covered.has(id)).length;
  const deletions = graph.editedOnly.filter(id => {
    const scene = p.scenes.find(s => s.id === id);
    return paragraphKey(scene.draft) !== paragraphKey(scene.sync?.draft || "") ||
      (scene.sync?.dialogue !== undefined && scene.dialogue !== scene.sync.dialogue);
  }).length;
  return { graph: writing.length + timeline.count + actions + context, paragraphs: graph.passages.length, writing: edited,
    count: writing.length + timeline.count + actions + context + graph.passages.length + deletions };
}

/**
 * The Manga tab's status line: the same numbers as the Sync button and the badges.
 * { pending, text, parts }: text is "Up to date with your draft" when Sync has
 * nothing to read or write, otherwise the parts joined with " · ".
 */
export function mangaStatus(p, plans) {
  const n = syncPending(p, plans);
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const parts = [];
  if (n.paragraphs) parts.push(`${plural(n.paragraphs, "paragraph isn’t", "paragraphs aren’t")} in the graph yet`);
  if (!n.paragraphs && n.writing && n.count) parts.push(`${plural(n.writing, "scene has", "scenes have")} writing changes awaiting Sync`);
  if (n.graph) parts.push(`${plural(n.graph, "graph change isn’t", "graph changes aren’t")} in the draft`);
  return { pending: parts.length > 0, parts, text: parts.length ? parts.join(" · ") : "Up to date with your draft" };
}

function reorderedParagraphs(scene) {
  const before = paragraphs(scene.sync?.draft || "");
  const after = paragraphs(scene.draft);
  const counts = (list) => {
    const result = new Map();
    for (const text of list) result.set(text, (result.get(text) || 0) + 1);
    return result;
  };
  const oldCounts = counts(before), newCounts = counts(after);
  const shared = new Map([...oldCounts].filter(([text]) => newCounts.has(text)));
  if (shared.size < 2) return false;
  const required = [...shared].reduce((sum, [text, n]) => sum + Math.min(n, newCounts.get(text)), 0);
  const oldItems = before.filter(text => shared.has(text));
  const newItems = after.filter(text => shared.has(text));
  // One-row longest-common-subsequence calculation. If all shared occurrences
  // fit in an order-preserving match, only additions/deletions occurred.
  const row = new Uint32Array(newItems.length + 1);
  for (const text of oldItems) {
    let diagonal = 0;
    for (let j = 1; j <= newItems.length; j++) {
      const above = row[j];
      row[j] = text === newItems[j - 1] ? diagonal + 1 : Math.max(above, row[j - 1]);
      diagonal = above;
    }
    if (row[newItems.length] === required) return false;
  }
  return true;
}

export async function prepareSync(project, { infer, suggest, direction, revise, signal } = {}) {
  if (direction !== undefined) {
    if (!["graph", "writing"].includes(direction)) throw new Error("Choose graph or writing as the Sync source.");
    return prepareDirectionalSync(project, { infer, revise, direction, signal });
  }
  const fingerprint = syncFingerprint(project);
  const source = copy(project);
  initializeSync(source);
  ensureWriting(source);
  const previousSuggestions = source.writing.suggestions;
  source.writing.suggestions = [];
  // The same plans drive the Sync button's preview (writing-plan.js), so what
  // the preview shows and what Sync reads and writes come from one place.
  const changes = planWritingUpdate(source).map((item) => item.change);
  const passages = planGraphUpdate(source).passages;
  initializeNetBase(source); // as graphChanges(source) did before the planners worked on copies
  const edits = [];
  const conflicts = [];
  const warnings = [];
  let usedModel = false;
  for (const para of passages) {
    const explicit = statements(source, para.text);
    for (const r of explicit) if (explicit.some(x => samePair(x, r) && signature(x) !== signature(r)))
      throw new Error(`The passage “${para.text.slice(0, 100)}” gives the same pair different relationships. Clarify it before syncing.`);
    let inferred;
    if (infer) {
      try { inferred = await infer(copy(source), [para], para.time); usedModel = true; }
      catch { warnings.push("OpenAI could not read part of the draft. Offline rules were used instead."); }
    }
    inferred ||= inferWithRules(source, [para]);
    // Rules omit relations already present on the graph. Explicit statements
    // fill that gap for agreement detection, custom labels and conflict checks.
    for (const r of explicit)
      if (!inferred.relations.some(x => samePair(x, r))) inferred.relations.push(r);
    const baseNet = activeNet(source, para.time);
    const scene = source.scenes.find(s => s.id === para.sceneId);
    const oldStatements = statements(source, scene.sync.draft);
    const relations = [];
    for (const r of inferred.relations) {
      const manual = changes.filter(c => c.netId === baseNet.id &&
        (samePair(c, r) || (c.type === "persona_removed" && [r.from, r.to].includes(c.personaId))));
      // Rephrasing unrelated prose around an unchanged relationship must not
      // undo a deliberate graph edit.
      if (manual.length && oldStatements.some(old => signature(old) === signature(r))) continue;
      const current = baseNet.relations.find(x => samePair(x, r));
      const conflict = manual.length && signature(current) !== signature(r);
      const key = `${para.sceneId}:${para.index}:${pairKey(r.from, r.to)}`;
      if (conflict) conflicts.push({ key, sceneId: para.sceneId, passage: para.text,
        from: r.from, to: r.to, writing: r.operation === "remove" ? "No relationship" : r.label,
        graph: current?.label || "No relationship", manualKeys: manual.map(c => `${c.netId}:${c.key}`),
        netId: baseNet.id });
      relations.push({ ...r, conflictKey: conflict ? key : null });
    }
    edits.push({ para, inferred: { ...inferred, relations }, netId: baseNet.id });
  }
  let texts = null;
  if (suggest && changes.length) {
    try { texts = await suggest(copy(source), changes); usedModel = true; }
    catch { warnings.push("OpenAI could not write the graph updates. Offline rules were used instead."); }
  }
  const graph = changes.map((c, i) => ({ ...c,
    text: texts?.[i] || previousSuggestions.find(s => s.netId === c.netId && s.key === c.key)?.text ||
      sentenceForChange(nameOf(source), c),
  }));
  return { source, fingerprint, graph, edits, conflicts,
    warnings: [...new Set(warnings)], usedModel, previousSuggestions };
}

// A changed net may begin midway through a scene. Include every scene that
// overlaps its active interval, rather than only the first scene using the net.
function scenesForChanges(p, changes) {
  const ids = new Set(changes.map(c => c.netId));
  return p.scenes.filter(scene => ids.has(activeNet(p, scene.start).id) ||
    p.nets.some(net => ids.has(net.id) && net.time > scene.start && net.time < scene.start + scene.duration));
}

function checkRevisions(response, sceneIds) {
  const seen = new Set();
  if (!Array.isArray(response?.scenes) || response.scenes.length !== sceneIds.length)
    throw new Error("AI did not return every scene in this Sync. Nothing was applied.");
  for (const scene of response.scenes) {
    if (!scene || !sceneIds.includes(scene.id) || seen.has(scene.id) ||
      [scene.draft, scene.dialogue].some(text => typeof text !== "string" || text.length > 20000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)))
      throw new Error("AI returned an invalid scene revision. Nothing was applied.");
    seen.add(scene.id);
  }
  return response.scenes;
}

async function prepareDirectionalSync(project, { infer, revise, direction, signal }) {
  const checkCancelled = () => { if (signal?.aborted) throw new Error("Sync cancelled. Nothing was applied."); };
  checkCancelled();
  if (typeof revise !== "function" || (direction === "writing" && typeof infer !== "function"))
    throw new Error("Connect OpenAI to sync the story with natural prose.");
  const fingerprint = syncFingerprint(project);
  const source = copy(project);
  initializeSync(source);
  initializeSyncTimeline(source);
  const w = ensureWriting(source);
  w.suggestions = [];
  w.proposal = null;
  const changes = graphChanges(source);
  const graphScenes = scenesForChanges(source, changes);
  const graphSceneIds = new Set([...graphScenes.map(s => s.id), ...syncTimelineChanges(source).sceneIds,
    ...syncContextChanges(source),
    ...source.scenes.filter(sceneActionChanged).map(s => s.id)]);
  const targetIds = new Set(planDirectionalUpdate(source, { direction }).sceneIds);
  const targetScenes = source.scenes.filter(s => targetIds.has(s.id)).sort((a, b) => a.start - b.start || a.track - b.track);
  const sceneIds = targetScenes.map(s => s.id);
  // Concurrent edits in an affected scene deserve review, but the selected
  // source already resolves them. No second source choice is required.
  const conflicts = targetScenes.filter(s => writingChanged(s) && graphSceneIds.has(s.id))
    .map(s => ({ key: s.id, sceneId: s.id, direction }));
  const next = copy(source);
  const edits = [];
  const graphEdits = [];
  // Reordering prose does not move existing graph points. Directional Sync
  // follows the source automatically; the review can explain this timing rule.
  const timingReviews = source.scenes.filter(reorderedParagraphs)
    .map(({ id, title }) => ({ sceneId: id, title }));
  if (direction === "writing") {
    const unsynced = unsyncedParagraphs(source);
    const passages = targetScenes.flatMap(scene => {
      // Inspect the complete text for a conflicting graph interval: otherwise
      // an unchanged sentence could lose to a new, contradictory graph edit.
      const draft = graphSceneIds.has(scene.id) || reorderedParagraphs(scene)
        ? paragraphs(scene.draft).map((text, index) => ({ sceneId: scene.id, index, text, time: paragraphTime(scene, index) }))
        : unsynced.filter(para => para.sceneId === scene.id);
      const dialogueChanged = scene.sync?.dialogue !== undefined && scene.dialogue !== scene.sync.dialogue;
      const dialogue = scene.dialogue.trim() && (dialogueChanged || graphSceneIds.has(scene.id))
        ? [{ sceneId: scene.id, index: -1, text: scene.dialogue, time: scene.start, field: "dialogue" }] : [];
      return [...draft, ...dialogue];
    }).sort((a, b) => a.time - b.time);
    const resolvedPairs = new Set();
    for (const para of passages) {
      // Model failures abort the whole plan. Falling back to keyword rules here
      // would silently change the meaning of the author's selected source.
      checkCancelled();
      const inferred = await infer(copy(next), [para], para.time);
      checkCancelled();
      if (!Array.isArray(inferred?.newPersonas) || !Array.isArray(inferred?.relations))
        throw new Error("AI returned an invalid graph update. Nothing was applied.");
      const baseNet = activeNet(source, para.time);
      edits.push({ para, inferred: copy(inferred), netId: baseNet.id });
      const conflicts = inferred.relations.filter(r => changes.some(c => c.netId === baseNet.id &&
        (samePair(c, r) || (c.type === "persona_removed" && [r.from, r.to].includes(c.personaId)))) &&
        !resolvedPairs.has(`${baseNet.id}:${pairKey(r.from, r.to)}`));
      for (const r of conflicts) resolvedPairs.add(`${baseNet.id}:${pairKey(r.from, r.to)}`);
      // Replace a conflicting graph edit at its own time, but let subsequent
      // relationship developments and unrelated changes keep their story time.
      const groups = conflicts.length ? [
        { time: baseNet.time, relations: conflicts },
        { time: para.time, relations: inferred.relations.filter(r => !conflicts.includes(r)) },
      ] : [{ time: para.time, relations: inferred.relations }];
      let newPersonas = inferred.newPersonas;
      for (const group of groups) {
        if (!group.relations.length && !newPersonas.length) continue;
        const mapped = remapInference(next, { newPersonas, relations: group.relations });
        const proposal = buildProposal(next, { paras: [para], time: group.time, inferred: mapped, source: "openai" });
        if (!proposal) continue;
        next.writing.proposal = proposal;
        const net = confirmProposal(next);
        graphEdits.push({ sceneId: para.sceneId, netId: net.id, time: net.time, items: copy(proposal.items) });
        // Keep the name mappings for later groups; remapInference reuses the
        // persona minted by the first group rather than creating a duplicate.
        newPersonas = inferred.newPersonas;
      }
    }
  }
  checkCancelled();
  let revisions = [];
  if (sceneIds.length) revisions = checkRevisions(await revise(copy(next), {
    direction, changes: direction === "graph" ? copy(changes) : [], sceneIds: [...sceneIds],
  }), sceneIds);
  checkCancelled();
  const textEdits = [];
  for (const revision of revisions) {
    const scene = next.scenes.find(s => s.id === revision.id);
    if (scene.draft !== revision.draft || scene.dialogue !== revision.dialogue) textEdits.push(scene.id);
    scene.draft = revision.draft;
    scene.dialogue = revision.dialogue;
  }
  next.writing.syncDirection = direction;
  const result = finishSync(next, source, graphEdits, textEdits, changes);
  return { source, fingerprint, direction, graph: changes, edits, conflicts, timingReviews,
    warnings: [], usedModel: sceneIds.length > 0, result };
}

function remapInference(p, inferred) {
  const ids = new Map();
  const newPersonas = inferred.newPersonas.filter(n => {
    const existing = p.personas.find(q => q.name.toLowerCase() === n.name.toLowerCase());
    if (existing) ids.set(n.tempId, existing.id);
    return !existing;
  });
  return { newPersonas, relations: inferred.relations.map(r => ({ ...r,
    from: ids.get(r.from) || r.from, to: ids.get(r.to) || r.to })) };
}

/**
 * Write one graph change into the draft of `p`. Returns the scenes whose draft
 * changed and, in `ops`, what happened where (paragraph indexes refer to
 * `original`): "rewrite" or "remove" an existing sentence, "keep" one that
 * already says it, "insert" a new sentence before a paragraph (null = at the
 * scene's end), or "skip" when the graph no longer holds the change. Sync
 * applies these edits; planWritingUpdate runs this same routine on a copy.
 */
export function writeGraphChange(p, original, change) {
  const net = p.nets.find(n => n.id === change.netId);
  const current = net.relations.find(r => samePair(r, change));
  if (change.from && (change.type === "relation_removed" ? !!current : signature(current) !== signature(change)))
    return { changed: [], ops: [{ kind: "skip", sceneId: change.sceneId }] };
  const host = p.scenes.find(s => s.id === change.sceneId);
  const w = ensureWriting(p);
  const remember = (sceneId, text) => {
    if (!text) return;
    w.linkedText.push({ sceneId, netId: net.id, text, from: change.from, to: change.to,
      personaId: change.personaId, label: change.label });
  };
  let inserted = false;
  const changed = [];
  const ops = [];
  const affected = new Set(scenesForChanges(p, [change]).map(scene => scene.id));
  for (const scene of p.scenes) {
    // Earlier dry-run changes may have inserted paragraphs into this work copy.
    // Their synthetic indexes must never make a later net rewrite another scene.
    if (!affected.has(scene.id)) continue;
    const originalScene = original.scenes.find(s => s.id === scene.id);
    const before = scene.draft;
    const list = paragraphs(scene.draft).map((text, index) => {
      const originalIndex = paragraphs(originalScene.draft).indexOf(text);
      const at = originalIndex < 0 ? index : originalIndex;
      const time = paragraphTime(originalScene, originalIndex < 0 ? index : originalIndex);
      if (activeNet(p, time).id !== net.id) return text;
      const matches = statements(p, text).filter(r => change.from ? samePair(r, change) :
        change.type === "persona_removed" && [r.from, r.to].includes(change.personaId));
      // Keep the exact origin of approved model prose. Later graph edits can
      // replace it even when the model used pronouns or indirect wording.
      for (const link of w.linkedText.filter(link => link.sceneId === scene.id && link.netId === net.id && text.includes(link.text) &&
        (change.from ? samePair(link, change) : change.type === "persona_removed" &&
          [link.personaId, link.from, link.to].includes(change.personaId))))
        if (!matches.some(r => r.sentence === link.text)) matches.push({ ...link, sentence: link.text });
      for (const r of matches) {
        // Keep a sentence that already states the chosen graph value.
        if (change.type !== "relation_removed" && change.from && signature(r) === signature(change)) {
          inserted = true;
          ops.push({ kind: "keep", sceneId: scene.id, index: at, sentence: r.sentence });
          continue;
        }
        const replacement = change.type === "relation_removed" || change.type === "persona_removed" ? "" : change.text;
        ops.push({ kind: replacement ? "rewrite" : "remove", sceneId: scene.id, index: at, sentence: r.sentence });
        text = text.replace(r.sentence, () => replacement);
        w.linkedText = w.linkedText.filter(link => link.sceneId !== scene.id || link.text !== r.sentence);
        remember(scene.id, replacement);
        inserted = true;
      }
      return text.trim();
    }).filter(Boolean);
    scene.draft = list.join("\n\n");
    if (before !== scene.draft) changed.push(scene.id);
  }
  if (!inserted && host && !["relation_removed", "persona_removed"].includes(change.type)) {
    const list = paragraphs(host.draft);
    const at = change.anchor ? list.indexOf(change.anchor) : -1;
    const before = at < 0 ? -1 : paragraphs(original.scenes.find(s => s.id === host.id)?.draft).indexOf(list[at]);
    list.splice(at < 0 ? list.length : at, 0, change.text);
    host.draft = list.join("\n\n");
    remember(host.id, change.text);
    changed.push(host.id);
    ops.push({ kind: "insert", sceneId: host.id, before: before < 0 ? null : before });
  }
  settleChange(p, net.id, change);
  return { changed, ops };
}

export function applySyncPlan(plan, resolutions = {}) {
  if (plan.direction) {
    if (!["graph", "writing"].includes(plan.direction) || !plan.result)
      throw new Error("This Sync review is incomplete. Please sync again.");
    // Applying a review never performs another model request or generates new
    // graph IDs. The caller can commit this complete copy as one undo operation.
    const result = copy(plan.result);
    result.project = validateProject(result.project, { restoreSuggestions: true });
    return result;
  }

  for (const conflict of plan.conflicts)
    if (!["writing", "graph"].includes(resolutions[conflict.key]))
      throw new Error("Choose which version to keep for each conflicting relationship.");
  const next = copy(plan.source);
  const w = ensureWriting(next);
  w.suggestions = [];
  w.proposal = null;
  const skipped = new Set(plan.conflicts.filter(c => resolutions[c.key] === "writing").flatMap(c => c.manualKeys));
  const graphEdits = [];
  const textEdits = new Set();
  // Work in story order, keeping each passage's original scene and time. A
  // later scene must never move an earlier scene's inferred relationships.
  for (const edit of plan.edits) {
    const inferred = remapInference(next, { ...edit.inferred,
      relations: edit.inferred.relations.filter(r => !r.conflictKey || resolutions[r.conflictKey] === "writing") });
    const chosenWriting = edit.inferred.relations.some(r => r.conflictKey && resolutions[r.conflictKey] === "writing");
    const time = chosenWriting ? next.nets.find(n => n.id === edit.netId).time : edit.para.time;
    const prop = buildProposal(next, { paras: [edit.para], time, inferred });
    if (!prop) continue;
    w.proposal = prop;
    const net = confirmProposal(next);
    graphEdits.push({ sceneId: edit.para.sceneId, netId: net.id, time: net.time,
      items: prop.items.map(i => ({ ...i })) });
  }
  for (const change of plan.graph) {
    if (skipped.has(`${change.netId}:${change.key}`)) {
      // The resolved graph now comes from writing, not the old graph edit.
      settleChange(next, change.netId, change);
      continue;
    }
    for (const id of writeGraphChange(next, plan.source, change).changed) textEdits.add(id);
  }
  // A reviewed draft deletion is not a request to delete graph relationships.
  // Refresh exact baselines, so a second Sync cannot echo generated text back.
  for (const scene of next.scenes) {
    scene.sync.draft = scene.draft;
    const net = activeNet(next, scene.start);
    scene.sync.relations = copy(net.relations);
    scene.sync.personaIds = [...net.personaIds];
    scene.sync.netId = net.id;
    scene.sync.names = next.personas.map(({ id, name }) => ({ id, name }));
    refreshPanels(next, scene);
  }
  for (const net of next.nets) if (!scenesOfNet(next, net).length)
    w.netBase[net.id] = { relations: copy(net.relations), personaIds: [...net.personaIds] };
  w.linkedText = w.linkedText.filter(link => next.nets.some(n => n.id === link.netId) &&
    next.scenes.some(s => s.id === link.sceneId && s.draft.includes(link.text))).slice(-500);
  settleDerivedContext(next, plan.source);
  validateProject(next, { restoreSuggestions: true });
  const affectedScenes = next.scenes.filter(s => !graphEdits.some(e => e.sceneId === s.id) &&
    JSON.stringify(activeNet(plan.source, s.start).relations) !== JSON.stringify(activeNet(next, s.start).relations)).map(s => s.title);
  return { project: next, graphEdits, textEdits: [...textEdits], affectedScenes,
    changes: plan.graph.map(c => describeChange(plan.source, c)) };
}

/**
 * Apply one side of a Sync plan, with no review (the arrows between the panes):
 *   "graph"  graph → text: writes the graph changes into the draft
 *   "text"   text → graph: reads the draft's new paragraphs into the graph
 * The other side's pending work stays pending: only the sentences written
 * (or the paragraphs read) and the graph changes they carry are recorded in
 * the baselines, so the Sync button, the badges and the Manga status line
 * still show what is left. A plan with conflicts cannot go one way: the
 * author chooses in the Sync review.
 */
export function applyOneWay(plan, direction) {
  if (plan.direction) {
    if (plan.direction !== (direction === "text" ? "writing" : direction))
      throw new Error("The Sync source changed. Prepare the selected direction again.");
    return applySyncPlan(plan);
  }
  if (plan.conflicts.length)
    throw new Error("Both sides changed the same relationship. Choose which version to keep in Sync.");
  const next = copy(plan.source);
  const w = ensureWriting(next);
  const graphEdits = [];
  const textEdits = new Set();
  if (direction === "text") {
    // graph changes not yet in the draft keep their pending suggestions
    w.suggestions = copy(plan.previousSuggestions || []);
    for (const edit of plan.edits) {
      const inferred = remapInference(next, edit.inferred);
      const prop = buildProposal(next, { paras: [edit.para], time: edit.para.time, inferred });
      if (!prop) { markParagraphsSynced(next, edit.para.sceneId, [edit.para.text]); continue; }
      const before = copy(next.nets.find(n => n.id === prop.targetNetId) || activeNet(next, prop.time));
      w.proposal = prop;
      const net = confirmProposal(next);
      // record only what the draft changed; the author's own graph edits stay pending
      for (const change of diffAgainst(net, before)) settleChange(next, net.id, change);
      graphEdits.push({ sceneId: edit.para.sceneId, netId: net.id, time: net.time,
        items: prop.items.map(i => ({ ...i })) });
    }
    // deletion-only edits have nothing to read: the draft is the new baseline
    for (const scene of next.scenes) markParagraphsSynced(next, scene.id, []);
  } else {
    w.suggestions = [];
    for (const change of plan.graph)
      for (const id of writeGraphChange(next, plan.source, change).changed) textEdits.add(id);
    // What Sync wrote is in sync. A paragraph that still holds a sentence the
    // author typed and nobody read yet stays unsynced, for the other arrow.
    for (const id of textEdits) {
      const src = plan.source.scenes.find(s => s.id === id);
      const scene = next.scenes.find(s => s.id === id);
      const status = paragraphStatus(src);
      const typed = new Set(paragraphs(src.draft).filter((_, i) => status[i] === "unsynced")
        .flatMap(t => sentences(t).map(paragraphKey)));
      const old = new Set(paragraphs(src.draft));
      const written = paragraphs(scene.draft).filter(t => !old.has(t) &&
        !sentences(t).some(s => typed.has(paragraphKey(s))));
      markParagraphsSynced(next, id, written);
    }
  }
  for (const scene of next.scenes) refreshPanels(next, scene);
  // In the legacy one-way path, graph context created from the draft is already
  // verbalized. Preserve any independently pending authored scene guidance.
  settleDerivedContext(next, plan.source);
  w.linkedText = w.linkedText.filter(link => next.nets.some(n => n.id === link.netId) &&
    next.scenes.some(s => s.id === link.sceneId && s.draft.includes(link.text))).slice(-500);
  validateProject(next, { restoreSuggestions: true });
  return { project: next, graphEdits, textEdits: [...textEdits] };
}

function settleDerivedContext(next, source) {
  const pendingContext = new Set(syncContextChanges(source));
  for (const scene of next.scenes) if (!pendingContext.has(scene.id))
    scene.sync.graphSource = sceneGraphSource(next, scene);
}

function finishSync(next, source, graphEdits, textEdits, changes) {
  const w = ensureWriting(next);
  w.suggestions = [];
  w.proposal = null;
  // A reviewed draft deletion is not a request to delete graph relationships.
  // Refresh exact baselines, so a second Sync cannot echo generated text back.
  for (const scene of next.scenes) {
    scene.sync.draft = scene.draft;
    scene.sync.dialogue = scene.dialogue;
    scene.sync.action = scene.action || "";
    const net = activeNet(next, scene.start);
    scene.sync.relations = copy(net.relations);
    scene.sync.personaIds = [...net.personaIds];
    scene.sync.netId = net.id;
    scene.sync.names = next.personas.map(({ id, name }) => ({ id, name }));
    refreshPanels(next, scene);
  }
  for (const net of next.nets) if (!scenesOfNet(next, net).length)
    w.netBase[net.id] = { relations: copy(net.relations), personaIds: [...net.personaIds] };
  w.linkedText = w.linkedText.filter(link => next.nets.some(n => n.id === link.netId) &&
    next.scenes.some(s => s.id === link.sceneId && s.draft.includes(link.text))).slice(-500);
  settleSyncTimeline(next);
  settleSyncContext(next);
  const project = validateProject(next, { restoreSuggestions: true });
  const affectedScenes = next.scenes.filter(s => !graphEdits.some(e => e.sceneId === s.id) &&
    JSON.stringify(activeNet(source, s.start).relations) !== JSON.stringify(activeNet(next, s.start).relations)).map(s => s.title);
  return { project, graphEdits, textEdits, affectedScenes,
    changes: changes.map(c => describeChange(source, c)) };
}
