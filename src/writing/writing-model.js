// Writing view model: the chapter draft, graph → text suggestions and
// text → graph proposals, expressed on the existing version-2 project.
//
// Saved sync baselines identify text and graph changes, including in older projects.
//   - a paragraph is unsynced (yellow) when it is not in its scene's baseline draft
//   - a graph change is pending when a net differs from the baseline of the first
//     scene that reads from it
// Pending suggestions and the current proposal live in project.writing.

import { activeNet, copy, uid, netAt, setRelation, reconcileScenes, makeScene, clamp, NOTE_KINDS, okUrl, orderedScenes } from "../model.js";
import { addArtwork } from "../media.js";
import { initializeSync } from "../sync.js";
import { sentenceForChange, inferFromText, normLabel, mentionsName, escapeRe } from "./writing-rules.js";

export const round1 = (t) => Math.round(t * 10) / 10;
export const paragraphs = (text) => (text || "").split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
export const joinParagraphs = (list) => list.map((t) => t.trim()).filter(Boolean).join("\n\n");
const namedSpeechTag = /^[\p{Lu}][\p{L}\p{M}\p{N}’'-]*\s+(?:says|said|asks|asked|whispers|whispered|shouts|shouted|calls|called|replies|replied|answers|answered|murmurs|murmured|mutters|muttered|adds|added|cries|cried|thinks|thought|wonders|wondered|(?:(?:does|did|do|would|could|will)\s+not|doesn['’]t|didn['’]t|don['’]t|wouldn['’]t|couldn['’]t|won['’]t)\s+(?:say|ask|reply|whisper|shout)|never\s+(?:says?|said|asks?|asked|replies|replied))\b/u;
/** Sentences of a paragraph; quoted speech and its tag ("“Thanks,” he says.") stay one sentence. */
export function sentences(text) {
  const src = String(text || "");
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    cur += c;
    if (c === "“") inQ = true;
    else if (c === "”") inQ = false;
    else if (c === '"') inQ = !inQ;
    const end = (!inQ && /[.!?…]/.test(c) && !/[”"]/.test(src[i + 1] || "")) || ((c === "”" || c === '"') && !inQ && /[.!?…,]/.test(src[i - 1] || ""));
    if (!end || !(i + 1 >= src.length || /\s/.test(src[i + 1]))) continue;
    const rest = src.slice(i + 1).trimStart();
    if (rest && /^[a-z]/.test(rest)) continue; // “Thank you,” he says.
    if ((c === "”" || c === '"') && namedSpeechTag.test(rest)) continue; // “Thank you,” Edda says.
    if (/(^|\s)\p{Lu}\.$/u.test(cur.trimEnd()) && rest) continue; // an initial, not an ending
    out.push(cur.trim());
    cur = "";
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/** Replace (or remove) one sentence of a paragraph. */
export function setSentence(p, sceneId, index, sentence, text) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return false;
  const list = paragraphs(s.draft);
  if (index < 0 || index >= list.length) return false;
  const parts = sentences(list[index]);
  if (sentence < 0 || sentence >= parts.length) return false;
  const t = String(text).replace(/\s*\n\s*/g, " ").trim();
  if (t) parts[sentence] = t;
  else parts.splice(sentence, 1);
  if (parts.length) list[index] = parts.join(" ");
  else list.splice(index, 1);
  const next = joinParagraphs(list);
  if (next.length > 20000) return false;
  s.draft = next;
  return true;
}
export const sceneEnd = (s) => s.start + s.duration;
export const PERSONA_COLORS = ["#d4624a", "#3a7fc0", "#7b6cd9", "#2f8f68", "#c98a1c", "#c2507e", "#577590", "#8d6e63"];
const MUTUAL = new Set(["allies", "friends", "rivals", "enemies", "strangers", "family", "lovers", "distrust", "partners", "companions", "siblings"]);
export const isMutual = (label) => MUTUAL.has(normLabel(label));
export const pairKey = (a, b) => [a, b].sort().join(":");

export function ensureWriting(p) {
  if (!p.writing || typeof p.writing !== "object") p.writing = {};
  if (!Array.isArray(p.writing.suggestions)) p.writing.suggestions = [];
  if (!Array.isArray(p.writing.linkedText)) p.writing.linkedText = [];
  if (p.writing.proposal === undefined) p.writing.proposal = null;
  if (!p.writing.netBase || typeof p.writing.netBase !== "object") p.writing.netBase = {};
  return p.writing;
}
const snapshotNet = (net) => ({ relations: copy(net.relations), personaIds: [...net.personaIds] });
export const netsByTime = (p) => [...p.nets].sort((a, b) => a.time - b.time);
export const netName = (p, net) => (net ? "G" + (netsByTime(p).findIndex((n) => n.id === net.id) + 1) : "");
export const scenesByTime = orderedScenes;
export const scenesOfNet = (p, net) => scenesByTime(p).filter((s) => activeNet(p, s.start).id === net.id);
export const personaOf = (p, id) => p.personas.find((x) => x.id === id);
export const nameOf = (p) => (id) => personaOf(p, id)?.name || "?";
export const nodeLabel = (persona) => (!persona ? "?" : persona.name.length <= 2 ? `Persona ${persona.name}` : persona.name);
export function netEnd(p, net) {
  const later = netsByTime(p).find((n) => n.time > net.time);
  return later ? later.time : null;
}
export function sceneAt(p, t) {
  const list = scenesByTime(p);
  return list.find((s) => s.start <= t + 1e-6 && t < sceneEnd(s) - 1e-6) || null;
}

// ------------------------------------------------------------------ draft
/**
 * What a paragraph says, for deciding whether it is already in the graph: edits
 * that only touch whitespace or punctuation (fixing a comma) do not count.
 */
export const paragraphKey = (text) => String(text).replace(/[\s\p{P}]+/gu, "");
/**
 * Status for every paragraph of a scene: "synced" | "unsynced". A paragraph is
 * synced when it says what a synced paragraph said (punctuation aside), or when it
 * only lost sentences: its sentences appear, in order, in one synced paragraph.
 * Deleting never adds anything for Sync to read (and never removes a relationship).
 */
export function paragraphStatus(scene) {
  const old = paragraphs(scene.sync?.draft || "");
  const base = new Set(old.map(paragraphKey));
  const oldSentences = old.map((t) => sentences(t).map(paragraphKey).filter(Boolean));
  const shortened = (t) => {
    const mine = sentences(t).map(paragraphKey).filter(Boolean);
    return mine.length > 0 && oldSentences.some((list) => {
      let i = 0;
      for (const k of list) if (k === mine[i]) i++;
      return i === mine.length;
    });
  };
  return paragraphs(scene.draft).map((t) => (base.has(paragraphKey(t)) || shortened(t) ? "synced" : "unsynced"));
}
export function paragraphTime(scene, index) {
  const n = paragraphs(scene.draft).length;
  return round1(scene.start + (scene.duration * (index + 1)) / (n + 1));
}
export function unsyncedParagraphs(p) {
  const out = [];
  for (const s of scenesByTime(p)) {
    const st = paragraphStatus(s);
    paragraphs(s.draft).forEach((text, i) => {
      if (st[i] === "unsynced") out.push({ sceneId: s.id, index: i, text, time: paragraphTime(s, i) });
    });
  }
  return out;
}
/** Mark these paragraphs as already reflected in the graph (keeps the rest of the baseline). */
export function markParagraphsSynced(p, sceneId, texts) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return;
  initializeSync(p);
  const all = paragraphStatus(s).every((st, i) => st === "synced" || texts.includes(paragraphs(s.draft)[i]));
  s.sync.draft = all ? s.draft : joinParagraphs([...paragraphs(s.sync.draft), ...texts]);
}

// ------------------------------------------------------------------ graph → text
export function diffAgainst(net, base) {
  const changes = [];
  const baseIds = new Set(base?.personaIds || (base?.relations || []).flatMap(r => [r.from, r.to]));
  for (const id of net.personaIds) if (!baseIds.has(id)) changes.push({ type: "persona_added", personaId: id });
  for (const id of baseIds) if (!net.personaIds.includes(id)) changes.push({ type: "persona_removed", personaId: id });
  const before = new Map((base?.relations || []).map((r) => [pairKey(r.from, r.to), r]));
  const now = new Map(net.relations.map((r) => [pairKey(r.from, r.to), r]));
  for (const [k, r] of now) {
    const b = before.get(k);
    if (!b) changes.push({ type: "relation_added", from: r.from, to: r.to, label: r.label });
    else if (normLabel(b.label) !== normLabel(r.label) || (!isMutual(r.label) && b.from !== r.from))
      changes.push({ type: "relation_changed", from: r.from, to: r.to, label: r.label, previous: b.label });
  }
  for (const [k, b] of before)
    if (!now.has(k) && net.personaIds.includes(b.from) && net.personaIds.includes(b.to))
      changes.push({ type: "relation_removed", from: b.from, to: b.to, label: b.label });
  return changes;
}
export const changeKey = (c) =>
  `${c.type}:${c.personaId || pairKey(c.from, c.to)}:${normLabel(c.label || "")}`;

/**
 * Where a net's changes are written, and the baseline they are compared with.
 * A net that a scene starts under uses that scene's Sync baseline and writes at the
 * scene's start. A net placed inside a running scene (no scene starts under it) keeps
 * its own baseline in project.writing.netBase and writes at that point of the scene.
 */
export function hostFor(p, net) {
  const own = scenesOfNet(p, net)[0];
  if (own) return { scene: own, base: own.sync, anchor: paragraphs(own.draft)[0] || null, own: true };
  const host = scenesByTime(p).find((s) => s.start < net.time - 1e-6 && net.time < sceneEnd(s) - 1e-6);
  if (!host) return null;
  const list = paragraphs(host.draft);
  const after = list.findIndex((_, i) => paragraphTime(host, i) > net.time + 0.1);
  return { scene: host, base: ensureWriting(p).netBase[net.id], anchor: after < 0 ? null : list[after], own: false };
}
/** Nets without a scene of their own start out in sync with the draft. */
export function initializeNetBase(p) {
  const w = ensureWriting(p);
  for (const net of p.nets) if (!w.netBase[net.id] && !scenesOfNet(p, net).length) w.netBase[net.id] = snapshotNet(net);
  for (const id of Object.keys(w.netBase)) if (!p.nets.some((n) => n.id === id)) delete w.netBase[id];
}

/** Graph edits that the draft does not reflect yet, each with the scene and point to write at. */
export function graphChanges(p) {
  ensureWriting(p);
  initializeSync(p);
  initializeNetBase(p);
  const out = [];
  for (const net of netsByTime(p)) {
    const host = hostFor(p, net);
    if (!host) continue;
    for (const c of diffAgainst(net, host.base)) {
      const key = changeKey(c);
      if (p.writing.suggestions.some((s) => s.netId === net.id && s.key === key)) continue;
      out.push({ ...c, key, netId: net.id, sceneId: host.scene.id, anchor: host.anchor });
    }
  }
  return out;
}
export function describeChange(p, c) {
  const n = nameOf(p);
  if (c.type === "persona_added") return `${n(c.personaId)} joins`;
  if (c.type === "persona_removed") return `${n(c.personaId)} leaves`;
  const join = isMutual(c.label) ? "–" : "→";
  if (c.type === "relation_removed") return `${n(c.from)}${join}${n(c.to)} no longer ${c.label}`;
  if (c.type === "relation_changed") return `${n(c.from)}${join}${n(c.to)} ${c.previous} → ${c.label}`;
  return `${n(c.from)}${join}${n(c.to)} ${c.label}`;
}

/** Text that precedes the insertion point (used for "They" and for model context). */
export function contextFor(p, sceneId, before = 5, after = 2) {
  const flat = [];
  for (const s of scenesByTime(p)) for (const t of paragraphs(s.draft)) flat.push({ sceneId: s.id, t });
  const i = flat.findIndex((x) => x.sceneId === sceneId);
  const at = i < 0 ? flat.length : i;
  return { before: flat.slice(Math.max(0, at - before), at).map((x) => x.t), after: flat.slice(at, at + after).map((x) => x.t) };
}

/** Turn graph changes into pending suggestions. `texts` may come from the model; otherwise rules write them. */
export function addSuggestions(p, changes, texts = null, source = "rules") {
  ensureWriting(p);
  const made = [];
  let prev = null;
  changes.forEach((c, i) => {
    const scene = p.scenes.find((s) => s.id === c.sceneId);
    if (!scene) return;
    const ctx = contextFor(p, scene.id);
    const prevText = prev?.sceneId === c.sceneId ? prev.text : ctx.before.at(-1) || "";
    const text = texts?.[i] || sentenceForChange(nameOf(p), c, { prevText });
    const s = {
      id: uid("wsug"), key: c.key, netId: c.netId, sceneId: c.sceneId,
      anchor: c.anchor === undefined ? paragraphs(scene.draft)[0] || null : c.anchor,
      change: { type: c.type, from: c.from, to: c.to, label: c.label, previous: c.previous, personaId: c.personaId },
      from: describeChange(p, c), text, variant: 0, history: [text], source: texts?.[i] ? source : "rules",
    };
    p.writing.suggestions.push(s);
    made.push(s);
    prev = s;
  });
  return made;
}
export function regenerateText(p, suggestion, variant) {
  const ctx = contextFor(p, suggestion.sceneId);
  return sentenceForChange(nameOf(p), suggestion.change, { prevText: ctx.before.at(-1) || "", variant });
}

/** After the author decides on a change, record it in the baselines of every scene reading that net. */
function applyChange(b, net, change) {
  // Version-2 imports can predate the explicit cast list in sync snapshots.
  b.personaIds ??= [...new Set((b.relations || []).flatMap(r => [r.from, r.to]))];
  if (change.type === "persona_added" && !b.personaIds.includes(change.personaId)) b.personaIds.push(change.personaId);
  if (change.type === "persona_removed") b.personaIds = b.personaIds.filter((id) => id !== change.personaId);
  if (change.type.startsWith("relation_")) {
    const k = pairKey(change.from, change.to);
    b.relations = b.relations.filter((r) => pairKey(r.from, r.to) !== k);
    if (change.type !== "relation_removed") {
      const r = net.relations.find((x) => pairKey(x.from, x.to) === k);
      if (r) b.relations.push(copy(r));
    }
  }
}
export function settleChange(p, netId, change) {
  const net = p.nets.find((n) => n.id === netId);
  if (!net) return;
  const w = ensureWriting(p);
  if (!scenesOfNet(p, net).length) {
    const b = (w.netBase[net.id] ??= snapshotNet(net));
    applyChange(b, net, change);
    if (!diffAgainst(net, b).length) w.netBase[net.id] = snapshotNet(net);
    return;
  }
  for (const scene of scenesOfNet(p, net)) {
    const b = scene.sync;
    if (!b) continue;
    applyChange(b, net, change);
    // Once nothing differs, store the exact net as the new baseline.
    if (!diffAgainst(net, b).length) {
      b.relations = copy(net.relations);
      b.personaIds = [...net.personaIds];
      b.netId = net.id;
    }
  }
}
export function acceptSuggestion(p, id, editedText = null) {
  ensureWriting(p);
  const s = p.writing.suggestions.find((x) => x.id === id);
  if (!s) return;
  const text = (editedText ?? s.text).trim();
  const scene = p.scenes.find((x) => x.id === s.sceneId);
  if (scene && text) {
    initializeSync(p);
    const list = paragraphs(scene.draft);
    const at = s.anchor ? list.indexOf(s.anchor) : -1;
    list.splice(at < 0 ? list.length : at, 0, text);
    const wasSynced = scene.sync.draft === scene.draft;
    scene.draft = joinParagraphs(list);
    scene.sync.draft = wasSynced ? scene.draft : joinParagraphs([...paragraphs(scene.sync.draft), text]);
  }
  settleChange(p, s.netId, s.change);
  p.writing.suggestions = p.writing.suggestions.filter((x) => x.id !== id);
}
export function rejectSuggestion(p, id) {
  ensureWriting(p);
  const s = p.writing.suggestions.find((x) => x.id === id);
  if (!s) return;
  settleChange(p, s.netId, s.change);
  p.writing.suggestions = p.writing.suggestions.filter((x) => x.id !== id);
}
/** Drop suggestions whose scene or net disappeared (after undo, delete or retiming). */
export function pruneWriting(p) {
  const w = ensureWriting(p);
  w.linkedText = w.linkedText.filter(link => p.nets.some(n => n.id === link.netId) &&
    p.scenes.some(s => s.id === link.sceneId && s.draft.includes(link.text)));
  w.suggestions = w.suggestions.filter((s) => p.scenes.some((x) => x.id === s.sceneId) && p.nets.some((n) => n.id === s.netId));
  if (w.proposal && !p.nets.some((n) => n.id === w.proposal.baseNetId)) w.proposal = null;
  for (const id of Object.keys(w.netBase)) if (!p.nets.some((n) => n.id === id)) delete w.netBase[id];
}

// ------------------------------------------------------------------ text → graph
export function placeNewNodes(net, newNodes, relations) {
  const taken = net.personaIds.map((id) => net.nodes[id]).filter(Boolean).map(([x, y]) => ({ x, y }));
  const center = taken.length ? { x: taken.reduce((a, q) => a + q.x, 0) / taken.length, y: taken.reduce((a, q) => a + q.y, 0) / taken.length } : { x: 50, y: 50 };
  const offsets = [[4, 34], [26, 10], [-4, 34], [28, -18], [-28, 8], [22, 34], [-24, 34], [0, -30], [44, 12], [-44, 12]];
  const placed = {};
  for (const n of newNodes) {
    const r = relations.find((x) => x.from === n.tempId || x.to === n.tempId);
    const partner = r ? (r.from === n.tempId ? r.to : r.from) : null;
    const pos = partner && (net.nodes[partner] || placed[partner]);
    const anchor = pos ? { x: pos[0], y: pos[1] } : center;
    let spot = null;
    for (const [dx, dy] of offsets) {
      const c = { x: anchor.x + dx, y: anchor.y + dy };
      if (taken.every((q) => Math.hypot((q.x - c.x) * 8, (q.y - c.y) * 5 * 1.6) > 170)) { spot = c; break; }
    }
    spot ||= { x: anchor.x + 8 * (1 + Object.keys(placed).length), y: anchor.y + 40 };
    placed[n.tempId] = [round1(spot.x), round1(spot.y)];
    taken.push(spot);
  }
  return placed;
}

/** Build a proposal (ghost nodes/edges + a net at time t) from inferred edits. */
export function buildProposal(p, { paras, time, inferred, source = "rules" }) {
  const t = round1(time);
  const base = activeNet(p, t);
  const target = p.nets.find((n) => Math.abs(n.time - t) < 0.001) || null;
  const items = [];
  const pos = placeNewNodes(base, inferred.newPersonas, inferred.relations);
  for (const n of inferred.newPersonas)
    items.push({ id: uid("witem"), kind: "node", tempId: n.tempId, name: n.name, description: n.description || "", x: pos[n.tempId][0], y: pos[n.tempId][1], status: "pending" });
  const bring = new Set();
  for (const r of inferred.relations) for (const id of [r.from, r.to]) if (personaOf(p, id) && !base.personaIds.includes(id)) bring.add(id);
  const bpos = placeNewNodes(base, [...bring].map((id) => ({ tempId: id })), inferred.relations);
  for (const id of bring) items.push({ id: uid("witem"), kind: "bring", personaId: id, x: bpos[id][0], y: bpos[id][1], status: "pending" });
  for (const r of inferred.relations) {
    const ex = base.relations.find((x) => pairKey(x.from, x.to) === pairKey(r.from, r.to));
    if (r.operation === "remove") {
      if (ex) items.push({ id: uid("witem"), kind: "remove", from: ex.from, to: ex.to, previous: ex.label, evidence: r.evidence || "", status: "pending" });
      continue;
    }
    if (ex && normLabel(ex.label) === normLabel(r.label) && (isMutual(r.label) || ex.from === r.from)) continue;
    items.push({ id: uid("witem"), kind: "relation", from: r.from, to: r.to, label: r.label, previous: ex?.label || null, evidence: r.evidence || "", status: "pending" });
  }
  if (!items.length) return null;
  return { id: uid("wprop"), time: t, baseNetId: base.id, targetNetId: target?.id || null, paras: paras.map(({ sceneId, text }) => ({ sceneId, text })), items, source };
}

export function proposalSummary(prop) {
  const live = prop.items.filter((i) => i.status !== "rejected");
  const nodes = live.filter((i) => i.kind === "node" || i.kind === "bring").length;
  const rels = live.length - nodes;
  return [nodes && `${nodes} node${nodes > 1 ? "s" : ""}`, rels && `${rels} relation${rels > 1 ? "s" : ""}`].filter(Boolean).join(", ") || "nothing";
}

export function inferWithRules(p, paras) {
  const t = Math.max(...paras.map((x) => x.time));
  const base = activeNet(p, t);
  const first = paras[0];
  const ctx = contextFor(p, first.sceneId, 6, 0);
  const scene = p.scenes.find((s) => s.id === first.sceneId);
  const sceneParas = paragraphs(scene?.draft || "").slice(0, first.index);
  return inferFromText(p.personas, base, paras.map((x) => x.text), [...ctx.before, ...sceneParas]);
}

function uniqueName(p, name) {
  let n = name.trim().slice(0, 80) || "New persona";
  const taken = new Set(p.personas.map((x) => x.name.toLowerCase()));
  for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name} ${i}`;
  return n;
}
export function newPersona(p, { name, description = "", role = "" } = {}) {
  const persona = {
    id: uid("persona"),
    name: uniqueName(p, name || nextPersonaName(p)),
    role, description,
    color: PERSONA_COLORS[p.personas.length % PERSONA_COLORS.length],
    hair: ["short", "bob", "long"][p.personas.length % 3],
  };
  p.personas.push(persona);
  return persona;
}
export function nextPersonaName(p) {
  const names = new Set(p.personas.map((x) => x.name));
  const lettered = p.personas.length && p.personas.every((x) => x.name.length === 1);
  if (lettered || !p.personas.length)
    for (let i = 0; i < 26; i++) { const L = String.fromCharCode(65 + i); if (!names.has(L)) return L; }
  for (let i = p.personas.length + 1; ; i++) if (!names.has(`Persona ${i}`)) return `Persona ${i}`;
}

/** Apply every item that was not rejected. Returns the net that now holds the change. */
export function confirmProposal(p) {
  const w = ensureWriting(p);
  const prop = w.proposal;
  if (!prop) return null;
  initializeSync(p);
  const items = prop.items.filter((i) => i.status !== "rejected");
  // scenes that were in sync with the net they will read from keep agreeing afterwards
  initializeNetBase(p);
  const inSyncBefore = new Set(p.scenes.filter((s) => !diffAgainst(activeNet(p, s.start), s.sync).length).map((s) => s.id));
  let net = p.nets.find((n) => n.id === prop.targetNetId) || null;
  const netWasInSync = !net || !w.netBase[net.id] || !diffAgainst(net, w.netBase[net.id]).length;
  if (!net) net = netAt(p, prop.time, "From the draft");
  const ids = {};
  for (const it of items) {
    if (it.kind === "node") {
      const persona = newPersona(p, { name: it.name, description: it.description });
      ids[it.tempId] = persona.id;
    }
    const pid = it.kind === "node" ? ids[it.tempId] : it.kind === "bring" ? it.personaId : null;
    if (pid && !net.personaIds.includes(pid)) { net.personaIds.push(pid); net.nodes[pid] = [it.x, it.y]; }
  }
  for (const it of items) {
    const from = ids[it.from] || it.from;
    const to = ids[it.to] || it.to;
    if (it.kind === "relation") {
      if (!net.personaIds.includes(from) || !net.personaIds.includes(to)) continue;
      const r = setRelation(p, net, from, to, it.label);
      if (!isMutual(it.label)) { r.from = from; r.to = to; }
    }
    if (it.kind === "remove") net.relations = net.relations.filter((r) => pairKey(r.from, r.to) !== pairKey(from, to));
  }
  reconcileScenes(p);
  const byScene = new Map();
  for (const para of prop.paras) byScene.set(para.sceneId, [...(byScene.get(para.sceneId) || []), para.text]);
  for (const [sceneId, texts] of byScene) markParagraphsSynced(p, sceneId, texts);
  for (const s of scenesOfNet(p, net))
    if (inSyncBefore.has(s.id)) { s.sync.relations = copy(net.relations); s.sync.personaIds = [...net.personaIds]; s.sync.netId = net.id; }
  if (!scenesOfNet(p, net).length && netWasInSync) w.netBase[net.id] = snapshotNet(net);
  w.proposal = null;
  return net;
}
export function discardProposal(p) {
  const w = ensureWriting(p);
  if (!w.proposal) return;
  const byScene = new Map();
  for (const para of w.proposal.paras) byScene.set(para.sceneId, [...(byScene.get(para.sceneId) || []), para.text]);
  for (const [sceneId, texts] of byScene) markParagraphsSynced(p, sceneId, texts);
  w.proposal = null;
}
/** Accept or reject one proposed item. Returns "confirm" | "discard" | null when all are decided. */
export function setItemStatus(p, itemId, status) {
  const prop = ensureWriting(p).proposal;
  const it = prop?.items.find((i) => i.id === itemId);
  if (!it) return null;
  it.status = status;
  const nodeId = it.tempId || it.personaId;
  if (status === "rejected" && nodeId)
    for (const r of prop.items) if (r.kind === "relation" && (r.from === nodeId || r.to === nodeId)) r.status = "rejected";
  if (status === "accepted" && it.kind === "relation")
    for (const n of prop.items) if ((n.tempId || n.personaId) && [it.from, it.to].includes(n.tempId || n.personaId)) n.status = "accepted";
  if (prop.items.some((i) => i.status === "pending")) return null;
  return prop.items.some((i) => i.status === "accepted") ? "confirm" : "discard";
}

// ------------------------------------------------------------------ scenes from the stager
export function addStagedScene(p, { title, start, end, cast, placements, what, dialogue, notes }) {
  const duration = clamp(round1(end - start), 0.25, 100);
  const track = [0, 1, 2, 3].find((tr) => !p.scenes.some((s) => s.track === tr && s.start < start + duration && sceneEnd(s) > start)) ?? 0;
  const s = makeScene(round1(start), track, cast);
  s.id = uid("scene");
  s.duration = duration;
  s.title = (title || "Untitled scene").slice(0, 160);
  s.action = what || "";
  s.dialogue = dialogue || "";
  s.notes = notes || "";
  s.draft = joinParagraphs(paragraphsFromAction(what));
  s.placements = cast.map((id) => ({ id, x: clamp(placements[id]?.x ?? 50, 0, 100), y: clamp(placements[id]?.y ?? 40, 0, 100), scale: 1 }));
  p.scenes.push(s);
  return s;
}
export function updateStagedScene(p, sceneId, { title, cast, placements, what, dialogue, notes }) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return null;
  s.title = (title || s.title).slice(0, 160);
  s.cast = [...cast];
  s.placements = cast.map((id) => ({ id, x: clamp(placements[id]?.x ?? 50, 0, 100), y: clamp(placements[id]?.y ?? 40, 0, 100), scale: s.placements.find((v) => v.id === id)?.scale || 1 }));
  if (what !== s.action) {
    // new "what happens" sentences join the draft; authored paragraphs stay as written
    s.action = what;
    s.draft = joinParagraphs(mergeDraft(paragraphs(s.draft), paragraphsFromAction(what)));
  }
  s.dialogue = dialogue;
  s.notes = notes;
  for (const panel of s.panels) { if (panel.cast) panel.cast = panel.cast.filter((id) => s.cast.includes(id)); if (!s.cast.includes(panel.focus)) panel.focus = s.cast[0] || ""; }
  return s;
}
/** One paragraph per "What happens" sentence. */
export function paragraphsFromAction(what) {
  return (what || "").split(/\n+/).flatMap(sentences).map((x) => x.trim()).filter(Boolean);
}
function mergeDraft(old, fresh) {
  // Paragraph grouping is presentation, not a new event. Compare complete
  // sentences as well, while leaving every authored paragraph/repetition intact.
  const out = [...old];
  const key = text => text.trim().replace(/\s+/gu, " ");
  const known = new Set(old.flatMap(paragraph => [paragraph, ...sentences(paragraph)]).map(key));
  for (const t of fresh) {
    if (known.has(key(t))) continue;
    out.push(t);
    for (const part of [t, ...sentences(t)]) known.add(key(part));
  }
  return out;
}
export { mentionsName };

// ------------------------------------------------------------------ text edited in the manga
/** Replace (or remove, with empty text) paragraph `index` of a scene's draft. */
export function setParagraph(p, sceneId, index, text) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return false;
  const list = paragraphs(s.draft);
  if (index < 0 || index >= list.length) return false;
  const t = String(text).replace(/\s*\n\s*/g, " ").trim();
  if (t) list[index] = t;
  else list.splice(index, 1);
  const next = joinParagraphs(list);
  if (next.length > 20000) return false;
  s.draft = next;
  return true;
}
export const dialogueLines = (scene) => (scene?.dialogue || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
/** Replace (or remove, with empty text) dialogue line `index`; `speakerId` sets who says it. */
export function setDialogueLine(p, sceneId, index, { text, speakerId = null }) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return false;
  const lines = dialogueLines(s);
  if (index < 0 || index > lines.length) return false;
  const t = String(text ?? "").replace(/\s*\n\s*/g, " ").trim();
  const old = lines[index] || "";
  const prefix = old.match(/^([^:]{1,40}):\s*/);
  const who = speakerId ? p.personas.find((x) => x.id === speakerId)?.name : prefix?.[1]?.trim();
  if (!t) lines.splice(index, 1);
  else lines[index] = who ? `${who}: ${t}` : t;
  const next = lines.join("\n");
  if (next.length > 20000) return false;
  s.dialogue = next;
  return true;
}
/**
 * The Dialogue card's rows, read as the manga reads them: "Name: line" gives a
 * speaker when Name is a persona's name (any case); other prefixes are flagged.
 * Each row: { raw, speakerId, name (the prefix as typed, or null), text, unknown }.
 */
export function dialogueRows(p, scene) {
  return dialogueLines(scene).map((raw) => {
    const m = raw.match(/^([^:]{1,40}):\s*(.+)$/);
    const name = m ? m[1].trim() : null;
    const who = name && p.personas.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return { raw, speakerId: who?.id || null, name, text: m ? m[2] : raw, unknown: !!name && !who };
  });
}
/**
 * Change one row. `speakerId`: a persona id, "" for no speaker, or undefined to
 * keep the row's prefix as typed. Other rows keep their exact text. Empty text
 * removes the row; index === rows.length adds one.
 */
export function setDialogueRow(p, sceneId, index, { speakerId, text }) {
  const s = p.scenes.find((x) => x.id === sceneId);
  if (!s) return false;
  const rows = dialogueRows(p, s);
  if (index < 0 || index > rows.length) return false;
  const row = rows[index] || { name: null, text: "" };
  const t = String(text ?? row.text).replace(/\s*\n\s*/g, " ").trim();
  const who = speakerId === undefined ? row.name : speakerId ? p.personas.find((x) => x.id === speakerId)?.name : null;
  const lines = rows.map((r) => r.raw);
  if (!t) lines.splice(index, 1);
  else lines[index] = who ? `${who}: ${t}` : t;
  const next = lines.join("\n");
  if (next.length > 20000) return false;
  s.dialogue = next;
  return true;
}
/**
 * Rename a persona and every mention of the old name in scene text, dialogue
 * ("Name:" prefixes included), sync baselines and pending suggestions.
 * Returns how many fields changed. (One undo step when called inside a commit.)
 */
export function renamePersona(p, id, name) {
  const q = p.personas.find((x) => x.id === id);
  if (!q) return 0;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(q.name)}(?![\\p{L}\\p{N}_])`, "gu");
  q.name = String(name).slice(0, 80);
  let touched = 0;
  for (const s of p.scenes) {
    for (const k of ["draft", "action", "dialogue"]) if (re.test(s[k])) { s[k] = s[k].replace(re, q.name); touched++; }
    if (s.sync) {
      s.sync.draft = s.sync.draft.replace(re, q.name);
      s.sync.names = (s.sync.names || []).map((x) => (x.id === id ? { ...x, name: q.name } : x));
    }
  }
  for (const g of p.writing?.suggestions || []) { g.text = g.text.replace(re, q.name); g.from = g.from.replace(re, q.name); }
  return touched;
}
export function setSceneTitle(p, sceneId, title) {
  const s = p.scenes.find((x) => x.id === sceneId);
  const t = String(title).trim().slice(0, 160);
  if (!s || !t) return false;
  s.title = t;
  return true;
}

// ------------------------------------------------------------------ cast
/** Reuse a named character across scenes, including when the active graph changes. */
export function addToCast(p, scene, { id, name, position }) {
  const net = activeNet(p, scene.start);
  if (!id) {
    const clean = name?.trim().slice(0, 80);
    if (!clean) return false;
    id = (p.personas.find((q) => q.name.toLowerCase() === clean.toLowerCase()) || newPersona(p, { name: clean })).id;
  }
  if (scene.cast.includes(id) || !p.personas.some((q) => q.id === id)) return false;
  if (!net.personaIds.includes(id)) {
    net.nodes[id] = net.personaIds.length ? placeNewNodes(net, [{ tempId: id }], [])[id] : [50, 50];
    net.personaIds.push(id);
  }
  const occupied = scene.cast.map((other) => stagePlace(scene, other));
  const spots = [50, 67, 33].flatMap((y) => [50, 25, 75, 15, 85].map((x) => ({ x, y })));
  const space = ({ x, y }) => Math.min(...occupied.map((q) => Math.hypot(q.x - x, q.y - y)));
  const free = spots.reduce((best, spot) => space(spot) > space(best) ? spot : best);
  scene.cast.push(id);
  if (!scene.placements.some((v) => v.id === id)) scene.placements.push({ id, ...(position || free), scale: 1 });
  return true;
}

/** Where a persona stands on a scene's stage: their placement, or the default spot for their place in the cast. */
export function stagePlace(scene, id) {
  const v = scene.placements.find((x) => x.id === id);
  if (v) return { x: v.x, y: v.y };
  const i = Math.max(0, scene.cast.indexOf(id));
  return { x: ((i + 1) * 100) / (scene.cast.length + 1), y: 50 };
}
/** The scene just before this one in story time, the people both share, and where they stood there. */
export function previousStage(p, sceneId) {
  const order = scenesByTime(p);
  const i = order.findIndex((s) => s.id === sceneId);
  if (i <= 0) return null;
  const here = order[i], prev = order[i - 1];
  const shared = here.cast.filter((id) => prev.cast.includes(id));
  return { scene: prev, shared, places: shared.map((id) => ({ id, ...stagePlace(prev, id) })) };
}
/** Stand the people this scene shares with the one before where they stood there. Returns how many moved. */
export function carryOverPositions(p, sceneId) {
  const s = p.scenes.find((x) => x.id === sceneId);
  const prev = s && previousStage(p, sceneId);
  if (!prev) return 0;
  let n = 0;
  for (const v of prev.places) {
    const now = stagePlace(s, v.id);
    if (now.x === v.x && now.y === v.y) continue;
    const mine = s.placements.find((x) => x.id === v.id);
    if (mine) { mine.x = v.x; mine.y = v.y; } else s.placements.push({ id: v.id, x: v.x, y: v.y, scale: 1 });
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ stager board
// The stager is a collage board per scene, kept in scene.board: where its cards
// sit (percent of the board), sticky notes, reference images and the pins that
// tie a note to a persona or another card. What the cards hold (cast, staging,
// setting, What happens, dialogue, visual note, sketch) stays on the scene itself,
// so the stager, the draft and the manga read the same thing.
export const NOTE_COLORS = ["yellow", "pink", "blue", "green"];
export const BOARD_CARDS = ["cast", "stage", "background", "action", "dialogue", "notes"];
export const BOARD_LAYOUT = { cast: [2, 2], stage: [35, 2], background: [68, 2], action: [2, 46], dialogue: [35, 46], notes: [68, 46] };
export function ensureBoard(scene) {
  if (!scene.board || typeof scene.board !== "object") scene.board = {};
  scene.board.notes ??= [];
  scene.board.images ??= [];
  scene.board.pos ??= {};
  return scene.board;
}
export const cardPos = (scene, key) => scene.board?.pos?.[key] || BOARD_LAYOUT[key];
/** A new, empty scene over [start, end]; its stager opens next. */
export function newSceneAt(p, start, end) {
  const scene = addStagedScene(p, { title: "Untitled scene", start, end, cast: [], placements: {}, what: "", dialogue: "", notes: "" });
  scene.background = "blank";
  return scene;
}
/** Free slot on the first track that starts at or after `t`. */
export function freeSlot(p, t, length = 1) {
  let start = round1(Math.max(0, t));
  for (const s of scenesByTime(p).filter((x) => x.track === 0)) if (s.start < start + length && sceneEnd(s) > start) start = round1(sceneEnd(s));
  return { start, end: round1(start + length) };
}
export const BOARD_NOTES_MAX = 60, BOARD_IMAGES_MAX = 20, LIBRARY_MAX = 200;
export function addBoardNote(scene, { x = 30, y = 40, text = "", color = "yellow", kind = "note", url, fromLibrary = false } = {}) {
  const b = ensureBoard(scene);
  if (b.notes.length >= BOARD_NOTES_MAX) throw new Error(`A scene board holds up to ${BOARD_NOTES_MAX} notes.`);
  const n = { id: uid("note"), text: String(text).slice(0, 2000), x: clamp(x, -100000, 100000), y: clamp(y, -100000, 100000), color: NOTE_COLORS.includes(color) ? color : "yellow", link: null };
  // older notes have no kind; only the new kinds store one, so old boards stay byte-for-byte the same
  if (kind !== "note" && NOTE_KINDS.includes(kind)) n.kind = kind;
  if (kind === "link" && okUrl(url)) n.url = url;
  if (fromLibrary) n.fromLibrary = true;
  b.notes.push(n);
  return n;
}
/** Keep a copy of a sticky card in the project's library. Returns the library item. */
export function saveToLibrary(p, note) {
  p.library ??= [];
  if (p.library.length >= LIBRARY_MAX) throw new Error(`The library holds up to ${LIBRARY_MAX} items. Remove one first.`);
  const kind = note.kind || "note";
  const item = { id: uid("lib"), kind, text: String(note.text || "").slice(0, 2000), color: NOTE_COLORS.includes(note.color) ? note.color : "yellow" };
  if (kind === "link" && okUrl(note.url)) item.url = note.url;
  p.library.push(item);
  return item;
}
/** A copy of a library item on a scene's board, marked as coming from the library. */
export function addFromLibrary(p, scene, itemId, spot = {}) {
  const item = (p.library || []).find((x) => x.id === itemId);
  if (!item) throw new Error("That library item is gone.");
  return addBoardNote(scene, { ...spot, kind: item.kind, text: item.text, color: item.color, url: item.url, fromLibrary: true });
}

// ------------------------------------------------------------------ paste and drop
/** What pasted or dropped text becomes: a link card for a lone web address, else a note (first 2000 characters). */
export function classifyText(raw) {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (!/\s/.test(t) && okUrl(t)) return { kind: "link", text: "", url: t };
  return { kind: "note", text: t.slice(0, 2000) };
}
/**
 * Put pasted or dropped things on a scene's board in one go: text items and image
 * assets (already read). Adds what fits under the limits and counts the rest.
 */
export function addDropped(p, scene, { texts = [], assets = [] }, { x = 30, y = 30 } = {}) {
  const b = ensureBoard(scene);
  let added = 0, skipped = 0, step = 0;
  const at = () => ({ x: clamp(x + step * 3, -100000, 100000), y: clamp(y + step * 3, -100000, 100000) });
  for (const asset of assets) {
    if (b.images.length >= BOARD_IMAGES_MAX) { skipped++; continue; }
    try { addBoardImage(scene, addArtwork(p, asset), { ...at(), caption: String(asset.name || "").replace(/\.\w+$/, "").slice(0, 300) }); }
    catch { skipped++; continue; } // the project's artwork store is full
    added++; step++;
  }
  for (const raw of texts) {
    const c = classifyText(raw);
    if (!c) continue;
    if (b.notes.length >= BOARD_NOTES_MAX) { skipped++; continue; }
    addBoardNote(scene, { ...at(), ...c, color: c.kind === "link" ? "blue" : NOTE_COLORS[b.notes.length % NOTE_COLORS.length] });
    added++; step++;
  }
  return { added, skipped };
}
export function addBoardImage(scene, asset, { x = 30, y = 40, caption = "" } = {}) {
  const b = ensureBoard(scene);
  if (b.images.length >= 20) throw new Error("A scene board holds up to 20 images.");
  const img = { id: uid("img"), asset, caption: caption.slice(0, 300), x: clamp(x, -100000, 100000), y: clamp(y, -100000, 100000) };
  b.images.push(img);
  return img;
}
/** Sentences of "What happens" that are not in the draft yet, appended as paragraphs. */
export function writeActionIntoDraft(scene) {
  const list = paragraphs(scene.draft);
  const merged = mergeDraft(list, paragraphsFromAction(scene.action));
  const added = merged.length - list.length;
  if (added) scene.draft = joinParagraphs(merged);
  return added;
}
