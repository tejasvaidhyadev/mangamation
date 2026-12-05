// Manga pages for the Writing view. The chapter draft is broken into beats
// (one per paragraph, plus the shots named in a scene's visual note and its
// dialogue); each beat picks a shot from what the text says, and beats are packed
// into pages read right to left. Personas are drawn from their single definition.

import { panelGroups } from "./panel-count.js";
import { resolveSceneReferences } from "./scene-references.js";
import { sceneSettingText } from "./scene-board-context.js";
import { activeNet } from "../model.js";
import { scenery } from "../art.js";
import { paragraphs, scenesByTime, sentences } from "./writing-model.js";
import { mentionsName } from "./writing-rules.js";
import {
  esc, rng, toneDefs, palette, lookOf, bust, backBust, figure, hands, focusLines, speedLines, sparkles, setting, caption, balloon, sfx, FONT, wrap,
} from "./manga-art.js";

const INK = "#161618";

// ------------------------------------------------------------------ reading the text
const RE = {
  positive: /\b(thank\w*|smil\w*|laugh\w*|together|agree\w*|allies|friend\w*|help\w*|happy|glad|hope\w*|welcome\w*|gentl\w*)\b/i,
  tense: /\b(ambush\w*|attack\w*|rival\w*|threat\w*|block\w*|glar\w*|enem\w*|fight\w*|blade|sword|danger\w*|shadow\w*|follow\w*|hunt\w*|draws?)\b/i,
  shock: /\b(ambush\w*|sudden\w*|shock\w*|gasp\w*|surpris\w*|startl\w*)\b|!\?|\?!/i,
  sad: /\b(cr(y|ies|ied)|tears?|alone|lost|sorry|grief|mourn\w*)\b/i,
  determined: /\b(draws?|steps? between|protect\w*|vows?|stands? (firm|ready)|guard\w*)\b/i,
  hands: /\b(hands?|offers? (him|her|them|a)? ?hand|helps? \S+ (up|back to (their|his|her) feet|to (their|his|her) feet)|pulls? \S+ up)\b/i,
  away: /\b(leaves?|leaving|left the|walks? away|sets? (out|off)|depart(s|ed|ing)?|heads? (out|off))\b/i,
  arrive: /\b(arriv\w*|meets?|enters?|reach\w*|comes? to)\b/i,
  action: /\b(ambush\w*|attack\w*|strik\w*|lung\w*|charg\w*|fight\w*|clash\w*|draws? (a|his|her|their) (blade|sword|knife))\b/i,
  plural: /\b(they|the two|both|them|together|each other)\b/i,
};
const SFX = [[/ambush/i, "ZAK!"], [/attack|strik|lung|charg/i, "SHHK!"], [/draws? (a|his|her|their) (blade|sword)/i, "SHING"], [/fall|collaps/i, "THUD"], [/gate|door/i, ""]];

// Words in a panel's sentence or the scene's Visual note that pick its backdrop,
// in order. (The patterns are kept exactly as they were, word boundaries
// included, so saved stories keep their panels.)
const SETTING_WORDS = [[/\broad|path|trail\b/, "road"], [/\bgate|village|arch\b/, "gate"], [/\bforest|woods|trees\b/, "forest"], [/\b(room|inside|house|tower|hall)\b/, "interior"]];
const baseSetting = (scene) => ({ village: "gate", forest: "forest", blank: "plain" }[scene.background] || `scenery:${scene.background}`);
/**
 * The backdrop a panel of `scene` uses for `text`, and why: { setting, word,
 * from: "text" | "Visual note" | "setting" }. "Always use this setting"
 * (scene.settingLocked) makes the Setting card win over words.
 */
export function settingReason(scene, text = "") {
  if (scene.settingLocked === true) return { setting: baseSetting(scene), word: null, from: "setting" };
  const head = `${text} `;
  const t = `${head}${scene.notes || ""}`.toLowerCase();
  for (const [re, setting] of SETTING_WORDS) {
    const m = re.exec(t);
    if (!m) continue;
    // the whole word around the match, so "path" inside "sympathy" is shown as it is
    let a = m.index, z = m.index + m[0].length;
    while (a > 0 && /[\p{L}\p{N}]/u.test(t[a - 1])) a--;
    while (z < t.length && /[\p{L}\p{N}]/u.test(t[z])) z++;
    return { setting, word: m[0], context: t.slice(a, z), from: m.index >= head.length ? "Visual note" : "text" };
  }
  return { setting: baseSetting(scene), word: null, from: "setting" };
}
export const settingFor = (scene, text) => settingReason(scene, text).setting;

// ------------------------------------------------------------------ the Visual note
// The Visual note is cut at "then", commas, periods and semicolons; each piece
// may name a shot. explainShots is the one parser: the beat builder uses it, and
// the stager shows its result under the Visual note.
export const SHOT_LABELS = { hands: "Hands", close: "Close-up", two: "Two-shot", wide: "Wide / establishing", ots: "Over-the-shoulder" };
function shotKind(x) {
  // Over-the-shoulder is checked last so that a piece read before keeps its meaning.
  return /close[- ]?up of (the )?hands|hands/.test(x) ? "hands" : /close[- ]?up|close shot/.test(x) ? "close" : /two[- ]?shot/.test(x) ? "two" : /wide|establish|long shot|overhead/.test(x) ? "wide" : /over[- ]the[- ]shoulder|\bots\b/.test(x) ? "ots" : null;
}
/**
 * Every piece of a Visual note, as the renderer reads it: { text (as typed),
 * kind (a shot or null), shadow, who (persona ids named in it; needs `project`),
 * understood }. A piece with neither a shot nor a shadow is not understood.
 */
export function explainShots(notes, project = null) {
  return (notes || "")
    .split(/\bthen\b|[;,.]\s*/i)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((raw) => {
      const x = raw.toLowerCase();
      const kind = shotKind(x);
      const shadow = /shadow|silhouett|dark/.test(x);
      const who = project ? mentionedIn(project, x.replace(/\b\w/g, (c) => c.toUpperCase())).filter((id) => project.personas.some((p) => p.id === id)) : [];
      return { text: raw, kind, shadow, who, understood: !!(kind || shadow) };
    });
}
export function parseShots(notes) {
  return explainShots(notes).filter((x) => x.understood).map((x) => ({ text: x.text.toLowerCase(), kind: x.kind, shadow: x.shadow }));
}
function parseDialogue(dialogue, project) {
  return (dialogue || "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/^([^:]{1,40}):\s*(.+)$/);
      const who = m && project.personas.find((p) => p.name.toLowerCase() === m[1].trim().toLowerCase());
      return { speakerId: who?.id || null, text: (m ? m[2] : l).replace(/^["“]|["”]$/g, "").trim() };
    });
}
function mentionedIn(project, text) {
  return project.personas
    .map((p) => ({ id: p.id, at: text.search(new RegExp(`(?<![\\p{L}\\p{N}_])${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "u")) }))
    .filter((x) => x.at >= 0 && mentionsName(text, project.personas.find((p) => p.id === x.id).name))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.id);
}
function villainsOf(project, net) {
  const out = new Set();
  for (const p of project.personas) if (/\b(rival|enemy|villain|antagonist|assassin|bandit)\b/i.test(`${p.description} ${p.role}`)) out.add(p.id);
  for (const r of net?.relations || []) if (/^(pursues|betrays|hunts)$/i.test(r.label.trim())) out.add(r.from);
  return out;
}
function emotionsFor(project, text, ids, { newcomer = null, villains = new Set() } = {}) {
  const out = {};
  const name = (id) => project.personas.find((p) => p.id === id)?.name || "";
  const passive = text.match(/(\S+) (?:is|was|gets|got) (\w+ed) by (\S+)/i);
  for (const id of ids) {
    let e = "neutral";
    if (RE.positive.test(text)) e = /laugh|!/.test(text) ? "grin" : "smile";
    if (RE.sad.test(text)) e = "sad";
    const bad = id === newcomer || villains.has(id);
    if (RE.tense.test(text)) e = bad ? "menace" : "determined";
    if (RE.shock.test(text) && !bad) e = "shock";
    if (passive) {
      const [, who, , by] = passive;
      if (who.replace(/\W/g, "") === name(id)) e = "shock";
      if (by.replace(/\W/g, "") === name(id)) e = "menace";
    }
    out[id] = e;
  }
  return out;
}

// ------------------------------------------------------------------ speech in the draft
// Quoted speech in a paragraph becomes a balloon (in manga, people talk in
// balloons, not in narration boxes); what is left, minus "she asks", is narration.
const QUOTE = /[“"]([^”"]{1,600})[”"]/g;
const SAID = "says|said|asks|asked|whispers|whispered|shouts|shouted|calls|called|replies|replied|answers|answered|murmurs|murmured|mutters|muttered|adds|added|cries|cried|says to [^.,;]+|asks [^.,;]+";
const norm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function splitSpeech(text) {
  const quotes = [...String(text).matchAll(QUOTE)].map((m) => m[1].trim().replace(/,$/, ".")).filter(Boolean);
  if (!quotes.length) return null;
  const tag = text.match(new RegExp(`[”"]\\s*,?\\s*(he|she|they|[A-Z][\\w’'-]*)\\s+(?:${SAID})\\b`, "i")) || text.match(new RegExp(`\\b(he|she|they|[A-Z][\\w’'-]*)\\s+(?:${SAID})\\b[^“"]*[“"]`, "i"));
  let rest = text.replace(QUOTE, " ");
  rest = rest.replace(new RegExp(`(^|[.,;!?]\\s*|\\s)(he|she|they|[A-Z][\\w’'-]*)\\s+(?:${SAID})\\b[^.;!?]*[.;!?]?`, "g"), "$1");
  rest = rest.replace(/\s+([.,;!?])/g, "$1").replace(/\s+/g, " ").replace(/^[\s.,;:—-]+|[\s,;:—-]+$/g, "").trim();
  if (rest && !/[.!?…]$/.test(rest)) rest += ".";
  if (rest.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < 4) rest = "";
  return { quotes, rest, who: tag?.[1] || null };
}
function genderOf(persona) {
  const d = `${persona?.description || ""} ${persona?.role || ""}`;
  if (/\b(she|her|hers|herself|woman|girl|daughter|sister|mother|queen|princess)\b/i.test(d)) return "she";
  if (/\b(he|him|his|himself|man|boy|son|brother|father|king|prince)\b/i.test(d)) return "he";
  return null;
}
function resolveSpeaker(project, who, text, candidates, last) {
  const byName = (n) => project.personas.find((p) => p.name.toLowerCase() === String(n).toLowerCase());
  if (who && byName(who)) return byName(who).id;
  const pron = (who && /^(he|she)$/i.test(who) ? who : (text.replace(QUOTE, " ").match(/\b(she|he)\b/i) || [])[1])?.toLowerCase();
  if (pron) {
    const g = candidates.find((id) => genderOf(project.personas.find((p) => p.id === id)) === pron);
    if (g) return g;
    const fits = candidates.find((id) => !genderOf(project.personas.find((p) => p.id === id)));
    if (fits) return fits;
  }
  const named = mentionedIn(project, text.replace(QUOTE, " "));
  return named[0] || candidates.find((id) => id !== last) || candidates[0] || null;
}

/** Plan the chapter as beats. */
export function chapterBeats(project) {
  const beats = [];
  const seen = new Set();
  let prevSetting = null;
  for (const scene of scenesByTime(project)) {
    const net = activeNet(project, scene.start);
    const villains = villainsOf(project, activeNet(project, scene.start + scene.duration - 0.01));
    const cast = scene.cast;
    // With no selected cast, only a name actually authored from this graph can
    // introduce a person. Merely existing in the graph never puts them on stage.
    const sourceProject = cast.length ? project : { ...project, personas: project.personas.filter(person => net.personaIds.includes(person.id)) };
    const order = [...cast].sort((a, b) => (scene.placements.find((v) => v.id === a)?.x ?? 50) - (scene.placements.find((v) => v.id === b)?.x ?? 50));
    const paras = paragraphs(scene.draft);
    const shots = parseShots(scene.notes);
    const lines = parseDialogue(scene.dialogue, sourceProject);
    const assigned = new Map();
    // a shot from the visual note goes to the paragraph that shares its words, else in order
    const free = [];
    let shadowNote = false;
    for (const shot of shots) {
      if (!shot.kind) { shadowNote ||= shot.shadow; continue; }
      shot.who = mentionedIn(sourceProject, shot.text.replace(/\b\w/g, (c) => c.toUpperCase()));
      const words = shot.text.split(/\W+/).filter((w) => w.length > 3 && !/close|shot|then|wide|two/.test(w));
      const i = paras.findIndex((t, k) => !assigned.has(k) && (words.some((w) => t.toLowerCase().includes(w)) || shot.who.some((id) => mentionedIn(sourceProject, t).includes(id))));
      if (i >= 0) assigned.set(i, shot);
      else free.push(shot);
    }
    const sceneBeats = [];
    const usedLines = new Set();
    const recent = [];
    let lastSpeaker = null;
    let talked = false;
    let speechCount = 0;
    let lastPara = -1;
    const others = (sp) => order.filter((id) => id !== sp);
    // a line of speech gets its own panel: a two-shot first, then close-ups and over-the-shoulder shots
    const talkingBeat = (sp, i, k) => {
      speechCount++;
      const listener = others(sp)[0];
      const kind = !talked && sp && listener ? "two" : speechCount % 2 === 1 && listener ? "ots" : "close";
      talked = true;
      const castIds = kind === "close" ? [sp] : [sp, listener];
      return { sceneId: scene.id, kind, text: "", source: "", paraIndex: i, sentence: k, cast: castIds.filter(Boolean), setting: settingFor(scene, ""), emotions: {}, shadow: false, sfx: "", dialogue: [] };
    };
    // A deliberate shot also applies to a paragraph consisting only of speech.
    // Without one, the usual talking-panel rhythm stays exactly the same.
    const dialogueShot = (beat, shot, speaker) => {
      if (!shot?.kind) return beat;
      const castIds = [...new Set([...(shot.who || []), speaker, ...beat.cast, ...order].filter(Boolean))];
      beat.kind = shot.kind === "wide" ? "establish" : shot.kind;
      beat.cast = castIds.slice(0, beat.kind === "close" ? 1 : 2);
      if (beat.kind === "ots" && beat.cast.length < 2) beat.kind = "two";
      if (shot.shadow) beat.shadow = true;
      if (beat.kind === "two" && /\b(wide|full|long)\b/.test(shot.text)) {
        beat.wide = true;
        beat.explicitWide = true;
      }
      return beat;
    };
    paras.forEach((para, i) => {
      // one panel per sentence: manga shows one moment at a time
      sentences(para).forEach((source, k) => {
        const speech = splitSpeech(source);
        const said = [];
        if (speech) {
          for (const q of speech.quotes) {
            const li = lines.findIndex((l, n) => !usedLines.has(n) && (norm(l.text) === norm(q) || (norm(q).length > 6 && norm(l.text).startsWith(norm(q)))));
            if (li >= 0) usedLines.add(li);
            const candidates = [...new Set([...recent, ...order])];
            // untagged speech right after the same person spoke in this paragraph is still them
            const carry = !speech.who && !/\b(she|he)\b/i.test(source.replace(QUOTE, " ")) && lastPara === i ? lastSpeaker : null;
            const speakerId = (li >= 0 && lines[li].speakerId) || said[0]?.speakerId || carry || resolveSpeaker(sourceProject, speech.who, source, candidates, lastSpeaker);
            said.push({ speakerId, text: q, para: i, sentence: k });
            if (speakerId) { lastSpeaker = speakerId; lastPara = i; }
          }
        }
        if (speech && !speech.rest) {
          // only speech: into the last panel of this paragraph if it shows the speaker and has room, else a talking panel
          const sp = said[0].speakerId;
          const last = sceneBeats.at(-1);
          const host = last && last.paraIndex === i && last.dialogue.length + said.length <= 2 && ["close", "two", "ots", "hands"].includes(last.kind) && (!sp || last.cast.includes(sp) || last.kind === "hands") ? last : dialogueShot(talkingBeat(sp, i, k), k === 0 ? assigned.get(i) : null, sp);
          if (host !== last) sceneBeats.push(host);
          host.dialogue.push(...said.map((d) => ({ speakerId: d.speakerId, text: d.text, para: d.para, sentence: d.sentence })));
          const em = emotionsFor(project, source, host.cast, { villains });
          for (const id of host.cast) if (!host.emotions[id] || host.emotions[id] === "neutral") host.emotions[id] = em[id];
          if (sp) { const at = recent.indexOf(sp); if (at >= 0) recent.splice(at, 1); recent.unshift(sp); }
          return;
        }
        const text = speech ? speech.rest : source;
        let ids = mentionedIn(sourceProject, source.replace(QUOTE, " "));
        for (const d of said) if (d.speakerId && !ids.includes(d.speakerId)) ids.push(d.speakerId);
        if (!ids.length && /^(she|he|his|her)\b/i.test(text)) {
          // "She recognizes the red scarf." — the person last spoken of
          const who = resolveSpeaker(sourceProject, null, text, [...new Set([...recent, ...order])], null);
          if (who) ids = [who];
        }
        if (ids.length === 1 && /\b(him|her|them)\b/i.test(text.replace(/^(she|he)\b/i, "")) && others(ids[0]).length) ids.push(others(ids[0])[0]);
        for (const id of [...ids].reverse()) { const at = recent.indexOf(id); if (at >= 0) recent.splice(at, 1); recent.unshift(id); }
        if (RE.plural.test(text) && ids.length < 2) ids = [...new Set([...ids, ...order])].slice(0, 3);
        const newcomer = ids.find((id) => !seen.has(id) && !cast.includes(id)) || null;
        const first = k === 0;
        const shot = first ? assigned.get(i) || (!assigned.size && i > 0 && free.length && !RE.action.test(text) && !newcomer ? free.shift() : null) : null;
        let kind;
        if (shot?.kind === "hands" || (!shot && RE.hands.test(text) && ids.length >= 2)) kind = "hands";
        else if (newcomer && (RE.tense.test(text) || RE.shock.test(text))) kind = "reveal";
        else if (RE.action.test(text) && ids.length >= 2) kind = "action";
        else if (shot?.kind === "wide" || (RE.away.test(text) && !RE.tense.test(text))) kind = RE.away.test(text) ? "away" : "establish";
        else if (first && i === 0 && beats.length === 0) kind = "establish";
        else if (first && i === 0 && RE.arrive.test(text)) kind = "establish";
        else if (shot?.kind === "ots") {
          // over the shoulder needs two people: fill from the stage, else a two-shot
          ids = [...new Set([...ids, ...order])].slice(0, 2);
          kind = ids.length === 2 ? "ots" : "two";
        }
        else if (shot?.kind === "close" || ids.length === 1) kind = "close";
        else if (ids.length >= 2 || shot?.kind === "two") kind = "two";
        else kind = "setting";
        if (said.length && !["hands", "action", "reveal", "away"].includes(kind) && !(first && i === 0 && beats.length === 0)) {
          const sp = said[0].speakerId;
          kind = !talked && sp && others(sp).length ? "two" : "close";
          ids = kind === "two" ? [sp, others(sp)[0]] : [sp || ids[0]].filter(Boolean);
          if (!ids.length) kind = "setting";
        }
        if (said.length) { talked = true; speechCount++; }
        const where = settingFor(scene, text);
        if (kind === "two" && first && i === 0 && where !== prevSetting && sceneBeats.length === 0 && beats.length) kind = "establish";
        prevSetting = where;
        const people = (kind === "close" ? ids.slice(0, 1) : ids).filter((id) => project.personas.some((p) => p.id === id));
        const ordered = kind === "reveal" ? [...people.filter((id) => id !== newcomer), newcomer].filter(Boolean) : people.sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
        sceneBeats.push({
          sceneId: scene.id, kind, text, source, paraIndex: i, sentence: k, cast: ordered, newcomer, setting: where,
          emotions: emotionsFor(project, source, ordered, { newcomer, villains }),
          shadow: !!(shot?.shadow || (newcomer && (shadowNote || /shadow/i.test(scene.notes || "")))),
          sfx: (SFX.find(([re]) => re.test(text)) || [])[1] || "",
          dialogue: said.map((d) => ({ speakerId: d.speakerId, text: d.text, para: d.para, sentence: d.sentence })),
        });
        ids.forEach((id) => seen.add(id));
      });
    });
    // leftover shots from the note carry the dialogue (a shot the text already produced is not repeated)
    for (const shot of free) {
      if (sceneBeats.some((b) => b.kind === (shot.kind === "wide" ? "establish" : shot.kind)) && !(shot.kind === "two" && lines.length)) continue;
      const who = shot.who.length ? shot.who : order;
      const pair = [...new Set([...who, ...order])].slice(0, 2);
      // a shot named in the note that fewer than two people can fill becomes a two-shot
      const kind = shot.kind === "hands" ? "hands" : shot.kind === "wide" ? "establish" : shot.kind === "ots" && pair.length < 2 ? "two" : shot.kind;
      sceneBeats.push({ sceneId: scene.id, kind, text: "", cast: shot.kind === "close" ? who.slice(0, 1) : pair, setting: settingFor(scene, ""), emotions: {}, shadow: shot.shadow, sfx: "", dialogue: [], ...(shot.kind === "ots" ? { noted: true } : {}) });
    }
    // dialogue: into talking panels of this scene, else new panels
    for (const [lineIndex, line] of lines.entries()) {
      if (usedLines.has(lineIndex)) continue; // already said in the draft
      const speaker = line.speakerId && project.personas.some((p) => p.id === line.speakerId) ? line.speakerId : order[0];
      // (an over-the-shoulder panel from the Visual note can carry lines too)
      const talks = (b) => ["two", "close"].includes(b.kind) || (b.kind === "ots" && b.noted);
      let host = [...sceneBeats].reverse().find((b) => talks(b) && b.cast.includes(speaker) && b.dialogue.length < 2 && !b.text);
      host ||= [...sceneBeats].reverse().find((b) => talks(b) && b.cast.includes(speaker) && b.dialogue.length < 1);
      if (!host) {
        const other = order.find((id) => id !== speaker);
        host = { sceneId: scene.id, kind: other ? "two" : "close", text: "", cast: other ? order.filter((id) => [speaker, other].includes(id)) : [speaker].filter(Boolean), setting: settingFor(scene, ""), emotions: {}, shadow: false, sfx: "", dialogue: [] };
        sceneBeats.push(host);
      }
      if (host.kind === "ots" && host.cast[1] === speaker && !host.dialogue.length) host.cast.reverse(); // the speaker faces the camera
      host.dialogue.push({ speakerId: speaker, text: line.text, lineIndex });
      const said = emotionsFor(project, line.text, host.cast, { villains });
      if (said[speaker] !== "neutral" || !host.emotions[speaker]) host.emotions[speaker] = said[speaker] === "neutral" && villains.has(speaker) ? "menace" : said[speaker];
      if (RE.positive.test(line.text)) for (const id of host.cast) if (id !== speaker && (host.emotions[id] || "neutral") === "neutral") host.emotions[id] = "smile";
      if (/!$/.test(line.text) && !villains.has(speaker) && host.emotions[speaker] === "neutral") host.emotions[speaker] = "determined";
    }
    // An unnamed voice or a shot note without any character must not create a
    // generic face in built-in drawings or the image request.
    for (const beat of sceneBeats) if (!beat.cast.length) beat.kind = "setting";
    if (sceneBeats.length) sceneBeats[0].sceneTitle = scene.title;
    for (const b of sceneBeats) for (const id of b.cast) b.emotions[id] ??= "neutral";
    // a face chosen on the stage wins over the one read from the words
    for (const b of sceneBeats) for (const id of b.cast) if (scene.expressions?.[id]) b.emotions[id] = scene.expressions[id];
    // Sound effect cards on the board letter this scene's action panels (in turn), instead of the guess
    const sounds = boardCards(scene, "sfx").map((n) => n.text.trim().replace(/\s+/g, " ").slice(0, 24)).filter(Boolean);
    if (sounds.length) sceneBeats.filter((b) => b.kind === "action").forEach((b, i) => { b.sfx = sounds[i % sounds.length]; });
    // depth: of two people, the one placed clearly lower on the stage stands nearer the camera
    for (const b of sceneBeats) {
      const front = nearer(scene, b.cast[0], b.cast[1]);
      if (front) b.front = front;
    }
    beats.push(...sceneBeats);
  }
  // a wide two-shot only when the panel before it wasn't already a wide view of the place;
  // other two-shots cycle through side by side, one in front of the other, and over the shoulder
  let twoCount = 0;
  beats.forEach((b, i) => {
    const before = beats[i - 1];
    const wideBefore = before && before.sceneId === b.sceneId && (before.wide || ["establish", "setting", "away"].includes(before.kind));
    if (b.kind === "two" && !b.dialogue.length && !b.explicitWide) b.wide = !wideBefore && twoCount % 2 === 0;
    if (b.kind === "two") b.variant = twoCount++ % 3;
  });
  // consecutive close-ups of one person change angle, so the page doesn't repeat itself
  let prev = null, run = 0;
  for (const b of beats) {
    if (b.kind === "close") { run = prev?.kind === "close" && prev.cast[0] === b.cast[0] ? run + 1 : 0; b.variant = run; }
    prev = b;
  }
  // Assign identities before filtering. Equal passages in one scene are still
  // separate panels; removing one must not renumber the remaining occurrences.
  const fitted = [];
  for (const scene of scenesByTime(project)) {
    const authored = beats.filter(beat => beat.sceneId === scene.id);
    const groups = panelGroups(authored, scene);
    const cast = scene.cast;
    groups.forEach((group, index) => {
      if (group.length === 1) { fitted.push(group[0]); return; }
      if (group.length > 1) {
        const first = group[0];
        const visual = ["reveal", "action", "hands", "ots"].map(kind => group.find(beat => beat.kind === kind)).find(Boolean) || first;
        fitted.push({ ...visual, sceneTitle: first.sceneTitle, segments: group.map(({ sceneTitle, ...beat }) => beat),
          text: group.map(beat => beat.text).filter(Boolean).join(" "),
          source: group.map(beat => beat.source || beat.text || "").join("\n"),
          dialogue: group.flatMap(beat => beat.dialogue),
          cast: [...new Set(group.flatMap(beat => beat.cast))],
          emotions: Object.assign({}, ...group.map(beat => beat.emotions)) });
        return;
      }
      const previous = fitted.at(-1)?.sceneId === scene.id ? fitted.at(-1) : authored[0];
      fitted.push({ sceneId: scene.id, kind: cast.length > 1 ? "two" : cast.length ? "close" : "setting",
        text: "", source: `Silent visual beat ${index + 1}`, visualOnly: true, visualIndex: index + 1,
        cast: [...cast], setting: settingFor(scene, ""), emotions: { ...(previous?.emotions || {}) },
        dialogue: [], shadow: false, sfx: "", variant: index % 3 });
    });
  }
  for (const beat of fitted) {
    const scene = project.scenes.find(item => item.id === beat.sceneId);
    const front = nearer(scene, beat.cast[0], beat.cast[1]);
    if (front) beat.front = front;
  }
  const occurrences = new Map();
  const deleted = new Map(project.scenes.map(s => [s.id, new Set(s.deletedPanelKeys || [])]));
  const titles = new Map(project.scenes.map(s => [s.id, s.title]));
  const visibleScenes = new Set();
  return fitted.filter(b => {
    const base = beatKey(b), identity = `${b.sceneId}:${base}`;
    const occurrence = occurrences.get(identity) || 0;
    occurrences.set(identity, occurrence + 1);
    b.key = occurrence ? `${base}x${occurrence.toString(36).padStart(7, "0")}` : base;
    if (deleted.get(b.sceneId)?.has(b.key)) return false;
    if (!visibleScenes.has(b.sceneId)) {
      b.sceneTitle = titles.get(b.sceneId);
      visibleScenes.add(b.sceneId);
    }
    return true;
  });
}

// ------------------------------------------------------------------ page composition (manga)
// A page is cut into tiers (rows) of different heights; tiers hold one to three
// panels of different widths, read right to left. Action and reveals get slanted
// gutters, a close-up can run as a tall panel beside two stacked ones, a small
// close-up can sit as an inset over a big panel, and big panels can bleed off the
// page edge. The chapter opens on a title splash page.
export const PAGE = { w: 640, h: 905, top: 38, bottom: 48, side: 30, gx: 9, gy: 16, bleed: 12 };
const SIZE = (b) => (["establish", "reveal", "action", "away"].includes(b.kind) ? "L" : b.kind === "close" || b.kind === "hands" ? "S" : "M");
const WEIGHT = { L: 3, M: 2, S: 1.25 };
const pageWeight = (beats) => beats.reduce((s, b) => s + WEIGHT[SIZE(b)], 0);
const tense = (b) => b.kind === "action" || b.kind === "reveal" || !!b.sfx || RE.tense.test(b.text || "");
const insetOK = (b) => SIZE(b) === "S" && (b.text || "").length <= 70 && b.dialogue.length <= 1 && !b.sceneTitle;

/** Beats → pages ({ splash, beats }). */
export function paginate(beats) {
  if (!beats.length) return [];
  const first = { splash: true, beats: [beats[0]] };
  let i = 1, w = 0;
  while (i < beats.length && first.beats.length < 3) {
    const s = SIZE(beats[i]);
    if (s === "L" || w + WEIGHT[s] > 3.3 || beats[i].sceneTitle) break;
    first.beats.push(beats[i]);
    w += WEIGHT[s];
    i++;
  }
  const pages = [first];
  let cur = [];
  for (; i < beats.length; i++) {
    const b = beats[i];
    const cw = pageWeight(cur);
    const full = cw + WEIGHT[SIZE(b)] > 8.2 || cur.length >= 6;
    const pageTurnReveal = b.kind === "reveal" && cw >= 4; // a reveal waits for the page turn
    const sceneBreak = b.sceneTitle && cw >= 5.5;
    if (cur.length && (full || pageTurnReveal || sceneBreak)) { pages.push({ beats: cur }); cur = []; }
    cur.push(b);
  }
  if (cur.length) {
    const prev = pages.at(-1);
    if (!prev.splash && ((pageWeight(cur) < 2.6 && pageWeight(prev.beats) + pageWeight(cur) <= 9.6) || cur.length === 1) && prev.beats.length + cur.length <= 7) prev.beats.push(...cur);
    else pages.push({ beats: cur });
  }
  return pages;
}

/** Page beats → tiers: row (1–3 panels), column (a tall panel beside two stacked), splash. */
function groupTiers(beats, splash) {
  const tiers = [];
  let k = 0;
  if (splash) { tiers.push({ type: "splash", cells: [beats[0]] }); k = 1; }
  while (k < beats.length) {
    const b = beats[k];
    if (SIZE(b) === "L") {
      const t = { type: "row", cells: [b] };
      const next = beats[k + 1];
      if (next && insetOK(next) && beats.length > 2) { t.inset = next; k++; }
      tiers.push(t);
      k++;
      continue;
    }
    const run = [];
    while (k < beats.length && SIZE(beats[k]) !== "L" && (!run.length || !beats[k].sceneTitle)) run.push(beats[k++]);
    for (let j = 0; j < run.length;) {
      const left = run.length - j;
      const [a, c, d] = [run[j], run[j + 1], run[j + 2]];
      const sizes = [a, c, d].filter(Boolean).map(SIZE);
      if (left >= 3 && sizes.filter((s) => s === "S").length === 1 && (sizes[0] === "S" || sizes[2] === "S")) {
        tiers.push({ type: "column", tall: sizes[0] === "S" ? "first" : "last", cells: [a, c, d] });
        j += 3;
      } else if (left >= 3 && sizes.every((s) => s === "S")) {
        tiers.push({ type: "row", cells: [a, c, d] });
        j += 3;
      } else if (left === 1) {
        tiers.push({ type: "row", cells: [a] });
        j += 1;
      } else {
        tiers.push({ type: "row", cells: [a, c] });
        j += 2;
      }
    }
  }
  // a lone close-up beside a big panel shares its tier (the big panel stays wider)
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    if (t.type !== "row" || t.cells.length !== 1 || SIZE(t.cells[0]) !== "S" || (!t.cells[0].text && !t.cells[0].dialogue.length)) continue;
    const lone = (x) => x && x.type === "row" && x.cells.length === 1 && SIZE(x.cells[0]) === "L" && !x.inset && x.cells[0].sceneId === t.cells[0].sceneId;
    if (lone(tiers[i + 1]) && !tiers[i + 1].cells[0].sceneTitle) { tiers[i + 1].cells.unshift(t.cells[0]); tiers.splice(i, 1); i--; }
    else if (lone(tiers[i - 1]) && !t.cells[0].sceneTitle) { tiers[i - 1].cells.push(t.cells[0]); tiers.splice(i, 1); i--; }
  }
  // one tier for the whole page would make two very tall panels: stack them instead
  if (tiers.length === 1 && tiers[0].type === "row" && tiers[0].cells.length === 2) tiers.splice(0, 1, { type: "row", cells: [tiers[0].cells[0]] }, { type: "row", cells: [tiers[0].cells[1]] });
  // too many tiers for one page: tall columns become rows of three
  const units = () => tiers.reduce((s, t) => s + (t.type === "column" ? 2 : t.type === "splash" ? 2.4 : 1), 0);
  for (const t of tiers) if (units() > 4.6 && t.type === "column") t.type = "row";
  return tiers;
}
function tierWeight(t) {
  if (t.type === "splash") return 2.7;
  if (t.type === "column") return 2.15;
  const s = t.cells.map(SIZE);
  if (s.includes("L")) return t.inset ? 1.6 : t.cells.length > 1 ? 1.35 : 1.45;
  if (t.cells.length === 1) return s[0] === "S" ? 0.72 : 1.05;
  return s.includes("M") ? 1.1 : 0.95;
}
function rowFractions(cells, r) {
  const s = cells.map(SIZE);
  if (cells.length === 1) return [1];
  if (s.includes("L")) return s[0] === "L" ? [0.64, 0.36] : [0.36, 0.64];
  if (cells.length === 3) return s.every((x) => x === "S") ? [0.35, 0.3, 0.35] : s[0] === "M" ? [0.46, 0.27, 0.27] : [0.27, 0.27, 0.46];
  if (s[0] === s[1]) { const a = r() < 0.5 ? 0.57 : 0.43; return [a, 1 - a]; }
  return s[0] === "M" ? [0.62, 0.38] : [0.38, 0.62];
}

/** Lay out the chapter as manga pages. Cells come in reading order. */
export function layoutPages(beats, { rtl = true } = {}) {
  const { w: W, h: H, top, bottom, side, gx, gy, bleed: B } = PAGE;
  const X0 = side, X1 = W - side, Y0 = top, Y1 = H - bottom, LW = X1 - X0;
  return paginate(beats).map((pg, pi) => {
    const r = rng(`page:${pi}:${pg.beats.map((b) => b.kind).join("")}`);
    const tiers = groupTiers(pg.beats, pg.splash);
    // tier heights
    const wts = tiers.map((t) => tierWeight(t) * (0.94 + r() * 0.12));
    const avail = Y1 - Y0 - gy * (tiers.length - 1);
    const sum = wts.reduce((a, b) => a + b, 0);
    // tier boundaries are lines (y at the left and right edge); action tilts them
    const bounds = [{ yl: Y0, yr: Y0 }];
    let y = Y0;
    tiers.forEach((t, i) => {
      y += (avail * wts[i]) / sum;
      if (i === tiers.length - 1) { bounds.push({ yl: Y1, yr: Y1 }); return; }
      const near = [...t.cells, ...(tiers[i + 1]?.cells || [])].some(tense);
      const tilt = near ? (r() < 0.5 ? -1 : 1) * (14 + r() * 10) : r() < 0.22 ? (r() < 0.5 ? -1 : 1) * 9 : 0;
      bounds.push({ yl: y + gy / 2 - tilt / 2, yr: y + gy / 2 + tilt / 2 });
      y += gy;
    });
    const at = (line, x) => line.yl + ((line.yr - line.yl) * (x - X0)) / LW;
    const off = (line, d) => ({ yl: line.yl + d, yr: line.yr + d });
    // one bleed per page (the splash always bleeds): off the top, the bottom or both sides
    let bleedTier = -1;
    if (!pg.splash) {
      const cand = tiers.map((t, i) => ({ t, i })).filter(({ t }) => t.type === "row" && t.cells.length === 1 && SIZE(t.cells[0]) === "L");
      const pick = cand.find(({ i }) => i === 0 && ["establish", "away"].includes(tiers[i].cells[0].kind)) || cand.find(({ t }) => t.cells[0].kind === "reveal") || cand[0];
      if (pick && r() < 0.62) bleedTier = pick.i;
    }
    const cells = [];
    const mirror = (x) => (rtl ? x : X0 + X1 - x); // layouts are drawn right-to-left, mirrored for LTR
    tiers.forEach((t, ti) => {
      const topLine = ti === 0 ? bounds[0] : bounds[ti];
      const botLine = ti === tiers.length - 1 ? bounds.at(-1) : off(bounds[ti + 1], -gy);
      const bleedAll = t.type === "splash" || ti === bleedTier;
      const bl = {
        top: bleedAll && ti === 0,
        bottom: bleedAll && ti === tiers.length - 1 && t.type !== "splash",
        sides: bleedAll,
      };
      const quad = (xr0, xr1, xl0, xl1, tl = topLine, bline = botLine) => {
        // xr*: right edge at top/bottom, xl*: left edge (right-to-left geometry before mirroring)
        let pts = [[xl0, at(tl, xl0)], [xr0, at(tl, xr0)], [xr1, at(bline, xr1)], [xl1, at(bline, xl1)]];
        if (!rtl) { const m = pts.map(([x, yy]) => [mirror(x), yy]); pts = [m[1], m[0], m[3], m[2]]; }
        return pts;
      };
      const edgeR = (x) => (bl.sides && x >= X1 - 0.5 ? W + B : x), edgeL = (x) => (bl.sides && x <= X0 + 0.5 ? -B : x);
      const push = (beat, pts, extra = {}) => {
        if (bl.top) pts = pts.map(([x, yy]) => [x, yy <= Y0 + 0.5 ? -B : yy]);
        if (bl.bottom) pts = pts.map(([x, yy]) => [x, yy >= Y1 - 0.5 ? H + B : yy]);
        cells.push({ beat, pts, bleed: bleedAll, ...extra });
      };
      if (t.type === "splash" || (t.type === "row" && t.cells.length === 1)) {
        push(t.cells[0], quad(edgeR(X1), edgeR(X1), edgeL(X0), edgeL(X0)), { splash: t.type === "splash" });
      } else if (t.type === "row") {
        const fr = rowFractions(t.cells, r);
        const action = t.cells.some(tense);
        let xr = X1;
        const divs = [];
        for (let i = 0; i < fr.length - 1; i++) {
          const xd = X1 - LW * fr.slice(0, i + 1).reduce((a, b) => a + b, 0);
          const dx = action ? (r() < 0.5 ? -1 : 1) * (16 + r() * 12) : r() < 0.25 ? (r() < 0.5 ? -1 : 1) * 10 : 0;
          divs.push({ t: xd - dx / 2, b: xd + dx / 2 });
        }
        t.cells.forEach((beat, i) => {
          const R = i === 0 ? { t: xr, b: xr } : { t: divs[i - 1].t - gx / 2, b: divs[i - 1].b - gx / 2 };
          const L = i === t.cells.length - 1 ? { t: X0, b: X0 } : { t: divs[i].t + gx / 2, b: divs[i].b + gx / 2 };
          push(beat, quad(edgeR(R.t), edgeR(R.b), edgeL(L.t), edgeL(L.b)));
        });
      } else {
        // column: a tall panel beside two stacked ones
        const tallFirst = t.tall === "first";
        const tallW = LW * (0.36 + r() * 0.06);
        const xd = tallFirst ? X1 - tallW : X0 + tallW;
        const dx = t.cells.some(tense) ? 14 : 0;
        const div = { t: xd - dx / 2, b: xd + dx / 2 };
        const [tall, s1, s2] = tallFirst ? t.cells : [t.cells[2], t.cells[0], t.cells[1]];
        const mid = at(topLine, X0) + (at(botLine, X0) - at(topLine, X0)) * (0.46 + r() * 0.1);
        const midLine = { yl: mid - gy / 2, yr: mid - gy / 2 };
        const midLow = { yl: mid + gy / 2, yr: mid + gy / 2 };
        const tallPts = tallFirst ? quad(edgeR(X1), edgeR(X1), div.t + gx / 2, div.b + gx / 2) : quad(div.t - gx / 2, div.b - gx / 2, edgeL(X0), edgeL(X0));
        const stack = (ln0, ln1) => (tallFirst ? quad(div.t - gx / 2, div.b - gx / 2, edgeL(X0), edgeL(X0), ln0, ln1) : quad(edgeR(X1), edgeR(X1), div.t + gx / 2, div.b + gx / 2, ln0, ln1));
        if (tallFirst) push(tall, tallPts);
        push(s1, stack(topLine, midLine));
        push(s2, stack(midLow, botLine));
        if (!tallFirst) push(tall, tallPts);
      }
      if (t.inset) {
        const parent = cells.at(-1);
        const bb = bbox(parent.pts);
        const iw = Math.max(124, Math.min(200, bb.w * 0.34)), ih = Math.max(104, Math.min(176, (Math.min(bb.y + bb.h, Y1) - Math.max(bb.y, Y0)) * 0.46));
        const ix = rtl ? Math.max(bb.x, X0) + 16 : Math.min(bb.x + bb.w, X1) - 16 - iw;
        const iy = Math.min(bb.y + bb.h, Y1) - ih + (bl.bottom ? -18 : 8);
        cells.push({ beat: t.inset, pts: [[ix, iy], [ix + iw, iy], [ix + iw, iy + ih], [ix, iy + ih]], inset: true });
      }
    });
    return { cells, splash: !!pg.splash, beats: pg.beats };
  });
}
function bbox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** The upright rectangle inside a panel (and inside the live area), in page space. */
function safeBox(pts, live) {
  const [a, b, c, d] = pts; // TL, TR, BR, BL
  return {
    x0: Math.max(a[0], d[0], live.x0), x1: Math.min(b[0], c[0], live.x1),
    y0: Math.max(a[1], b[1], live.y0), y1: Math.min(c[1], d[1], live.y1),
  };
}

// ------------------------------------------------------------------ panels
function personaCtx(project, opts) {
  const looks = new Map(project.personas.map((p, i) => [p.id, lookOf(p, i)]));
  return { looks, rtl: opts.rtl, fs: opts.fs, name: (id) => project.personas.find((p) => p.id === id)?.name || "?" };
}
// Webtoon-style vertical strip for narrow screens: one panel per row, full width.
const STRIP_H = { establish: 0.64, away: 0.6, reveal: 0.72, action: 0.62, setting: 0.5, two: 0.62, hands: 0.56, close: 0.74 };
export function layoutStrip(beats, width = 380) {
  const m = 12, gap = 14;
  const scenes = [];
  for (const b of beats) {
    if (!scenes.length || scenes.at(-1).sceneId !== b.sceneId) scenes.push({ sceneId: b.sceneId, rows: [], y: m });
    const sc = scenes.at(-1);
    const ph = Math.round((width - 2 * m) * (STRIP_H[b.kind] || 0.6));
    sc.rows.push([{ beat: b, x: m, y: sc.y, w: width - 2 * m, h: ph }]);
    sc.y += ph + gap;
  }
  return scenes.map((s) => ({ ...s, height: s.y - gap + m, width }));
}

function bustAt(ctx, f, id, x, y, scale, { facing = 1, emotion = "neutral", silhouette = false } = {}) {
  const look = ctx.looks.get(id);
  if (!look) return "";
  const flip = facing < 0 ? `translate(${240} 0) scale(-1 1)` : "";
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(3)})"><g transform="${flip}">${bust(look, f, { emotion, silhouette })}</g></g>`;
}
function figureAt(ctx, f, id, x, y, scale, opts = {}) {
  const look = ctx.looks.get(id);
  if (!look) return "";
  const flip = (opts.facing ?? 1) < 0 ? `translate(160 0) scale(-1 1)` : "";
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(3)})"><g transform="${flip}">${figure(look, f, opts)}</g></g>`;
}
function backdrop(beat, w, h, f, seed) {
  const s = beat.setting;
  if (s.startsWith("scenery:")) return `<svg x="0" y="0" width="${w}" height="${h}" viewBox="0 0 800 480" preserveAspectRatio="xMidYMid slice"><g filter="url(#${f.id}-gray)">${scenery(s.slice(8))}</g></svg><rect width="${w}" height="${h}" fill="url(#${f.id}-dots-light)" opacity=".25"/>`;
  if (s === "plain") return `<rect width="${w}" height="${h}" fill="#fff"/>`;
  return setting(s, w, h, f, seed);
}
function moodBackground(beat, w, h, f, seed) {
  const text = beat.text + " " + beat.dialogue.map((d) => d.text).join(" ");
  if (RE.tense.test(text) || RE.shock.test(text)) return `<rect width="${w}" height="${h}" fill="#fff"/>${speedLines(w, h, seed, { angle: -6 })}`;
  if (RE.positive.test(text)) return `<rect width="${w}" height="${h}" fill="#fff"/><rect y="${h * 0.55}" width="${w}" height="${h * 0.45}" fill="url(#${f.id}-dots-light)"/><rect y="${h * 0.55}" width="${w}" height="${h * 0.2}" fill="url(#${f.id}-fade)" transform="rotate(180 ${w / 2} ${h * 0.65})"/>${sparkles(w, h, seed)}`;
  return `<rect width="${w}" height="${h}" fill="#fff"/><rect y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="url(#${f.id}-dots-light)"/>`;
}

/** How far apart (in stage %) two people must stand, up and down, before one counts as in front. */
export const DEPTH_STEP = 15;
/** Who of a and b is nearer the camera on this scene's stage (lower down = nearer), or null when it's not clear. */
export function nearer(scene, a, b) {
  if (!a || !b) return null;
  const ya = scene.placements?.find((v) => v.id === a)?.y, yb = scene.placements?.find((v) => v.id === b)?.y;
  if (typeof ya !== "number" || typeof yb !== "number" || Math.abs(ya - yb) <= DEPTH_STEP) return null;
  return ya > yb ? a : b;
}
/** Of an over-the-shoulder pair, [the one facing us, the one whose shoulder we look over]. */
const shoulderPair = (beat, [a, b], speaker) => {
  if (beat.front && [a, b].includes(beat.front)) return [beat.front === a ? b : a, beat.front];
  return [a, b].includes(speaker) && speaker !== a ? [speaker, a] : [a, b];
};

/**
 * The drawing of one panel. W × H is the whole panel (bleed included); S is the
 * part of it on the page, where people are placed. Returns the art and where each
 * speaker's head is, for balloon tails.
 */
function panelArt(ctx, f, beat, W, H, S, seed) {
  const out = [];
  const heads = {};
  const em = (id) => beat.emotions[id] || "neutral";
  const asp = S.w / S.h;
  const speaker = beat.dialogue[0]?.speakerId;
  if (beat.artwork) {
    out.push(`<image href="${esc(beat.artwork)}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`);
    if (beat.sfx && (beat.kind === "action" || beat.kind === "reveal")) out.push(sfx(beat.sfx, S.x + S.w * 0.5, S.y + S.h * 0.7, Math.min(64, S.h * 0.26), -10));
    // balloon tails aim where faces usually are in each kind of shot
    beat.cast.forEach((id, i) => { heads[id] = { x: S.x + S.w * (beat.cast.length > 1 ? (i ? 0.72 : 0.3) : 0.5), y: S.y + S.h * (beat.kind === "close" ? 0.45 : 0.4) }; });
    return { svg: out.join(""), heads };
  }
  const scenic = beat.kind === "two" && beat.wide && (beat.explicitWide || (S.h > 220 && S.w > 220));
  if (beat.kind === "establish" || beat.kind === "setting" || scenic) {
    out.push(backdrop(beat, W, H, f, seed));
    const ids = beat.kind === "setting" ? [] : beat.cast.slice(0, 3);
    const n = ids.length;
    let sc = (S.h * (asp < 1 ? 0.48 : 0.6)) / 420;
    const span = S.w * (n > 1 ? 0.7 : 0.4);
    if (n && 170 * sc * n > span) sc = span / (170 * n);
    const fh = 420 * sc;
    ids.forEach((id, i) => {
      const cx = S.x + (n === 1 ? S.w * 0.5 : S.w * (0.15 + (0.7 * i) / (n - 1)));
      const top = S.y + S.h - fh - S.h * 0.04;
      out.push(figureAt(ctx, f, id, cx - 80 * sc, top, sc, { emotion: em(id), facing: n > 1 ? (i === 0 ? 1 : -1) : 1 }));
      heads[id] = { x: cx, y: top + 60 * sc };
    });
  } else if (beat.kind === "away") {
    out.push(backdrop({ ...beat, setting: "road" }, W, H, f, seed));
    const sc = (S.h * (asp < 1 ? 0.36 : 0.48)) / 420;
    beat.cast.slice(0, 3).forEach((id, i, all) => {
      const cx = S.x + S.w * 0.5 + (i - (all.length - 1) / 2) * 120 * sc * 1.4;
      out.push(figureAt(ctx, f, id, cx - 80 * sc, S.y + S.h - 420 * sc - S.h * 0.08, sc, { back: true, walk: true, facing: i % 2 ? -1 : 1 }));
    });
  } else if (beat.kind === "hands") {
    out.push(`<rect width="${W}" height="${H}" fill="#fff"/>${focusLines(W, H, seed, { inner: 0.42, dense: 0.6 })}<rect width="${W}" height="${H}" fill="#fff" opacity=".55"/>`);
    const first = ctx.looks.values().next().value;
    const [a, b] = [beat.cast[0], beat.cast[1] || beat.cast[0]];
    out.push(`<g transform="translate(${S.x} ${S.y})">${hands(ctx.looks.get(a) || first, ctx.looks.get(b) || first, f, S.w, S.h)}</g>`);
  } else if (beat.kind === "close") {
    out.push(moodBackground(beat, W, H, f, seed));
    const id = beat.cast[0];
    const silhouette = !!beat.shadow;
    if (asp >= 2.3) {
      // extreme close-up: the eyes across a thin panel
      const sc = Math.min((S.w * 0.72) / 90, S.h / 54);
      const e = em(id) === "menace" ? "angry" : em(id);
      out.push(`<rect width="${W}" height="${H}" fill="url(#${f.id}-dots-light)" opacity=".5"/>`);
      out.push(bustAt(ctx, f, id, S.x + S.w / 2 - 142 * sc, S.y + S.h * 0.56 - 126 * sc, sc, { emotion: e, silhouette }));
      heads[id] = { x: S.x + S.w * 0.5, y: S.y + S.h * 0.9 };
    } else {
      // every other close-up of the same person comes in tighter, from the other side
      const v = (beat.variant || 0) % 2;
      const facing = (beat.dialogue.length ? -1 : 1) * (v ? -1 : 1);
      const tall = asp < 0.82;
      const busy = beat.text && beat.dialogue.length ? 0.8 : 1; // leave the top to the balloon
      const sc = (tall ? Math.min((S.h * 0.84) / 300, (S.w * 1.2) / 240) * (v ? 1.3 : 1) : ((S.h * 1.08) / 300) * (v ? 1.35 : 1)) * busy;
      const shift = beat.dialogue.length ? S.w * 0.12 * (v ? -1 : 1) : 0;
      const x = S.x + (S.w - 240 * sc) / 2 + (tall ? 0 : shift);
      const y = tall ? S.y + S.h - 300 * sc + 6 + (v ? 40 * sc : 0) : S.y + S.h * (busy < 1 ? 0.3 : 0.12) - (v ? 30 * sc : 0);
      out.push(bustAt(ctx, f, id, x, y, sc, { emotion: em(id), facing, silhouette }));
      heads[id] = { x: x + 120 * sc, y: y + 60 * sc };
    }
  } else if (beat.kind === "ots") {
    // over the shoulder: the listener's back large in front, the speaker facing them
    out.push(moodBackground(beat, W, H, f, seed));
    const [sp, ls] = beat.front ? shoulderPair(beat, beat.cast, null) : beat.cast;
    const sb = Math.min((S.h * 1.3) / 300, (S.w * 0.8) / 240);
    const ss = sb * 0.6;
    const sx = S.x + S.w * 0.96 - 240 * ss, sy = S.y + S.h * 0.2;
    out.push(bustAt(ctx, f, sp, sx, sy, ss, { emotion: em(sp), facing: -1 }));
    heads[sp] = { x: sx + 120 * ss, y: sy + 70 * ss };
    if (beat.front) heads[ls] = { x: S.x + S.w * 0.16, y: S.y + S.h * 0.62 };
    const look = ctx.looks.get(ls);
    if (look) out.push(`<g transform="translate(${(S.x - 240 * sb * 0.28).toFixed(1)} ${(S.y + S.h - 300 * sb * 0.78).toFixed(1)}) scale(${sb.toFixed(3)})">${backBust(look, f)}</g>`);
  } else if (beat.kind === "two" || beat.kind === "action") {
    out.push(beat.kind === "action" ? `<rect width="${W}" height="${H}" fill="#fff"/>${speedLines(W, H, seed, { angle: -12 })}` : moodBackground(beat, W, H, f, seed));
    const ids = beat.cast.slice(0, 2);
    const v = beat.kind === "two" ? beat.variant || 0 : 0;
    if (ids.length === 2 && v === 2 && asp >= 0.95) {
      // over the shoulder of the second person
      const [sp, ls] = beat.front ? shoulderPair(beat, ids, speaker) : ids.includes(speaker) ? [speaker, ids.find((x) => x !== speaker)] : ids;
      const sb = Math.min((S.h * 1.3) / 300, (S.w * 0.8) / 240), ss = sb * 0.6;
      const sx = S.x + S.w * 0.96 - 240 * ss, sy = S.y + S.h * 0.2;
      out.push(bustAt(ctx, f, sp, sx, sy, ss, { emotion: em(sp), facing: -1 }));
      heads[sp] = { x: sx + 120 * ss, y: sy + 70 * ss };
      if (beat.front) heads[ls] = { x: S.x + S.w * 0.16, y: S.y + S.h * 0.62 };
      const look = ctx.looks.get(ls);
      if (look) out.push(`<g transform="translate(${(S.x - 240 * sb * 0.28).toFixed(1)} ${(S.y + S.h - 300 * sb * 0.78).toFixed(1)}) scale(${sb.toFixed(3)})">${backBust(look, f)}</g>`);
    } else if (ids.length === 2 && (asp < 0.95 || v === 1)) {
      // depth: one person large in front, the other further back; both run off the bottom edge
      const front = beat.front && ids.includes(beat.front) ? beat.front : ids.includes(speaker) ? speaker : ids[0];
      const back = ids.find((id) => id !== front);
      const tallP = asp < 0.95;
      const s1 = tallP ? Math.min((S.w * 0.92) / 240, (S.h * 0.66) / 300) : Math.min((S.h * 1.2) / 300, (S.w * 0.6) / 240);
      const s2 = s1 * (tallP ? 0.72 : 0.74);
      const fx = S.x + S.w - 240 * s1 - S.w * (tallP ? 0.02 : 0.06), fy = S.y + S.h - 300 * s1 * (tallP ? 0.98 : 0.82);
      const bx = tallP ? S.x + S.w * 0.02 : S.x + S.w * 0.12, by = S.y + S.h - 300 * s2 * (tallP ? 0.94 : 0.86);
      out.push(bustAt(ctx, f, back, bx, by, s2, { emotion: em(back), facing: 1 }));
      out.push(bustAt(ctx, f, front, fx, fy, s1, { emotion: em(front), facing: -1 }));
      heads[back] = { x: bx + 120 * s2, y: by + 60 * s2 };
      heads[front] = { x: fx + 120 * s1, y: fy + 60 * s1 };
    } else {
      // facing each other, close enough to share the frame
      const sc = Math.min((S.h * 1.08) / 300, (S.w * 0.56) / 240);
      const top = S.y + S.h - 300 * sc + S.h * 0.12;
      ids.forEach((id, i) => {
        const x = i === 0 ? S.x + S.w * 0.5 - 240 * sc * 0.92 : S.x + S.w * 0.5 - 240 * sc * 0.08;
        const tilt = beat.kind === "action" ? (i ? 6 : -6) : 0;
        out.push(`<g transform="rotate(${tilt} ${S.x + S.w / 2} ${S.y + S.h / 2})">${bustAt(ctx, f, id, x, top + (i ? S.h * 0.04 : 0), sc, { emotion: em(id), facing: i === 0 ? 1 : -1 })}</g>`);
        heads[id] = { x: x + 120 * sc, y: top + 70 * sc };
      });
    }
    if (beat.kind === "action" && beat.sfx) out.push(sfx(beat.sfx, S.x + S.w * 0.5, S.y + S.h * 0.7, Math.min(58, S.h * 0.24), -8));
  } else if (beat.kind === "reveal") {
    out.push(`<rect width="${W}" height="${H}" fill="#fff"/>${focusLines(W, H, seed, { inner: 0.3 })}`);
    const newcomer = beat.newcomer;
    const others = beat.cast.filter((id) => id !== newcomer);
    const big = Math.min((S.h * 1.12) / 300, (S.w * 0.72) / 240);
    const nx = S.x + S.w - 240 * big - S.w * 0.03;
    if (newcomer) {
      out.push(bustAt(ctx, f, newcomer, nx, S.y + S.h * 0.04, big, { emotion: "menace", facing: -1, silhouette: beat.shadow || RE.tense.test(beat.text) }));
      heads[newcomer] = { x: nx + 120 * big, y: S.y + S.h * 0.25 };
    }
    others.slice(0, 2).forEach((id, i) => {
      const s2 = Math.min((S.h * 0.6) / 300, (S.w * 0.3) / 240);
      const x = S.x + S.w * 0.03 + i * 150 * s2;
      out.push(bustAt(ctx, f, id, x, S.y + S.h - 300 * s2 + 10, s2, { emotion: em(id), facing: 1 }));
      heads[id] = { x: x + 120 * s2, y: S.y + S.h - 300 * s2 + 70 * s2 };
    });
    out.push(sfx(beat.sfx || "!!", S.x + S.w * 0.46, S.y + S.h * 0.62, Math.min(beat.sfx ? 72 : 64, S.h * 0.3), -12));
  }
  return { svg: out.join(""), heads };
}

/** Measure every grouped caption/balloon before fitting, including padding and tails. */
export function groupedLetteringLayout(beat, width, height, fs = { cap: 14, bal: 14, title: 11 }) {
  const blocks = [], pad = 8, usable = Math.max(40, width - pad * 2);
  let y = pad;
  if (beat.sceneTitle) {
    const h = fs.title + 9;
    blocks.push({ kind: "title", text: beat.sceneTitle, x: pad, y, w: usable, h });
    y += h + 8;
  }
  for (const part of beat.segments || [beat]) {
    if (part.text) {
      const probe = caption(part.text, 0, 0, usable, { size: fs.cap, maxLines: Infinity });
      const chars = Math.max(10, Math.floor((usable - 24) / (fs.cap * 0.5)));
      const w = Math.max(probe.w, ...wrap(part.text, chars, Infinity).map(line => line.length * fs.cap * 0.5 + 24));
      blocks.push({ kind: "caption", part, x: pad, y, w, h: probe.h });
      y += probe.h + 8;
    }
    for (const line of part.dialogue) {
      const maxChars = Math.max(4, Math.floor((usable - fs.bal * 2.1) / (fs.bal * 0.68)));
      const probe = balloon(line.text, 0, 0, 0, 0, { size: fs.bal, maxChars, maxLines: Infinity });
      const w = probe.rx * 2, h = probe.ry * 2 + 32;
      blocks.push({ kind: "dialogue", part, line, x: pad, y, w, h, rx: probe.rx, ry: probe.ry, maxChars });
      y += h + 8;
    }
  }
  const contentWidth = Math.max(width, ...blocks.map(block => block.x + block.w + pad));
  const contentHeight = y;
  return { blocks, width: contentWidth, height: contentHeight,
    scale: Math.min(1, width / contentWidth, height / Math.max(1, contentHeight)) };
}

function groupedLetters(ctx, beat, S) {
  const layout = groupedLetteringLayout(beat, S.w, S.h, ctx.fs);
  const editable = (svg, attrs) => svg.replace("<g>", `<g class="m-edit" ${attrs}>`);
  const out = layout.blocks.map(block => {
    const x = ctx.rtl ? layout.width - block.x - block.w : block.x;
    const { y, part, line } = block;
    if (block.kind === "title") return `<g class="m-edit" data-edit="title" data-scene="${esc(beat.sceneId)}"><rect x="${x}" y="${y}" width="${block.w}" height="${block.h}" rx="2" fill="${INK}"/><text x="${x+block.w/2}" y="${y+ctx.fs.title+1.5}" text-anchor="middle" textLength="${Math.max(10,block.w-18)}" lengthAdjust="spacingAndGlyphs" font-family="${FONT}" font-weight="700" font-size="${ctx.fs.title}" fill="#fff">${esc(block.text.toUpperCase())}</text></g>`;
    if (block.kind === "caption") return editable(caption(part.text, x, y, block.w, { size: ctx.fs.cap, maxLines: Infinity }).svg,
      `data-edit="para" data-scene="${esc(beat.sceneId)}" data-index="${part.paraIndex ?? -1}"${part.sentence !== undefined ? ` data-sentence="${part.sentence}"` : ""}`);
    const cx = x + block.rx, cy = y + block.ry;
    const svg = balloon(line.text, cx, cy, cx + (ctx.rtl ? -8 : 8), y + block.ry * 2 + 20,
      { size: ctx.fs.bal, maxChars: block.maxChars, maxLines: Infinity }).svg;
    return editable(svg, line.para !== undefined
      ? `data-edit="para" data-from="speech" data-scene="${esc(beat.sceneId)}" data-index="${line.para}"${line.sentence !== undefined ? ` data-sentence="${line.sentence}"` : ""}`
      : `data-edit="line" data-scene="${esc(beat.sceneId)}" data-index="${line.lineIndex}" data-speaker="${esc(line.speakerId || "")}"`);
  }).join("");
  const x = ctx.rtl ? S.x + S.w - layout.width * layout.scale : S.x;
  return `<g class="m-grouped-lettering" transform="translate(${x} ${S.y}) scale(${layout.scale})">${out}</g>`;
}

/**
 * Lettering for one panel, in the panel's space. Read right to left: the scene's
 * place tag and narration sit in the first corner, balloons follow toward the
 * other side and may break the panel's top edge, as in printed manga.
 */
function panelLetters(ctx, beat, S, heads, { breakFrame = true } = {}) {
  if (beat.segments?.length) return groupedLetters(ctx, beat, S);
  const availableChars = Math.max(10, Math.floor((S.w - 40) / (ctx.fs.cap * 0.5)));
  const longCaption = beat.text && wrap(beat.text, availableChars, Infinity).length > 8;
  const longDialogue = beat.dialogue.some(line => wrap(line.text, 22, Infinity).length > 9);
  // One long sentence can overflow just as a grouped passage can. Preserve the
  // normal short-panel style, but use measured fitting before anything is cut.
  if (longCaption || longDialogue || groupedLetteringLayout(beat, S.w, S.h, ctx.fs).height > S.h)
    return groupedLetters(ctx, beat, S);
  const out = [];
  const pad = 8;
  const fs = ctx.fs;
  const rtl = ctx.rtl;
  const startX = (w) => (rtl ? S.x + S.w - pad - w : S.x + pad);
  let top = S.y + pad;
  let capBox = null;
  if (beat.sceneTitle) {
    const tw = Math.min(S.w - 2 * pad, beat.sceneTitle.length * fs.title * 0.8 + 20);
    const x = startX(tw);
    out.push(`<g class="m-edit" data-edit="title" data-scene="${esc(beat.sceneId)}"><rect x="${x}" y="${top}" width="${tw}" height="${fs.title + 9}" rx="2" fill="${INK}"/><text x="${x + tw / 2}" y="${top + fs.title + 1.5}" text-anchor="middle" textLength="${Math.max(10, tw - 18)}" lengthAdjust="spacingAndGlyphs" font-family="${FONT}" font-weight="700" font-size="${fs.title}" fill="#fff">${esc(beat.sceneTitle.toUpperCase())}</text></g>`);
    capBox = { x0: x, x1: x + tw, y1: top + fs.title + 9 };
    top += fs.title + 14;
  }
  const editable = (svgText, attrs) => svgText.replace("<g>", `<g class="m-edit" ${attrs}>`);
  if (beat.text) {
    let capW = Math.min(S.w - 2 * pad, Math.max(140, Math.min(250, S.w * 0.46)));
    // widen rather than cut: a narration box keeps its whole sentence
    const lineCount = (cw) => wrap(beat.text, Math.max(10, Math.floor((cw - 24) / (fs.cap * 0.5))), 99).length;
    while (lineCount(capW) > 5 && capW < S.w - 2 * pad) capW = Math.min(S.w - 2 * pad, capW + 40);
    const probe = caption(beat.text, 0, 0, capW, { size: fs.cap, maxLines: 8 });
    // a narrow panel that also talks keeps its balloon at the top and the narration at the foot
    const atFoot = beat.dialogue.length && S.w < 260;
    const x = rtl ? S.x + S.w - pad - probe.w : S.x + pad;
    const c = caption(beat.text, x, atFoot ? S.y + S.h - pad - probe.h : top, capW, { size: fs.cap, maxLines: 8 });
    out.push(editable(c.svg, `data-edit="para" data-scene="${esc(beat.sceneId)}" data-index="${beat.paraIndex ?? -1}"${beat.sentence !== undefined ? ` data-sentence="${beat.sentence}"` : ""}`));
    if (!atFoot) capBox = { x0: Math.min(capBox?.x0 ?? x, x), x1: Math.max(capBox?.x1 ?? x + c.w, x + c.w), y1: top + c.h };
  }
  const n = beat.dialogue.length;
  const base = S.w < 200 ? 9 : S.w < 300 ? 11 : 13;
  let prevRight = null, prevBottom = null;
  beat.dialogue.forEach((d, i) => {
    const head = heads[d.speakerId] || { x: S.x + S.w / 2, y: S.y + S.h / 2 };
    // a long line gets a wider balloon rather than a cut one
    let maxChars = base;
    while (wrap(d.text.toUpperCase(), maxChars, 99).length > 6 && maxChars < 22) maxChars += 2;
    const probe = balloon(d.text, 0, 0, 0, 100, { size: fs.bal, maxChars, maxLines: 9 });
    // first balloon toward the reading start, later ones toward the end
    const lane = n > 1 ? (rtl ? 0.74 - (0.46 * i) / (n - 1) : 0.26 + (0.46 * i) / (n - 1)) : (head.x - S.x) / S.w + (head.x < S.x + S.w / 2 ? 0.14 : -0.14);
    let bx = Math.min(S.x + S.w - probe.rx - 4, Math.max(S.x + probe.rx + 4, S.x + S.w * lane));
    let stacked = false;
    if (prevRight !== null) {
      const next = rtl ? Math.min(bx, prevRight - probe.rx - 6) : Math.max(bx, prevRight + probe.rx + 6);
      if (next - probe.rx >= S.x + 2 && next + probe.rx <= S.x + S.w - 2) bx = next;
      else stacked = true; // no room beside the last balloon: go under it
    }
    let by = stacked ? prevBottom + probe.ry + 6 : S.y + probe.ry + (breakFrame ? -10 : 4) + (n > 1 ? i * probe.ry * 0.35 : 0);
    if (capBox && bx + probe.rx > capBox.x0 - 4 && bx - probe.rx < capBox.x1 + 4) by = Math.max(by, capBox.y1 + probe.ry + 6);
    by = Math.min(by, S.y + S.h - probe.ry - 8);
    prevRight = rtl ? bx - probe.rx : bx + probe.rx;
    prevBottom = by + probe.ry;
    out.push(editable(balloon(d.text, bx, by, head.x, head.y, { size: fs.bal, maxChars, maxLines: 9, shout: /!$/.test(d.text) && RE.tense.test(d.text) }).svg, d.para !== undefined ? `data-edit="para" data-from="speech" data-scene="${esc(beat.sceneId)}" data-index="${d.para}"${d.sentence !== undefined ? ` data-sentence="${d.sentence}"` : ""}` : `data-edit="line" data-scene="${esc(beat.sceneId)}" data-index="${d.lineIndex}" data-speaker="${esc(d.speakerId || "")}"`));
  });
  return out.join("");
}

/** A stable key for a panel's content: AI art stays with the panel while its words and people stay the same. */
export function beatKey(b) {
  const src = [b.kind, b.source || b.text || "", b.dialogue.map((d) => `${d.speakerId}:${d.text}`).join("|"), b.cast.join(",")].join("\u0000");
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
function attachArtwork(project, beats, { art = true } = {}) {
  for (const b of beats) {
    const scene = project.scenes.find((s) => s.id === b.sceneId);
    b.key ||= beatKey(b);
    // AI artwork drawn for this panel in the Writing view
    const images = scene?.mangaArt || {};
    const ai = art && (Object.hasOwn(images, b.key) ? images[b.key] : images[beatKey(b)]);
    if (ai && project.assets?.[ai]) { b.artwork = project.assets[ai].data; b.ai = true; continue; }
    // Reuse artwork from an older project for the same passage (not art drawn for
    // text that has since changed: that stays with the old wording).
    const src = (b.source || b.text || "").trim();
    const panel = src && scene?.panels.find((p) => p.artwork && !p.artworkStale && (p.caption || "").trim() === src);
    if (panel && project.assets?.[panel.artwork]) b.artwork = project.assets[panel.artwork].data;
  }
  return beats;
}
const path = (pts) => "M" + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L") + "Z";
/** Draw cells (art clipped to each panel, borders, then all lettering on top). */
function drawCells(ctx, f, cells, prefix, live) {
  const art = [], insets = [], letters = [];
  cells.forEach((c, n) => {
    const cid = `${prefix}-c${n}`;
    const bb = bbox(c.pts);
    const sb = safeBox(c.pts, live);
    const S = { x: sb.x0 - bb.x, y: sb.y0 - bb.y, w: Math.max(40, sb.x1 - sb.x0), h: Math.max(40, sb.y1 - sb.y0) };
    const local = c.pts.map(([x, y]) => [x - bb.x, y - bb.y]);
    const seed = `${c.beat.sceneId}:${c.beat.text}:${n}`;
    const drawn = panelArt(ctx, f, c.beat, bb.w, bb.h, S, seed);
    const g = `<g data-beat="${esc(c.beat.key || "")}" data-scene="${esc(c.beat.sceneId)}" transform="translate(${bb.x.toFixed(1)} ${bb.y.toFixed(1)})"><clipPath id="${cid}"><path d="${path(local)}"/></clipPath>${c.inset ? `<path d="${path(local)}" fill="#fff" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>` : ""}<g clip-path="url(#${cid})">${drawn.svg}</g><path d="${path(local)}" fill="none" stroke="${INK}" stroke-width="${c.inset ? 2.6 : 2.8}" stroke-linejoin="round"/></g>`;
    (c.inset ? insets : art).push(g);
    const lt = panelLetters(ctx, c.beat, S, drawn.heads, { breakFrame: !c.bleed && !c.inset });
    letters.push(`<g transform="translate(${bb.x.toFixed(1)} ${bb.y.toFixed(1)})">${lt}</g>`);
  });
  return art.join("") + insets.join("") + letters.join("");
}

/** The chapter heading on the splash page: chapter label and story title. */
function splashTitle(project, cell, live, rtl) {
  const bb = safeBox(cell.pts, live);
  const title = (project.title || "Untitled story").replace(/^Mangamation\s*[—-]\s*/, "");
  const chapter = (project.subtitle || "Chapter 1").split("·")[0].trim();
  const words = title.split(/\s+/);
  const lines = words.reduce((acc, wd) => { const last = acc.at(-1); if (last && (last + " " + wd).length <= 12) acc[acc.length - 1] = last + " " + wd; else acc.push(wd); return acc; }, []).slice(0, 3);
  const longest = Math.max(...lines.map((l) => l.length));
  const big = Math.min(44, (300 / longest) * 1.3);
  const bw = Math.min(bb.x1 - bb.x0 - 20, longest * big * 0.62 + 34, 340);
  const bh = 34 + lines.length * big * 1.02 + 10;
  const x = rtl ? bb.x0 + 14 : bb.x1 - 14 - bw;
  const y = bb.y1 - bh - 16;
  return `<g><rect x="${x + 5}" y="${y + 5}" width="${bw}" height="${bh}" fill="${INK}" opacity=".25"/><rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="${INK}"/>
<g class="m-edit" data-edit="booktitle"><text x="${x + 16}" y="${y + 24}" font-family="${FONT}" font-weight="700" font-size="13" letter-spacing="3" fill="#fff">${esc(chapter.toUpperCase())}</text></g>
<path d="M${x + 16} ${y + 32}H${x + bw - 16}" stroke="#fff" stroke-width="1.5"/>
${lines.map((l, i) => `<text x="${x + 16}" y="${y + 34 + big * 0.92 + i * big * 1.02}" textLength="${(((bw - 32) * l.length) / longest).toFixed(1)}" lengthAdjust="spacingAndGlyphs" font-family="Impact,'Arial Black',${FONT}" font-size="${big.toFixed(1)}" fill="#fff">${esc(l.toUpperCase())}</text>`).join("")}</g>`;
}

/**
 * Render the chapter as manga.
 * layout "pages": printed-style pages read right to left (or left to right);
 * layout "strip": one panel per row, for phones (webtoon style).
 * Returns SVG strings: one per page, or one per scene for the strip. The array's
 * `scenes` lists, for each page (or strip), the scenes it shows.
 */
export function renderPages(project, { rtl = true, layout = "pages", art = true } = {}) {
  const beats = attachArtwork(project, chapterBeats(project), { art });
  if (layout === "strip") {
    const ctx = personaCtx(project, { rtl, fs: { cap: 14, bal: 13.5, title: 11 } });
    const strips = layoutStrip(beats);
    const out = strips.map((sc, si) => {
      const id = `ms${si}`;
      const f = palette(id);
      const cells = sc.rows.flat().map((c) => ({ beat: c.beat, pts: [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]] }));
      const live = { x0: 0, y0: 0, x1: sc.width, y1: sc.height };
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sc.width} ${sc.height}" role="img" aria-label="Manga strip, scene ${si + 1}"><defs>${toneDefs(id)}</defs><rect width="${sc.width}" height="${sc.height}" fill="#fff"/>${drawCells(ctx, f, cells, id, live)}</svg>`;
    });
    Object.defineProperty(out, "scenes", { value: strips.map((s) => [s.sceneId]) });
    return out;
  }
  const pages = layoutPages(beats, { rtl });
  const ctx = personaCtx(project, { rtl, fs: { cap: 14, bal: 14, title: 11 } });
  const { w: W, h: H, top, bottom, side } = PAGE;
  const live = { x0: side, y0: top, x1: W - side, y1: H - bottom };
  const out = pages.map((page, pi) => {
    const id = `mp${pi}`;
    const f = palette(id);
    // page 1 is a right-hand page in a right-to-left book: folios sit at the outer corner
    const outerRight = (pi % 2 === 0) === rtl;
    const folio = `<text x="${outerRight ? W - side : side}" y="${H - 20}" text-anchor="${outerRight ? "end" : "start"}" font-family="Georgia,serif" font-size="11" fill="#666">${pi + 1}</text>`;
    const endLeft = rtl; // the chapter ends at the reading end of the last page
    const endX = endLeft ? side + (outerRight ? 0 : 26) : W - side - (outerRight ? 26 : 0);
    const end = pi === pages.length - 1 ? `<text x="${endX}" y="${H - 20}" text-anchor="${endLeft ? "start" : "end"}" font-family="Georgia,serif" font-style="italic" font-size="13" fill="${INK}">To be continued…</text>` : "";
    const title = page.splash ? splashTitle(project, page.cells[0], live, rtl) : "";
    const scenes = [...new Set(page.cells.map((c) => c.beat.sceneId))].join(" ");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Manga page ${pi + 1}" data-scenes="${esc(scenes)}"><defs>${toneDefs(id)}</defs><rect width="${W}" height="${H}" fill="#fff"/>${drawCells(ctx, f, page.cells, id, live)}${title}${pi === pages.length - 1 && !page.splash ? end : ""}${pi === 0 ? "" : folio}</svg>`;
  });
  Object.defineProperty(out, "scenes", { value: pages.map((pg) => [...new Set(pg.cells.map((c) => c.beat.sceneId))]) });
  return out;
}
/** The sticky cards of one kind on a scene's board ("note" includes older notes without a kind). */
export function boardCards(scene, kind) {
  const notes = Array.isArray(scene?.board?.notes) ? scene.board.notes : [];
  return notes.filter((n) => (n?.kind || "note") === kind && typeof n.text === "string");
}
/** What each kind of sticky card does for the panels. */
export const CARD_USE = { note: "persona", prop: "persona", outfit: "persona", place: "setting", sfx: "sfx", mood: "private", quote: "private", link: "private" };
const CARD_PREFIX = { note: "", prop: "Prop: ", outfit: "Outfit: " };
/**
 * The notes (their words, with Prop/Outfit marked) and images on a scene's board
 * that are pinned to one persona. Mood, quote, link, place and sound cards never count.
 */
export function pinnedTo(scene, personaId) {
  const mine = (xs) => (Array.isArray(xs) ? xs : []).filter((x) => x?.link?.kind === "persona" && x.link.id === personaId);
  return {
    notes: mine(scene?.board?.notes).filter((n) => CARD_USE[n.kind || "note"] === "persona")
      .map((n) => { const t = String(n.text || "").trim(); return t && CARD_PREFIX[n.kind || "note"] + t; }).filter(Boolean),
    images: mine(scene?.board?.images),
  };
}
/** Place details for the scene's setting: place cards left unpinned or pinned to the Setting card. */
export function placeDetails(scene) {
  return boardCards(scene, "place").filter((n) => !n.link || (n.link.kind === "card" && n.link.id === "background"))
    .map((n) => n.text.trim()).filter(Boolean);
}
/**
 * The picture sent along with an AI panel so its main character keeps their design:
 * an image pinned to that persona on this scene's board first, else the last AI
 * panel before it that shows them. Returns an image data URL, or null.
 */
export function referenceFor(project, plan, item) {
  if (!item?.main) return null;
  const scene = project.scenes.find((s) => s.id === item.sceneId);
  const resolved = resolveSceneReferences(project, scene);
  const design = resolved.characters.find(character => character.personaId === item.main);
  if (design) return design.data;
  if (resolved.assignments.some(image => image.kind === "ambiguous" && image.personaId === item.main)) return null;
  for (const x of plan) {
    if (x.key === item.key && x.sceneId === item.sceneId) break;
    const asset = project.scenes.find((s) => s.id === x.sceneId)?.mangaArt?.[x.key];
    if (asset && x.cast.includes(item.main) && project.assets?.[asset]) return project.assets[asset].data;
  }
  return null;
}

/** What each kind of panel is called, for labels. */
export const PANEL_NAMES = { ...SHOT_LABELS, establish: "Establishing", setting: "Setting", away: "Walking away", action: "Action", reveal: "Reveal", caption: "Caption" };
/**
 * This scene's panels only, each as its own small SVG, drawn exactly as in the
 * manga (the whole chapter is worked out so shot choices match). For the stager.
 */
export function renderScenePanels(project, sceneId, { rtl = true, prefix = "sv" } = {}) {
  const beats = attachArtwork(project, chapterBeats(project)).filter((b) => b.sceneId === sceneId);
  const ctx = personaCtx(project, { rtl, fs: { cap: 14, bal: 13.5, title: 11 } });
  const name = (id) => project.personas.find((p) => p.id === id)?.name || "someone";
  return beats.map((b, i) => {
    const id = `${prefix}${i}`;
    const f = palette(id);
    const w = 356, h = Math.round(w * (STRIP_H[b.kind] || 0.6));
    const cells = [{ beat: b, pts: [[0, 0], [w, 0], [w, h], [0, h]] }];
    const label = `Panel ${i + 1}: ${PANEL_NAMES[b.kind] || b.kind}${b.cast.length ? `, ${b.cast.map(name).join(" and ")}` : ""}`;
    return { key: b.key, kind: b.kind, label, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><defs>${toneDefs(id)}</defs><rect width="${w}" height="${h}" fill="#fff"/>${drawCells(ctx, f, cells, id, { x0: 0, y0: 0, x1: w, y1: h })}</svg>` };
  });
}
function coverCast(project) {
  const villains = villainsOf(project, project.nets.reduce((a, n) => (n.time > (a?.time ?? -1) ? n : a), null));
  const storyCast = [...new Set([...scenesByTime(project).flatMap(scene => scene.cast), ...chapterBeats(project).flatMap(beat => beat.cast)])];
  return [...storyCast.filter(pid => !villains.has(pid)), ...storyCast.filter(pid => villains.has(pid))].slice(0, 4);
}

/** Generated cover art stays beneath editable title/chapter lettering. */
export function renderCover(project, { art = true } = {}) {
  const { w, h } = PAGE;
  const id = "mcover";
  const f = palette(id);
  const ctx = personaCtx(project, { rtl: true, fs: { cap: 16, bal: 15, title: 13 } });
  const villains = villainsOf(project, project.nets.reduce((a, n) => (n.time > (a?.time ?? -1) ? n : a), null));
  const cast = coverCast(project);
  const saved = art && project.assets?.[project.mangaCover]?.data;
  const coverImage = saved && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(saved) ? saved : null;
  const villain = cast.find((pid) => villains.has(pid));
  const heroes = cast.filter((pid) => pid !== villain).slice(0, 3);
  const spots = [
    { x: w * 0.34, y: h * 0.4, s: 1.6, facing: -1 },
    { x: -w * 0.02, y: h * 0.5, s: 1.2, facing: 1 },
    { x: w * 0.6, y: h * 0.56, s: 1.05, facing: -1 },
  ];
  // the villain looms behind; the lead is drawn last, in front
  const ordered = [
    villain ? bustAt(ctx, f, villain, w * 0.5 - 120 * 1.9, h * 0.16, 1.9, { emotion: "menace", silhouette: true }) : "",
    ...heroes.map((pid, i) => bustAt(ctx, f, pid, spots[i].x, spots[i].y, spots[i].s, { emotion: i === 0 ? "determined" : "smile", facing: spots[i].facing })).reverse(),
  ];
  const title = (project.title || "Untitled story").replace(/^Mangamation\s*[—-]\s*/, "");
  const lines = title.length > 16 ? title.split(/\s+/).reduce((acc, word) => { const last = acc.at(-1); if (last && (last + " " + word).length <= 16) acc[acc.length - 1] = last + " " + word; else acc.push(word); return acc; }, []) : [title];
  const big = Math.min(70, 560 / Math.max(...lines.map((l) => l.length)) * 1.45);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cover: ${esc(title)}" data-beat="cover" data-scene=""><defs>${toneDefs(id)}<linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="#d9d9d9"/></linearGradient></defs>
${coverImage ? `<image class="m-generated-cover" href="${esc(coverImage)}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/>` : `
<rect width="${w}" height="${h}" fill="url(#${id}-sky)"/>
<g opacity=".35">${focusLines(w, h, "cover:" + title, { inner: 0.2, dense: 0.8 })}</g>
<rect y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="url(#${id}-dots-light)" opacity=".7"/>
${ordered.join("")}`}
<g class="m-edit" data-edit="storytitle">
<rect width="${w}" height="${30 + lines.length * big * 1.05}" fill="${INK}"/>
${lines.map((l, i) => `<text x="${w / 2}" y="${18 + big * 0.92 + i * big * 1.05}" text-anchor="middle" font-family="Impact,'Arial Black',${FONT}" font-size="${big}" letter-spacing="1" fill="#fff">${esc(l.toUpperCase())}</text>`).join("")}</g>
<g class="m-edit" data-edit="booktitle"><rect x="${w - 210}" y="${42 + lines.length * big * 1.05}" width="190" height="34" fill="#fff" stroke="${INK}" stroke-width="2.5"/><text x="${w - 115}" y="${65 + lines.length * big * 1.05}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="17" fill="${INK}">${esc((project.subtitle || "Chapter 1").split("·")[0].trim().toUpperCase())}</text></g>
<rect y="${h - 46}" width="${w}" height="46" fill="#fff" stroke="${INK}" stroke-width="2"/><text x="20" y="${h - 17}" font-family="${FONT}" font-weight="700" font-size="15" letter-spacing="3" fill="${INK}">MANGAMATION</text><text x="${w - 20}" y="${h - 17}" text-anchor="end" font-family="Georgia,serif" font-size="13" fill="#444">${esc(cast.map(pid => project.personas.find(person => person.id === pid)?.name).filter(Boolean).join(" · "))}</text>
<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" fill="none" stroke="${INK}" stroke-width="3"/></svg>`;
}
export { rng };

// ------------------------------------------------------------------ AI artwork
const PLACES = {
  gate: "an old village street of stone houses that ends in a stone arch gate",
  road: "a country road running through fields toward distant hills",
  forest: "a forest path under tall trees, light falling through the leaves",
  interior: "a quiet room with a window, seen in perspective",
  plain: "a plain background",
  "scenery:station": "a small train station platform",
  "scenery:rooftop": "a rooftop above the town",
  "scenery:city": "a city street",
  "scenery:village": "an old village street of stone houses that ends in a stone arch gate",
  "scenery:forest": "a forest path under tall trees",
};
const FEELING = { neutral: "a calm expression", smile: "a gentle smile", grin: "a wide grin", angry: "an angry glare", shock: "a shocked face", determined: "a determined look", menace: "a cold, menacing smirk", sad: "a sad expression" };
const HAIR = { short: "short spiky hair", bob: "a bob haircut", long: "long straight hair" };
const TONE = { black: "black", white: "silver-white", tone: "mid-grey (screentoned)" };
/**
 * What to draw for each panel with an image model: its key, scene, size and a
 * prompt that keeps every character's design (from the persona definitions).
 */
export function artPlan(project, { rtl = true } = {}) {
  const beats = attachArtwork(project, chapterBeats(project));
  const looks = new Map(project.personas.map((p, i) => [p.id, lookOf(p, i)]));
  const out = [];
  for (const page of layoutPages(beats, { rtl })) {
    for (const c of page.cells) {
      const b = c.beat;
      const bb = bbox(c.pts);
      const asp = bb.w / bb.h;
      const size = asp >= 1.25 ? "1536x1024" : asp <= 0.8 ? "1024x1536" : "1024x1024";
      const name = (id) => project.personas.find((p) => p.id === id)?.name || "someone";
      const names = b.cast.map(name);
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] || "";
      const place = PLACES[b.setting] || PLACES.road;
      const feel = (id) => FEELING[b.emotions[id] || "neutral"];
      const sp = b.dialogue[0]?.speakerId;
      const shot = {
        establish: `Establishing wide shot of ${place}${list ? `, with ${list} in the scene` : ""}.`,
        setting: `Wide shot of ${place}, no people.`,
        away: `Wide shot from behind: ${list || "two travellers"} walking away along ${place}.`,
        hands: `Close-up of two hands reaching for each other${list ? ` (${list})` : ""}, sleeves visible, focus lines behind.`,
        close: `Close-up of ${names[0] || "the character"}: face and shoulders, ${feel(b.cast[0])}${b.shadow ? ", face in deep shadow" : ""}.`,
        two: `${b.explicitWide ? "Wide full-body shot" : "Medium shot"} of ${list} facing each other${b.cast[1] ? `; ${names[0]} with ${feel(b.cast[0])}, ${names[1]} with ${feel(b.cast[1])}` : ""}${b.front ? `; ${name(b.front)} nearer the camera, ${name(b.cast.slice(0, 2).find((id) => id !== b.front))} further back` : ""}.`,
        ots: b.front
          ? (([fc, sh]) => `Over-the-shoulder shot from behind ${name(sh)}, looking at ${name(fc)}, who has ${feel(fc)}.`)(shoulderPair(b, b.cast, null))
          : `Over-the-shoulder shot from behind ${names[1] || "the listener"}, looking at ${names[0] || "the speaker"}, who has ${feel(b.cast[0])}.`,
        action: `Dynamic action shot of ${list}, strong diagonals and speed lines, tilted camera.`,
        reveal: `Dramatic reveal: ${b.newcomer ? name(b.newcomer) : "a stranger"} appears ${b.shadow ? "as a dark silhouette with glinting eyes" : "with a menacing look"}, focus lines; ${b.cast.filter((id) => id !== b.newcomer).map(name).join(" and ") || "the others"} react in shock in the foreground.`,
      }[b.kind] || `Panel showing ${list || place}.`;
      const scene = project.scenes.find((x) => x.id === b.sceneId);
      const people = b.cast.map((id) => {
        const p = project.personas.find((x) => x.id === id);
        const lk = looks.get(id);
        // notes pinned to this persona on the scene's board go along with their definition
        const pinned = pinnedTo(scene, id).notes;
        return p ? `- ${p.name}${p.role ? ` (${p.role})` : ""}: ${(p.description || "").trim()} Look: ${HAIR[lk.hair]}, ${TONE[lk.hairTone]} hair${lk.scarf ? ", a scarf" : ""}${lk.coat ? ", a coat" : ""}${lk.glasses ? ", glasses" : ""}.${pinned.length ? ` In this scene: ${pinned.join(" ")}` : ""}`.replace(/\s+/g, " ") : "";
      }).filter(Boolean);
      const moment = (b.segments || [b]).flatMap(part => [part.text || "", ...part.dialogue.map((d) => `${name(d.speakerId)} says “${d.text}” (do not draw any words).`)]).filter(Boolean).join(" ");
      const prompt = [
        "Black-and-white Japanese manga panel at the quality of a published weekly manga: confident clean ink lines with varied line weight, screentone shading, hatching, solid blacks, expressive anime-style faces.",
        "Draw no text at all: no letters, no speech balloons, no captions, no sound effects, no signature, no panel border; the art fills the whole image edge to edge.",
        `Shot: ${shot}`,
        moment ? `Moment: ${moment}` : b.visualOnly ? `Moment: Silent visual panel ${b.visualIndex} in this scene. Show a quiet staging or environmental detail in continuity; do not repeat action or add dialogue. Scene context: ${(scene.draft || scene.action || scene.notes || "").slice(0, 700)}` : "",
        `Setting: ${place}.${(() => { const d = placeDetails(scene); return d.length ? ` Details: ${d.join(" ").replace(/\s+/g, " ")}` : ""; })()}`,
        people.length ? `Characters (keep these designs exactly the same in every panel):\n${people.join("\n")}` : "",
        `Leave calm space near the top ${rtl ? "right" : "left"} for lettering.`,
      ].filter(Boolean).join("\n");
      out.push({ key: b.key, sceneId: b.sceneId, kind: b.kind, main: b.cast[0] || null, cast: [...b.cast], size, prompt, hasArt: !!b.ai, label: `${project.scenes.find((x) => x.id === b.sceneId)?.title || ""} · ${b.kind === "ots" ? "over the shoulder" : b.kind}${names.length ? ` · ${list}` : ""}` });
    }
  }
  return out;
}

/** The cover is a separate image, never one of a scene's duration-driven panels.
 * Build it last so it can reuse character identities drawn in this same run. */
export function mangaBuildPlan(project, options = { rtl: false }) {
  const panels = artPlan(project, options), scenes = scenesByTime(project);
  if (!scenes.length) return panels;
  const cast = coverCast(project);
  const characters = cast.map(id => project.personas.find(person => person.id === id)).filter(Boolean);
  const first = scenes[0];
  const place = resolveSceneReferences(project, first).setting || first.settingDescription?.trim()
    ? sceneSettingText(project, first) : PLACES[settingFor(first, "")] || PLACES.road;
  const prompt = [
    "A polished black-and-white Japanese manga book cover, portrait composition, confident clean ink, screentone shading, hatching and solid blacks. One continuous illustration, not a page of panels.",
    "Draw no text, letters, logo, captions, balloons, signature or border. Leave calm negative space in the top quarter for the editable book title, and a small quiet area near the bottom.",
    `Book: ${project.title || "Untitled story"}. Chapter: ${project.subtitle || "Chapter 1"}.`,
    characters.length ? `Show only these ${characters.length} story characters in a cohesive cover composition: ${characters.map(person => person.name).join(", ")}. Preserve their identities from attached drawings or story panels.` : "No characters are selected. Make an atmospheric environmental cover with no people.",
    ...characters.map(person => `Character ${person.name}${person.role ? ` (${person.role})` : ""}: ${person.description || "Use the supplied visual reference when available."}`),
    `Opening setting: ${place}.`,
    "Story premise (scene titles and opening sentences, for cover atmosphere rather than literal sequential panels):",
    ...scenes.map(scene => `${scene.title}: ${sentences(scene.draft || scene.action || "")[0] || "A quiet visual scene."}`),
  ].join("\n");
  const data = project.assets?.[project.mangaCover]?.data;
  const sourceContext = JSON.stringify([project.title, project.subtitle, scenes.map(scene => [scene.id, scene.title, scene.cast, scene.draft, scene.action, scene.dialogue, scene.notes, scene.background, scene.settingDescription, scene.deletedPanelKeys])]);
  return [...panels, { sceneId: null, key: "cover", kind: "cover", label: "Book cover", cast, main: cast[0] || null,
    size: "1024x1536", prompt, sourceContext, referenceSceneIds: scenes.map(scene => scene.id),
    hasArt: !!(data && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) }];
}
