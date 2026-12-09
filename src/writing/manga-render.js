// Manga pages for the Writing view. The chapter draft is broken into beats
// (one per paragraph, plus the shots named in a scene's visual note and its
// dialogue); each beat picks a shot from what the text says, and beats are packed
// into pages read right to left. Personas are drawn from their single definition.

import { panelGroups, scenePanelCount } from "./panel-count.js";
import { paceMangaBeat } from "./panel-pacing.js";
import { resolveSceneReferences } from "./scene-references.js";
import { sceneSettingText } from "./scene-board-context.js";
import { assignedCharacterReference } from "./identity-references.js";
import { mangaLetteringEntries } from "./manga-lettering-display.js";
import { visualThoughtLayout, thoughtCloudPath } from "./visual-thought-layout.js";
import { thoughtPositionKey, clampThoughtPlacement } from "./manga-thought-position.js";
import { speechPositionKey } from "./manga-speech-position.js";
import { reflowComicPage } from "./manga-page-layout.js";
import { compactComicPages } from "./manga-compact-layout.js";
import { filledComicPages } from "./manga-filled-layout.js";
import { validBubbleAnchor, normalizeBubblePosition } from "./manga-bubble-anchor.js";
import { imageAspect } from "./image-aspect.js";
import { visualIntent, intentBorder, intentPause, intentDirection } from "./manga-intent.js";
import { isNonhumanPersona, NONHUMAN_FORM, NONHUMAN_LETTERING } from "./character-form.js";
import { activeNet } from "../model.js";
import { scenery } from "../art.js";
import { paragraphs, scenesByTime, sentences } from "./writing-model.js";
import {
  esc, rng, toneDefs, palette, lookOf, bust, backBust, figure, hands, focusLines, speedLines, sparkles, setting, sfx, FONT,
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
      const who = project ? mentionedIn(project, raw) : [];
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
      // Unattributed public-address notices are environmental text, not a
      // line spoken by whichever character happens to stand first on stage.
      const announcement = !m && /^Attention(?:[.!:]|\s+passengers\b)/i.test(l) &&
        /\b(?:service|train|line|station|platform|passengers|doors|delay|interrupted)\b/i.test(l);
      return { speakerId: who?.id || null, text: (m ? m[2] : l).replace(/^["“]|["”]$/g, "").trim(),
        ...(announcement ? { kind: "caption" } : {}) };
    });
}
function mentionedIn(project, text) {
  return project.personas
    .map((p) => ({ id: p.id, at: text.search(new RegExp(`(?<![\\p{L}\\p{N}_])${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, p.name.length === 1 ? "u" : "iu")) }))
    .filter((x) => x.at >= 0)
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
  const named = mentionedIn(project, text);
  const passive = text.match(/(\S+) (?:is|was|gets|got) (\w+ed) by (\S+)/i);
  for (const id of ids) {
    const at = text.toLowerCase().indexOf(name(id).toLowerCase());
    const next = named.filter(other => other !== id).map(other => text.toLowerCase().indexOf(name(other).toLowerCase())).filter(position => position > at);
    const local = named.length ? at < 0 ? "" : text.slice(at, next.length ? Math.min(...next) : undefined) : text;
    let e = "neutral";
    if (/\b(smil\w*|laugh\w*|happy|glad|joy\w*|grin\w*|thank\w*)\b/i.test(local)) e = /laugh|grin/i.test(local) ? "grin" : "smile";
    if (RE.sad.test(local)) e = "sad";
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
const QUOTE = /[“"]([^”"]{1,20000})[”"]/g;
const SAID = "says|said|asks|asked|whispers|whispered|shouts|shouted|calls|called|replies|replied|answers|answered|murmurs|murmured|mutters|muttered|adds|added|cries|cried";
const BARE_SPEECH = "says|said|asks|asked|replies|replied|answers|answered|adds|added";
const THOUGHT = "thinks|thought|wonders|wondered|thinks to (?:himself|herself|themself|themselves)|thought to (?:himself|herself|themself|themselves)";
const SPEAKER = "he|she|they|[\\p{Lu}][\\p{L}\\p{M}\\p{N}’'-]*";
const norm = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function splitSpeech(text) {
  const matches = [...String(text).matchAll(QUOTE)].filter(match => match[1].trim());
  const quotes = matches.map(match => match[1].trim().replace(/,$/, "."));
  if (!quotes.length) return null;
  const tags = matches.map((match, index) => {
    const before = text.slice(index ? matches[index - 1].index + matches[index - 1][0].length : 0, match.index);
    const after = text.slice(match.index + match[0].length, matches[index + 1]?.index ?? text.length);
    // Printed words are evidence or context, never an invented person's voice.
    const explicitlySpokenLiteral = /\b(?:says?|said|whispers?|whispered|shouts?|shouted|replies|replied)\s+(?:the\s+)?(?:password|code|word|words|phrase)\s*[:,]?\s*$/iu.test(before);
    const deniedSpeech = /\b(?:(?:does|did|do|would|could|will)\s+not|doesn['’]t|didn['’]t|don['’]t|wouldn['’]t|couldn['’]t|won['’]t)\s+(?:say|ask|reply|whisper|shout)\b[^.!?“”"]*$/iu.test(before)
      || /^\s*,?\s*(?:he|she|they|[\p{L}’'-]+)\s+(?:(?:(?:does|did|do|would|could|will)\s+not|doesn['’]t|didn['’]t|don['’]t|wouldn['’]t|couldn['’]t|won['’]t)\s+(?:say|ask|reply|whisper|shout)|never\s+(?:says?|said|asks?|asked|replies|replied))\b/iu.test(after);
    const literal = !explicitlySpokenLiteral && (/\b(?:note|letter|envelope|inscription|sign|label|message|screen|projector|monitor|display|page|document|paper|wall|card|plaque|headline|text)\b[^.!?“”"]*\b(?:reads?|says?|said|read|shows?|displays?|displayed|bears?|contains?)\s*[:,]?\s*$/iu.test(before)
      || /\b(?:password|code|inscription|word|words|phrase|message|label)\s*(?:(?:is|was|reads?|says?)\s*)?[:,]?\s*$/iu.test(before)
      || /^\s*[,;]?\s*(?:is|was|were|are)\s+(?:written|printed|engraved|inscribed)\b/iu.test(after));
    if (literal || deniedSpeech) return { kind: "caption", who: null };
    const thoughtSuffix = after.match(new RegExp(`^\\s*,?\\s*(${SPEAKER})\\s+(?:${THOUGHT})\\b`, "iu"));
    const thoughtPrefix = before.match(new RegExp(`\\b(${SPEAKER})\\s+(?:${THOUGHT})\\s*[:,]?\\s*$`, "iu"));
    const explicitSpeechPrefix = before.match(new RegExp(`\\b(${SPEAKER})\\s+(?:${SAID})\\s*[:,]?\\s*$`, "iu"));
    // A complete tag immediately before this quote owns it. A following
    // sentence's "B thinks," must not turn A's already-attributed speech into thought.
    if (thoughtPrefix) return { kind: "thought", who: thoughtPrefix[1] };
    if (explicitSpeechPrefix) return { kind: "dialogue", who: explicitSpeechPrefix[1] };
    if (thoughtSuffix) return { kind: "thought", who: thoughtSuffix[1] };
    const suffix = after.match(new RegExp(`^\\s*,?\\s*(${SPEAKER})\\s+(?:${SAID})\\b`, "iu"));
    const prefix = [...before.matchAll(new RegExp(`\\b(${SPEAKER})\\s+(?:${SAID})\\b`, "giu"))].at(-1);
    return { kind: "dialogue", who: suffix?.[1] || prefix?.[1] || null };
  });
  const speakers = tags.map(tag => tag.who);
  const literalCaption = tags.every(tag => tag.kind === "caption") ? String(text).trim() : null;
  let quoteIndex = 0;
  let rest = text.replace(QUOTE, match => tags[quoteIndex++]?.kind === "caption" ? match : " ");
  // Remove only a bare attribution. Short actions, negation, manner and any
  // following clause are authored facts, regardless of their word count.
  const receiver = "(?:him|her|them|[\\p{Lu}][\\p{L}\\p{M}’'-]*|(?:the|a|an) (?!and\\b|but\\b)[\\p{L}’'-]+(?: (?!and\\b|but\\b)[\\p{L}’'-]+)?)";
  const bareAttribution = `(?:${SPEAKER})\\s+(?:${BARE_SPEECH}|${THOUGHT})\\b(?:\\s+to\\s+${receiver})?`;
  // Removing adjacent quoted sentences can leave "B thinks, A says.".
  // These are two empty tags, not another thought about "A says". Match only
  // complete bare tags; manner, negation and following facts stay untouched.
  const attributionSeparator = `(?:\\s*,\\s*(?:(?:and|then|or)\\s+)?|\\s+(?:and|then|or)\\s+)`;
  rest = rest.replace(new RegExp(`(^|[.;!?]\\s*)\\s*${bareAttribution}(?:${attributionSeparator}${bareAttribution})*(?:\\s*,?\\s*(?:and|then|or))*\\s*,?\\s*(?=[.;!?]|$)`, "gu"), "$1");
  rest = rest.replace(/([.!?])(?:\s*[.,;])+(?=\s|$)/g, "$1");
  rest = rest.replace(/\s+([.,;!?])/g, "$1").replace(/\s+/g, " ").replace(/^[\s.,;:—-]+|[\s,;:—-]+$/g, "").trim();
  if (/^(?:(?:and|then|or|but)\b[\s.,;:!?—-]*)*$/iu.test(rest)) rest = "";
  if (rest && !/[.!?…]$/.test(rest)) rest += ".";
  return { quotes, rest: literalCaption ? "" : rest, who: speakers[0] || null, ...(quotes.length > 1 ? { quoteSpeakers: speakers } : {}),
    ...(tags.some(tag => tag.kind !== "dialogue") ? { quoteKinds: tags.map(tag => tag.kind), ...(literalCaption ? { literalCaption } : {}) } : {}) };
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
  const raw = (who && /^(he|she|his|her|hers|him)$/i.test(who) ? who : (text.replace(QUOTE, " ").match(/\b(she|he|his|her|hers|him)\b/i) || [])[1])?.toLowerCase();
  const pron = raw && (/^(he|his|him)$/.test(raw) ? "he" : "she");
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
export function chapterBeats(project, { includeDeleted = false } = {}) {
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
    const shots = explainShots(scene.notes, sourceProject).filter(shot => shot.understood).map(shot => ({ ...shot, text: shot.text.toLowerCase() }));
    const lines = parseDialogue(scene.dialogue, sourceProject);
    const assigned = new Map();
    // a shot from the visual note goes to the paragraph that shares its words, else in order
    const free = [];
    let shadowNote = false;
    for (const shot of shots) {
      if (!shot.kind) { shadowNote ||= shot.shadow; continue; }
      const words = shot.text.split(/\W+/).filter((w) => w.length > 3 && !/close|shot|then|wide|two/.test(w));
      const i = paras.findIndex((t, k) => !assigned.has(k) && (words.some((w) => t.toLowerCase().includes(w)) || shot.who.some((id) => mentionedIn(sourceProject, t).includes(id))));
      if (i >= 0) assigned.set(i, shot);
      else free.push(shot);
    }
    const sceneBeats = [];
    const usedLines = new Set();
    const quotedLines = [];
    const recent = [];
    let recentSubjects = [];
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
      beat.explicitShot = shot.kind;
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
      // An exact notice may be in both the ordered draft and Dialogue card.
      // Preserve the draft's position and wording without inventing a speaker
      // or appending a duplicate notice after the conversation.
      const announcementLine = lines.findIndex((line, index) => !usedLines.has(index) &&
        line.kind === "caption" && norm(line.text) === norm(para));
      if (announcementLine >= 0) usedLines.add(announcementLine);
      // one panel per sentence: manga shows one moment at a time
      sentences(para).forEach((source, k) => {
        const speech = announcementLine >= 0
          ? { quotes: [], rest: "", literalCaption: source }
          : splitSpeech(source);
        const said = [];
        if (speech) {
          if (speech.literalCaption) said.push({ speakerId: null, text: speech.literalCaption, kind: "caption", source, para: i, sentence: k });
          for (const [quoteIndex, q] of speech.quotes.entries()) {
            const quoteKind = speech.quoteKinds?.[quoteIndex] || "dialogue";
            if (quoteKind === "caption") continue; // kept as complete written context, never a voice
            const candidates = [...new Set([...recent, ...order])];
            const who = speech.quoteSpeakers?.[quoteIndex] ?? speech.who;
            // untagged speech right after the same person spoke in this paragraph is still them
            const carry = !who && !/\b(she|he)\b/i.test(source.replace(QUOTE, " ")) && lastPara === i ? lastSpeaker : null;
            const inferred = who ? resolveSpeaker(sourceProject, who, source, candidates, lastSpeaker)
              : said.at(-1)?.speakerId || carry || resolveSpeaker(sourceProject, null, source, candidates, lastSpeaker);
            const hinted = who || carry || said.length ? inferred : null;
            const matching = lines.map((line, index) => ({ line, index })).filter(({ line, index }) => quoteKind === "dialogue" && line.kind !== "caption" && !usedLines.has(index) &&
              norm(line.text) === norm(q) && (!hinted || !line.speakerId || line.speakerId === hinted));
            // Do not collapse a different speaker or a longer line whose ending
            // may contain a qualifier, consequence or negation.
            const li = matching.length === 1 || hinted ? matching[0]?.index ?? -1 : -1;
            if (li >= 0) usedLines.add(li);
            const speakerId = (li >= 0 && lines[li].speakerId) || inferred;
            said.push({ speakerId, text: q, source, para: i, sentence: k, ...(quoteKind === "thought" ? { kind: "thought" } : {}) });
            if (quoteKind === "dialogue") quotedLines.push({ speakerId, text: q, matched: li >= 0 });
            if (speakerId && quoteKind === "dialogue") { lastSpeaker = speakerId; lastPara = i; }
          }
        }
        if (speech && !speech.rest) {
          // only speech: into the last panel of this paragraph if it shows the speaker and has room, else a talking panel
          const sp = said[0].speakerId;
          const last = sceneBeats.at(-1);
          const host = speech.literalCaption
            ? { ...talkingBeat(null, i, k), kind: "setting", cast: [], source }
            : last && last.paraIndex === i && last.dialogue.length + said.length <= 2 && ["close", "two", "ots", "hands"].includes(last.kind) && (!sp || last.cast.includes(sp) || last.kind === "hands") ? last : dialogueShot(talkingBeat(sp, i, k), k === 0 ? assigned.get(i) : null, sp);
          if (host !== last) sceneBeats.push(host);
          host.dialogue.push(...said);
          const em = emotionsFor(project, source, host.cast, { villains });
          for (const id of host.cast) if (!host.emotions[id] || host.emotions[id] === "neutral") host.emotions[id] = em[id];
          if (sp) { const at = recent.indexOf(sp); if (at >= 0) recent.splice(at, 1); recent.unshift(sp); }
          recentSubjects = [...host.cast];
          return;
        }
        const text = speech ? speech.rest : source;
        let ids = mentionedIn(sourceProject, source.replace(QUOTE, " "));
        for (const d of said) if (d.speakerId && !ids.includes(d.speakerId)) ids.push(d.speakerId);
        if (!ids.length && /^(she|he|his|her|hers|him)\b/i.test(text)) {
          // "She recognizes the red scarf." — the person last spoken of
          const who = resolveSpeaker(sourceProject, null, text, [...new Set([...recent, ...order])], null);
          if (who) ids = [who];
        }
        if (!ids.length && /^(they|their|theirs|them)\b/i.test(text)) ids = [...(recentSubjects.length ? recentSubjects : order)];
        if (ids.length === 1 && /\b(?:helps?|meets?|watches|follows?|thanks?|greets?|tells?|asks?|looks? at|talks? to|speaks? to|reaches? for)\s+(?:him|her|them)\b/i.test(text) && others(ids[0]).length) ids.push(others(ids[0])[0]);
        for (const id of [...ids].reverse()) { const at = recent.indexOf(id); if (at >= 0) recent.splice(at, 1); recent.unshift(id); }
        if (/\b(the two|both|together|each other)\b/i.test(text) && ids.length < 2) ids = [...new Set([...ids, ...(recentSubjects.length > 1 ? recentSubjects : order)])].slice(0, 2);
        if (ids.length) recentSubjects = [...ids];
        const newcomer = ids.find((id) => !seen.has(id) && !cast.includes(id)) || null;
        const first = k === 0;
        const shot = first ? assigned.get(i) || (!assigned.size && free.length && !RE.action.test(text) && !newcomer ? free.shift() : null) : null;
        if (shot?.who?.length) ids = [...new Set([...shot.who, ...ids])];
        let kind;
        if (shot?.kind === "hands" || (!shot && RE.hands.test(text) && ids.length >= 2)) kind = "hands";
        else if (shot?.kind === "wide") kind = "establish";
        else if (shot?.kind === "ots") {
          ids = [...new Set([...ids, ...order])].slice(0, 2);
          kind = ids.length === 2 ? "ots" : "two";
        }
        else if (shot?.kind === "close") kind = "close";
        else if (shot?.kind === "two") kind = "two";
        else if (newcomer && (RE.tense.test(text) || RE.shock.test(text))) kind = "reveal";
        else if (RE.action.test(text) && ids.length >= 2) kind = "action";
        else if (RE.away.test(text) && !RE.tense.test(text)) kind = "away";
        else if (first && i === 0 && beats.length === 0) kind = "establish";
        else if (first && i === 0 && RE.arrive.test(text)) kind = "establish";
        else if (ids.length === 1) kind = "close";
        else if (ids.length >= 2) kind = "two";
        else kind = "setting";
        if (said.length && !shot?.kind && !["hands", "action", "reveal", "away"].includes(kind) && !(first && i === 0 && beats.length === 0)) {
          const sp = said[0].speakerId;
          kind = !talked && sp && others(sp).length ? "two" : "close";
          ids = kind === "two" ? [sp, others(sp)[0]] : [sp || ids[0]].filter(Boolean);
          if (!ids.length) kind = "setting";
        }
        if (said.length) { talked = true; speechCount++; }
        const where = settingFor(scene, text);
        if (kind === "two" && !shot?.kind && first && i === 0 && where !== prevSetting && sceneBeats.length === 0 && beats.length) kind = "establish";
        prevSetting = where;
        const people = (kind === "close" ? ids.slice(0, 1) : ids).filter((id) => project.personas.some((p) => p.id === id));
        const ordered = kind === "reveal" ? [...people.filter((id) => id !== newcomer), newcomer].filter(Boolean) : people.sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
        sceneBeats.push({
          sceneId: scene.id, kind, text, source, paraIndex: i, sentence: k, cast: ordered, newcomer, setting: where,
          emotions: emotionsFor(project, source, ordered, { newcomer, villains }),
          shadow: !!(shot?.shadow || (newcomer && (shadowNote || /shadow/i.test(scene.notes || "")))),
          explicitShot: shot?.kind || null,
          ...(shot?.kind === "ots" ? { noted: true } : {}),
          explicitBack: /\b(from behind|back view|rear view|backs? (?:to|toward) (?:the )?camera)\b/i.test(`${shot?.text || ""} ${scene.notes || ""}`),
          sfx: (SFX.find(([re]) => re.test(text)) || [])[1] || "",
          dialogue: said,
        });
        ids.forEach((id) => seen.add(id));
      });
    });
    // A dialogue-field line can contain several quoted sentences. Collapse it
    // only when the complete line is already present, in order, from that same
    // speaker; a matching opening alone must not hide the remaining words.
    for (const [lineIndex, line] of lines.entries()) {
      if (usedLines.has(lineIndex)) continue;
      const wanted = norm(line.text);
      for (let start = 0; start < quotedLines.length; start++) {
        const first = quotedLines[start];
        if (first.matched || (line.speakerId && first.speakerId !== line.speakerId)) continue;
        let text = "";
        for (let end = start; end < quotedLines.length; end++) {
          const quote = quotedLines[end];
          if (quote.matched || quote.speakerId !== first.speakerId) break;
          text = [text, norm(quote.text)].filter(Boolean).join(" ");
          if (text === wanted) {
            usedLines.add(lineIndex);
            for (let at = start; at <= end; at++) quotedLines[at].matched = true;
            break;
          }
          if (!wanted.startsWith(text + " ")) break;
        }
        if (usedLines.has(lineIndex)) break;
      }
    }
    // leftover shots from the note carry the dialogue (a shot the text already produced is not repeated)
    for (const shot of free) {
      if (sceneBeats.some((b) => b.kind === (shot.kind === "wide" ? "establish" : shot.kind)) && !(shot.kind === "two" && lines.length)) continue;
      const who = shot.who.length ? shot.who : order;
      const pair = [...new Set([...who, ...order])].slice(0, 2);
      // a shot named in the note that fewer than two people can fill becomes a two-shot
      const kind = shot.kind === "hands" ? "hands" : shot.kind === "wide" ? "establish" : shot.kind === "ots" && pair.length < 2 ? "two" : shot.kind;
      sceneBeats.push({ sceneId: scene.id, kind, explicitShot: shot.kind, text: "", cast: shot.kind === "close" ? who.slice(0, 1) : pair, setting: settingFor(scene, ""), emotions: {}, shadow: shot.shadow, sfx: "", dialogue: [], ...(shot.kind === "ots" ? { noted: true } : {}) });
    }
    // Dialogue rows retain authored order when their preferred hosts differ.
    let lastDialogueHost = 0;
    for (const [lineIndex, line] of lines.entries()) {
      if (usedLines.has(lineIndex)) continue; // already said in the draft
      if (line.kind === "caption") {
        sceneBeats.push({ sceneId: scene.id, kind: "setting", text: "", cast: [],
          setting: settingFor(scene, ""), emotions: {}, shadow: false, sfx: "",
          dialogue: [{ speakerId: null, text: line.text, kind: "caption", lineIndex }] });
        lastDialogueHost = sceneBeats.length - 1;
        continue;
      }
      const speaker = line.speakerId && project.personas.some((p) => p.id === line.speakerId) ? line.speakerId : order[0];
      // (an over-the-shoulder panel from the Visual note can carry lines too)
      const talks = (b) => ["two", "close"].includes(b.kind) || (b.kind === "ots" && b.noted);
      let host = sceneBeats.slice(lastDialogueHost).reverse().find((b) => talks(b) && b.cast.includes(speaker) && b.dialogue.length < 2 && !b.text);
      host ||= sceneBeats.slice(lastDialogueHost).reverse().find((b) => talks(b) && b.cast.includes(speaker) && b.dialogue.length < 1);
      if (!host) {
        const other = order.find((id) => id !== speaker);
        host = { sceneId: scene.id, kind: other ? "two" : "close", text: "", cast: other ? order.filter((id) => [speaker, other].includes(id)) : [speaker].filter(Boolean), setting: settingFor(scene, ""), emotions: {}, shadow: false, sfx: "", dialogue: [] };
        sceneBeats.push(host);
      }
      lastDialogueHost = sceneBeats.indexOf(host);
      if (host.kind === "ots" && host.cast[1] === speaker && !host.dialogue.length) host.cast.reverse(); // the speaker faces the camera
      host.dialogue.push({ speakerId: speaker, text: line.text, lineIndex });
      const said = emotionsFor(project, line.text, host.cast, { villains });
      if (said[speaker] !== "neutral" || !host.emotions[speaker]) host.emotions[speaker] = said[speaker] === "neutral" && villains.has(speaker) ? "menace" : said[speaker];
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
    const sceneStart = fitted.length;
    groups.forEach((group, index) => {
      if (group.length === 1) { fitted.push(group[0]); return; }
      if (group.length > 1) {
        const first = group[0];
        const visual = ["reveal", "action", "hands", "ots"].map(kind => group.find(beat => beat.kind === kind)).find(Boolean) || first;
        const visible = visual.kind === "hands" ? visual.cast.slice(0, 2) : [...new Set(group.flatMap(beat => beat.cast))];
        let kind = visual.kind;
        if (visible.length && (kind === "setting" || (kind === "close" && visible.length > 1) || (kind === "ots" && visible.length > 2))) kind = visible.length > 1 ? "two" : "close";
        fitted.push({ ...visual, kind, sceneTitle: first.sceneTitle, segments: group.map(({ sceneTitle, ...beat }) => beat),
          text: group.map(beat => beat.text).filter(Boolean).join(" "),
          source: group.map(beat => beat.source || beat.text || "").join("\n"),
          dialogue: group.flatMap(beat => beat.dialogue),
          cast: visible,
          emotions: Object.assign({}, ...group.map(beat => beat.emotions)) });
        return;
      }
      const previous = fitted.at(-1)?.sceneId === scene.id ? fitted.at(-1) : authored[0];
      fitted.push({ sceneId: scene.id, kind: cast.length > 1 ? "two" : cast.length ? "close" : "setting",
        text: "", source: `Silent visual beat ${index + 1}`, visualOnly: true, visualIndex: index + 1,
        cast: [...cast], setting: settingFor(scene, ""), emotions: { ...(previous?.emotions || {}) },
        dialogue: [], shadow: false, sfx: "", variant: index % 3 });
    });
    const frames = fitted.slice(sceneStart);
    for (const frame of frames) {
      if (frame.kind === "hands") frame.cast = frame.cast.slice(0, 2);
      if (frame.kind === "two" && frame.cast.length > 2) { frame.groupShot = true; frame.faceCoverage = true; }
      for (const id of frame.cast) if (scene.expressions?.[id]) frame.emotions[id] = scene.expressions[id];
    }
    // Keep an authored detail or rear view, but do not make every view of a
    // multi-panel scene faceless unless that framing was explicitly requested.
    const expected = [...new Set(frames.flatMap(frame => frame.cast))];
    if (frames.length > 1 && expected.some(id => !frames.some(frame => visibleFaceIds(frame).includes(id)))) {
      const candidate = [...frames].reverse().find(frame => !frame.explicitBack && !frame.explicitShot);
      if (candidate && expected.length) {
        candidate.cast = expected;
        candidate.kind = expected.length > 2 ? "establish" : expected.length > 1 ? "two" : "close";
        candidate.shadow = false; candidate.faceCoverage = true; candidate.wide = false;
        for (const id of expected) candidate.emotions[id] = scene.expressions?.[id] || candidate.emotions[id] || "neutral";
      }
    }
  }
  for (const beat of fitted) {
    const scene = project.scenes.find(item => item.id === beat.sceneId);
    if (project.mangaPageFit?.version === 1) {
      beat.filledPage = true;
      beat.layoutAspect = project.mangaPageFit.aspects?.[beat.sceneId]?.[beat.key] ||
        (["establish", "setting", "action", "away", "reveal"].includes(beat.kind) ? 1.5 : beat.kind === "close" ? 2 / 3 : 1);
    }
    const front = nearer(scene, beat.cast[0], beat.cast[1]);
    if (front) beat.front = front;
  }
  const occurrences = new Map();
  const deleted = new Map(project.scenes.map(s => [s.id, new Set(s.deletedPanelKeys || [])]));
  const titles = new Map(project.scenes.map(s => [s.id, s.title]));
  const visibleScenes = new Set();
  // Identify the timeline's baseline panels before adding paced children.
  // Unchanged panels and deleted baseline groups retain their exact identities.
  for (const b of fitted) {
    const base = beatKey(b), identity = `${b.sceneId}:${base}`;
    const occurrence = occurrences.get(identity) || 0;
    occurrences.set(identity, occurrence + 1);
    b.key = occurrence ? `${base}x${occurrence.toString(36).padStart(7, "0")}` : base;
  }
  const paced = fitted.flatMap(beat => paceMangaBeat(beat, { personas: project.personas }));
  const intents = new Map(project.scenes.map(scene => [scene.id, visualIntent(scene.notes)?.id]));
  for (const beat of paced) {
    const scene = project.scenes.find(item => item.id === beat.sceneId);
    // Rendering metadata only: panel identities and authored content stay the same.
    if (intents.get(scene.id)) beat.intent = intents.get(scene.id);
    beat.placements = (scene.placements || []).filter(item => beat.cast.includes(item.id)).map(item => ({ ...item }));
    if (scene.mangaBubbleSides?.[beat.key]) beat.bubbleSides = { ...scene.mangaBubbleSides[beat.key] };
    if (scene.mangaThoughtPositions?.[beat.key]) beat.thoughtPositions = Object.fromEntries(
      Object.entries(scene.mangaThoughtPositions[beat.key]).map(([key, position]) => [key, { ...position }]));
    if (scene.mangaSpeechPositions?.[beat.key]) beat.speechPositions = Object.fromEntries(
      Object.entries(scene.mangaSpeechPositions[beat.key]).map(([key, position]) => [key, { ...position }]));
    const thoughtImages = Object.entries(scene.mangaThoughtImages?.[beat.key] || {}).flatMap(([id, assetId]) => {
      const data = project.assets?.[assetId]?.data;
      return beat.cast.includes(id) && /^data:image\/(png|jpeg|webp);base64,/.test(data || "") ? [[id, { assetId, data }]] : [];
    });
    if (thoughtImages.length) beat.thoughtImages = Object.fromEntries(thoughtImages);
    if (Array.isArray(scene.mangaFitOverlays?.[beat.key])) {
      const selected = new Set(scene.mangaFitOverlays[beat.key]);
      const fitted = mangaLetteringEntries(beat, { personas: project.personas }).flatMap((entry, index) => {
        const key = letteringPositionKey({ ...entry, readingIndex: index });
        const position = entry.kind === "dialogue" ? beat.speechPositions?.[key] : beat.thoughtPositions?.[key];
        const visualThought = entry.kind === "thought" && beat.thoughtImages?.[entry.thinkerId || entry.line?.speakerId]?.data;
        return key && selected.has(key) && normalizeBubblePosition(position) && !visualThought ? [key] : [];
      });
      if (fitted.length) beat.fitOverlays = fitted;
    }
    const front = nearer(scene, beat.cast[0], beat.cast[1]);
    if (front) beat.front = front;
    else delete beat.front;
  }
  return paced.filter(b => {
    const hidden = !!(deleted.get(b.sceneId)?.has(b.key) || b.pacingParentKey && deleted.get(b.sceneId)?.has(b.pacingParentKey));
    if (includeDeleted) b.deleted = hidden;
    if (hidden) return includeDeleted;
    if (!visibleScenes.has(b.sceneId)) {
      b.sceneTitle = titles.get(b.sceneId);
      visibleScenes.add(b.sceneId);
    }
    return true;
  });
}

/** Visible count plus the timeline baseline and extra pacing panels. A shared
 * includeDeleted plan can be passed when updating several timeline labels. */
export function scenePacingSummary(project, sceneId = null, { beats = null } = {}) {
  const scenes = project.scenes.filter(scene => sceneId === null || scene.id === sceneId);
  const ids = new Set(scenes.map(scene => scene.id));
  const planned = (beats || chapterBeats(project, { includeDeleted: true })).filter(beat => ids.has(beat.sceneId));
  const baseline = scenes.reduce((sum, scene) => sum + scenePanelCount(scene), 0);
  const deleted = planned.filter(beat => beat.deleted).length;
  return { baseline, panels: planned.length - deleted, extra: Math.max(0, planned.length - baseline), deleted };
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
const tense = (b) => b.intent ? ["tense", "energetic"].includes(b.intent) : b.kind === "action" || b.kind === "reveal" || !!b.sfx || RE.tense.test(b.text || "");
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
export function layoutPages(beats, { rtl = true, personas = [], generatedMode = true } = {}) {
  const { w: W, h: H, top, bottom, side, gx, gy, bleed: B } = PAGE;
  const X0 = side, X1 = W - side, Y0 = top, Y1 = H - bottom, LW = X1 - X0;
  return paginate(beats).flatMap((pg, pi) => {
    const r = rng(`page:${pi}:${pg.beats.map((b) => b.kind).join("")}`);
    const tiers = groupTiers(pg.beats, pg.splash);
    // tier heights
    const wts = tiers.map((t) => tierWeight(t) * Math.max(...t.cells.map(intentPause)) * (0.94 + r() * 0.12));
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
    const live = { x0: X0, y0: Y0, x1: X1, y1: Y1 };
    const crowded = cells.some(cell => {
      const box = safeBox(cell.pts, live);
      return cell.inset || box.y1 - box.y0 + .01 < mangaLetteringMinHeight(cell.beat, box.x1 - box.x0, { personas, rtl, generatedMode });
    });
    const stacked = cells.length > 1 && cells.every(cell => {
      const box = safeBox(cell.pts, live);
      return box.x1 - box.x0 >= LW * .9;
    });
    if (crowded || stacked) {
      const measured = reflowComicPage(pg.beats, {
        page: PAGE, rtl, opening: !!pg.splash,
        measure: (beat, width) => mangaLetteringMinHeight(beat, width, { personas, rtl, generatedMode }),
        lettering: (beat, width, height) => mangaLetteringLanes(beat, width, { personas, rtl, generatedMode, height }).height,
      });
      if (measured) return measured;
    }
    if (!crowded) return [{ cells, splash: !!pg.splash, beats: pg.beats }];
    // A busy page gets fewer, larger frames. Text never falls back to covering
    // the illustration or shrinking the type to squeeze into a small cell.
    const batches = []; let batch = [], used = 0;
    for (const cell of cells) {
      const minimum = Math.max(180, mangaLetteringMinHeight(cell.beat, LW, { personas, rtl, generatedMode }));
      if (batch.length && used + gy + minimum > Y1 - Y0) { batches.push(batch); batch = []; used = 0; }
      batch.push({ beat: cell.beat, minimum }); used += (batch.length > 1 ? gy : 0) + minimum;
    }
    if (batch.length) batches.push(batch);
    return batches.map(rows => {
      const available = Y1 - Y0 - gy * (rows.length - 1), needed = rows.reduce((sum, row) => sum + row.minimum, 0);
      const extra = Math.max(0, available - needed) / rows.length;
      let top = Y0;
      const adapted = rows.map(row => {
        const height = row.minimum + extra, pts = [[X0, top], [X1, top], [X1, top + height], [X0, top + height]];
        top += height + gy; return { beat: row.beat, pts };
      });
      return { cells: adapted, splash: false, beats: rows.map(row => row.beat) };
    });
  });
}
function bbox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// Retain only page geometry, never a previous project's beats or image data.
// A short LRU also reuses the plan after Undo without retaining whole books.
const displayGeometryCache = new Map();
const GEOMETRY_CACHE_ENTRIES = 4, GEOMETRY_CACHE_CHARS = 2_000_000;
let geometryCacheChars = 0;

function displayGeometryKey(beats, options) {
  const { rtl = true, generatedMode = true, personas = [], ...rest } = options;
  return JSON.stringify([{ ...rest, rtl, generatedMode, personas: personas.map(({ id, name }) => [id, name]) }, beats], (key, value) => {
    // Fit uses the captured aspect and overlay membership, not current pixels
    // or bubble coordinates. A newly added/removed visual thought still counts.
    if (["artwork", "ai", "speechPositions", "thoughtPositions"].includes(key)) return undefined;
    if (key === "thoughtImages") return Object.entries(value || {}).map(([id, image]) => [id, !!image?.data]);
    return value;
  });
}

function reuseDisplayGeometry(beats, options, plan) {
  const key = displayGeometryKey(beats, options);
  const cached = displayGeometryCache.get(key);
  if (cached) {
    displayGeometryCache.delete(key);
    displayGeometryCache.set(key, cached);
    // Each caller receives fresh geometry and current beat objects. Rendering
    // therefore sees new artwork, lettering positions and authored content.
    return structuredClone(cached).map(page => ({ ...page,
      beats: page.beats.map(index => beats[index]),
      cells: page.cells.map(cell => ({ ...cell, beat: beats[cell.beat] })) }));
  }
  const pages = plan();
  if (key.length <= GEOMETRY_CACHE_CHARS) {
    const indices = new Map(beats.map((beat, index) => [beat, index]));
    const geometry = pages.map(page => ({ ...page,
      beats: page.beats.map(beat => indices.get(beat)),
      cells: page.cells.map(cell => ({ ...cell, beat: indices.get(cell.beat) })) }));
    while (displayGeometryCache.size && (displayGeometryCache.size >= GEOMETRY_CACHE_ENTRIES || geometryCacheChars + key.length > GEOMETRY_CACHE_CHARS)) {
      const oldest = displayGeometryCache.keys().next().value;
      geometryCacheChars -= oldest.length;
      displayGeometryCache.delete(oldest);
    }
    displayGeometryCache.set(key, structuredClone(geometry));
    geometryCacheChars += key.length;
  }
  return pages;
}

/** Saved pictures determine the reader's frame proportions, independently of
 * the stable geometry used to request new illustrations. Moving lettering has
 * no effect on these page breaks. */
export function layoutDisplayPages(beats, options = {}) {
  const filled = beats.some(beat => beat.filledPage);
  if (!filled && (options.generatedMode === false || !beats.some(beat => imageAspect(beat.artwork))))
    return layoutPages(beats, options);
  const opts = { ...options, generatedMode: true, excludeOverlays: true };
  const planner = filled ? filledComicPages : compactComicPages;
  const plan = () => planner(beats, {
    page: PAGE, rtl: options.rtl ?? true,
    measure: (beat, width) => {
      const count = visualThoughtEntries(beat, opts).length;
      const cloudHeight = count ? Math.max(160, Math.min(300, width * .45), count * 110) : 0;
      const lanes = mangaLetteringLanes(beat, width, opts);
      return Math.max(cloudHeight, lanes.height + 120);
    },
    lettering: (beat, width, height) => mangaLetteringLanes(beat, width, { ...opts, height }).height,
    illustrationWidth: (beat, width) => visualThoughtEntries(beat, opts).length ? width * .54 : width,
  }) || layoutPages(beats, options);
  return filled ? reuseDisplayGeometry(beats, options, plan) : plan();
}

// The generic image-header cache is intentionally small. A book can exceed it,
// so keep the measured ratio with its live asset while that asset is in use.
// Weak keys release closed books; replacing data on the same asset invalidates
// the ratio. Nothing is added to saved projects or their exported beat objects.
const beatArtworkAssets = new WeakMap(), artworkAspects = new WeakMap();
function beatArtworkAspect(beat) {
  const asset = beatArtworkAssets.get(beat);
  if (!asset || asset.data !== beat.artwork) return imageAspect(beat.artwork);
  const cached = artworkAspects.get(asset);
  if (cached?.data === asset.data) return cached.aspect;
  const aspect = imageAspect(asset.data);
  artworkAspects.set(asset, { data: asset.data, aspect });
  return aspect;
}

/** Pixel rectangle produced by SVG's contain/meet fit; anchors follow pixels,
 * not the extra bars around a differently proportioned illustration. */
function fittedPicture(beat, viewport) {
  const aspect = beatArtworkAspect(beat);
  if (!aspect) return null;
  const h = Math.min(viewport.h, viewport.w / aspect), w = h * aspect;
  return { x: viewport.x + (viewport.w - w) / 2, y: viewport.y + (viewport.h - h) / 2, w, h };
}

function placedBubble(bounds, block, position, picture) {
  if (validBubbleAnchor(position?.anchor) && picture?.w > 0 && picture?.h > 0)
    return clampThoughtPlacement(bounds, { ...block,
      x: picture.x + picture.w * position.anchor.x - block.w / 2,
      y: picture.y + picture.h * position.anchor.y - block.h / 2 }, null);
  return position ? clampThoughtPlacement(bounds, block, position)
    : { x: block.x, y: block.y, w: block.w, h: block.h };
}

function thoughtImageBounds(entry) {
  const x = Math.min(entry.x, ...entry.dots.map(dot => dot.x - dot.r - .5));
  const y = Math.min(entry.y, ...entry.dots.map(dot => dot.y - dot.r - .5));
  return { x, y,
    w: Math.max(entry.x + entry.w, ...entry.dots.map(dot => dot.x + dot.r + .5)) - x,
    h: Math.max(entry.y + entry.h, ...entry.dots.map(dot => dot.y + dot.r + .5)) - y };
}

/** Old projects stored travel fractions in the original book frame. Derive an
 * image anchor from that exact frame without rewriting the saved project. New
 * drags save their explicit image anchor and no longer need this compatibility
 * mapping. It also makes the Stager and downloads agree with the book. */
function anchorLegacyBubbles(beats, ctx) {
  const needs = beat => beat.artwork && [beat.speechPositions, beat.thoughtPositions]
    .some(positions => Object.values(positions || {}).some(position => !validBubbleAnchor(position?.anchor)));
  if (!beats.some(needs)) return;
  const live = { x0: PAGE.side, y0: PAGE.top, x1: PAGE.w - PAGE.side, y1: PAGE.h - PAGE.bottom };
  const changes = [];
  // Legacy anchors refer to the original page geometry. Its image proportions
  // do matter, but recomputing that old plan on every bubble drag does not.
  const pages = reuseDisplayGeometry(beats, { layout: "legacy-anchors", rtl: ctx.rtl,
    personas: ctx.personas, generatedMode: ctx.generatedMode, artworkAspects: beats.map(beatArtworkAspect) },
  () => layoutPages(beats, ctx));
  for (const page of pages) for (const cell of page.cells) {
    const beat = cell.beat;
    if (!needs(beat)) continue;
    const bb = bbox(cell.pts), box = safeBox(cell.pts, live);
    const S = { x: box.x0 - bb.x, y: box.y0 - bb.y, w: Math.max(40, box.x1 - box.x0), h: Math.max(40, box.y1 - box.y0) };
    const regions = letteringRegions({ ...ctx, excludeOverlays: false }, beat, S), picture = fittedPicture(beat, regions.picture);
    if (!picture) continue;
    const add = (field, key, block, bounds, pixels) => {
      const position = beat[field]?.[key];
      if (!normalizeBubblePosition(position) || validBubbleAnchor(position.anchor)) return;
      const placed = clampThoughtPlacement(bounds, block, position);
      const anchor = { x: (placed.x + placed.w / 2 - pixels.x) / pixels.w,
        y: (placed.y + placed.h / 2 - pixels.y) / pixels.h };
      if (validBubbleAnchor(anchor)) changes.push({ beat, field, key, position: { ...position, anchor } });
    };
    for (const block of regions.blocks) {
      const field = block.kind === "dialogue" ? "speechPositions" : block.kind === "thought" ? "thoughtPositions" : null;
      if (!field) continue;
      const key = block.kind === "dialogue" ? speechPositionKey(block.readingIndex) : thoughtPositionKey(block.readingIndex);
      add(field, key, block, { x: 0, y: 0, w: S.w, h: S.h }, { ...picture, x: picture.x - S.x, y: picture.y - S.y });
    }
    for (const entry of regions.thoughts) add("thoughtPositions", thoughtPositionKey(entry.readingIndex), thoughtImageBounds(entry), S, picture);
  }
  for (const { beat, field, key, position } of changes) beat[field] = { ...beat[field], [key]: position };
}

/** Capture the compatibility anchors before an explicit page-fit operation.
 * Rendering and this snapshot use the same original frame for old x/y-only
 * positions; newer image-relative anchors pass through unchanged. */
export function captureMangaBubbleAnchors(project) {
  const beats = attachArtwork(project, chapterBeats(project));
  anchorLegacyBubbles(beats, personaCtx(project, { rtl: false, art: true, fs: { cap: 14, bal: 14, title: 11 } }));
  const captured = {};
  for (const scene of project.scenes) {
    const value = {};
    if (scene.mangaSpeechPositions) value.speechPositions = structuredClone(scene.mangaSpeechPositions);
    if (scene.mangaThoughtPositions) value.thoughtPositions = structuredClone(scene.mangaThoughtPositions);
    if (Object.keys(value).length) captured[scene.id] = value;
  }
  for (const beat of beats) for (const field of ["speechPositions", "thoughtPositions"]) {
    if (!beat[field]) continue;
    const scene = captured[beat.sceneId] ??= {};
    (scene[field] ??= {})[beat.key] = structuredClone(beat[field]);
  }
  return captured;
}
/** Freeze source proportions, never a subsequently extended picture ratio. */
export function captureMangaPageAspects(project) {
  const out = {};
  for (const beat of attachArtwork(project, chapterBeats(project))) {
    const scene = project.scenes.find(value => value.id === beat.sceneId);
    const original = project.assets?.[scene?.mangaArtFits?.[beat.key]?.sourceAsset]?.data;
    (out[beat.sceneId] ??= {})[beat.key] = imageAspect(original || beat.artwork) ||
      (["establish", "setting", "action", "away", "reveal"].includes(beat.kind) ? 1.5 : beat.kind === "close" ? 2 / 3 : 1);
  }
  return out;
}

/** One set of protected text/art rectangles for preview, export and builds. */
export function mangaPageFrames(project, { rtl = false } = {}) {
  const beats = attachArtwork(project, chapterBeats(project)).map(({ speechPositions, thoughtPositions, ...beat }) => beat);
  const ctx = personaCtx(project, { rtl, art: true, fs: { cap: 14, bal: 14, title: 11 } });
  return framesFromPages(layoutDisplayPages(beats, { rtl, personas: project.personas }), ctx);
}
function framesFromPages(pages, ctx) {
  return pages.flatMap((page, index) => page.cells.map(cell => {
    const { speechPositions, thoughtPositions, ...beat } = cell.beat;
    const box = bbox(cell.pts), region = letteringRegions(ctx, beat, { x: 0, y: 0, w: box.w, h: box.h }).art;
    return { sceneId: cell.beat.sceneId, key: cell.beat.key, page: index, x: box.x, y: box.y, w: box.w, h: box.h,
      art: region, aspect: region.w / region.h };
  }));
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
  return { looks, personas: project.personas, rtl: opts.rtl, fs: opts.fs, generatedMode: opts.art !== false, name: (id) => project.personas.find((p) => p.id === id)?.name || "?" };
}
// Webtoon-style vertical strip for narrow screens: one panel per row, full width.
const STRIP_H = { establish: 0.64, away: 0.6, reveal: 0.72, action: 0.62, setting: 0.5, two: 0.62, hands: 0.56, close: 0.74 };
export function layoutStrip(beats, width = 380, { personas = [], rtl = false, generatedMode = true } = {}) {
  const m = 12, gap = 14;
  const scenes = [];
  for (const b of beats) {
    if (!scenes.length || scenes.at(-1).sceneId !== b.sceneId) scenes.push({ sceneId: b.sceneId, rows: [], y: m });
    const sc = scenes.at(-1);
    const ph = Math.max(Math.round((width - 2 * m) * (STRIP_H[b.kind] || 0.6)), mangaLetteringMinHeight(b, width - 2 * m, { personas, rtl, generatedMode }));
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
  if (["quiet", "dreamlike"].includes(beat.intent)) return `<rect width="${w}" height="${h}" fill="#fff"/><rect y="${h * .75}" width="${w}" height="${h * .25}" fill="url(#${f.id}-dots-light)" opacity=".5"/>`;
  if (beat.intent === "gentle") return `<rect width="${w}" height="${h}" fill="#fff"/><rect y="${h * .6}" width="${w}" height="${h * .4}" fill="url(#${f.id}-dots-light)" opacity=".6"/>`;
  if (["tense", "energetic"].includes(beat.intent)) return `<rect width="${w}" height="${h}" fill="#fff"/>${speedLines(w, h, seed, { angle: beat.intent === "energetic" ? -12 : 0 })}`;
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

/** Intended screen positions for generated art, not detected face locations. */
export function intendedCharacterAnchors(beat) {
  const xs = beat.cast.map(id => beat.placements?.find(item => item.id === id)?.x).filter(Number.isFinite);
  const left = Math.min(...xs), right = Math.max(...xs);
  return Object.fromEntries(beat.cast.map((id, index, cast) => {
    const placement = beat.placements?.find(item => item.id === id);
    // A camera reframes the staged cast. Relative left/right order remains
    // useful even when both people stood in the left half of the Stager.
    const automatic = cast.length === 1 ? .5 : Number.isFinite(placement?.x) && right > left
      ? .25 + .5 * (placement.x - left) / (right - left)
      : .25 + .5 * index / Math.max(1, cast.length - 1);
    const x = ({ left: .25, center: .5, right: .75 })[beat.bubbleSides?.[id]] ?? automatic;
    return [id, { x, y: beat.kind === "close" ? .45 : .4 }];
  }));
}

/** Drawings use their real figure geometry; generated art uses intended staging. */
export function letteringCharacterHeads(beat, width, height, { generatedMode = true } = {}) {
  if (generatedMode) return Object.fromEntries(Object.entries(intendedCharacterAnchors(beat))
    .map(([id, point]) => [id, { x: point.x * width, y: point.y * height }]));
  return panelArt({ generatedMode: false, looks: new Map() }, null, { ...beat, artwork: null }, width, height,
    { x: 0, y: 0, w: width, h: height }, "", true).heads;
}

/**
 * The drawing of one panel. W × H is the whole panel (bleed included); S is the
 * part of it on the page, where people are placed. Returns the art and where each
 * speaker's head is, for balloon tails.
 */
function panelArt(ctx, f, beat, W, H, S, seed, measureOnly = false) {
  const out = [];
  const heads = {};
  const em = (id) => beat.emotions[id] || "neutral";
  const asp = S.w / S.h;
  const speaker = beat.dialogue[0]?.speakerId;
  if (beat.artwork) {
    if (!measureOnly) out.push(`<rect width="${W}" height="${H}" fill="#f5f4f0"/><image class="m-generated-panel" href="${esc(beat.artwork)}" x="${S.x}" y="${S.y}" width="${S.w}" height="${S.h}" preserveAspectRatio="xMidYMid meet"/>`);
    if (beat.sfx && (beat.kind === "action" || beat.kind === "reveal")) if (!measureOnly) out.push(sfx(beat.sfx, S.x + S.w * 0.5, S.y + S.h * 0.7, Math.min(64, S.h * 0.26), -10));
    for (const [id, point] of Object.entries(intendedCharacterAnchors(beat)))
      heads[id] = { x: S.x + S.w * point.x, y: S.y + S.h * point.y };
    return { svg: out.join(""), heads };
  }
  if (ctx.generatedMode) {
    for (const [id, point] of Object.entries(intendedCharacterAnchors(beat)))
      heads[id] = { x: S.x + S.w * point.x, y: S.y + S.h * point.y };
    const font = Math.max(9, Math.min(18, S.w / 12, S.h / 7));
    return { svg: `<g class="m-art-pending" aria-label="Panel not generated. Use Build manga."><rect width="${W}" height="${H}" fill="#f5f4f0"/><text x="${S.x + S.w / 2}" y="${S.y + S.h / 2}" text-anchor="middle" font-family="${FONT}" font-size="${font}" fill="#777b76">Not generated</text><text x="${S.x + S.w / 2}" y="${S.y + S.h / 2 + font * 1.5}" text-anchor="middle" font-family="${FONT}" font-size="${font * .78}" fill="#888d87">Build manga</text></g>`, heads };
  }
  const scenic = beat.kind === "two" && (beat.cast.length > 2 || beat.wide && (beat.explicitWide || (S.h > 220 && S.w > 220)));
  if (beat.kind === "establish" || beat.kind === "setting" || scenic) {
    if (!measureOnly) out.push(backdrop(beat, W, H, f, seed));
    const ids = beat.kind === "setting" ? [] : beat.cast;
    const n = ids.length;
    let sc = (S.h * (asp < 1 ? 0.48 : 0.6)) / 420;
    const span = S.w * (n > 1 ? 0.7 : 0.4);
    if (n && 170 * sc * n > span) sc = span / (170 * n);
    const fh = 420 * sc;
    ids.forEach((id, i) => {
      const cx = S.x + (n === 1 ? S.w * 0.5 : S.w * (0.15 + (0.7 * i) / (n - 1)));
      const top = S.y + S.h - fh - S.h * 0.04;
      if (!measureOnly) out.push(figureAt(ctx, f, id, cx - 80 * sc, top, sc, { emotion: em(id), facing: n > 1 ? (i === 0 ? 1 : -1) : 1 }));
      heads[id] = { x: cx, y: top + 60 * sc };
    });
  } else if (beat.kind === "away") {
    if (!measureOnly) out.push(backdrop(beat, W, H, f, seed));
    const sc = (S.h * (asp < 1 ? 0.36 : 0.48)) / 420;
    beat.cast.slice(0, 3).forEach((id, i, all) => {
      const cx = S.x + S.w * 0.5 + (i - (all.length - 1) / 2) * 120 * sc * 1.4;
      if (!measureOnly) out.push(figureAt(ctx, f, id, cx - 80 * sc, S.y + S.h - 420 * sc - S.h * 0.08, sc, { back: true, walk: true, facing: i % 2 ? -1 : 1 }));
    });
  } else if (beat.kind === "hands") {
    if (!measureOnly) out.push(`<rect width="${W}" height="${H}" fill="#fff"/>${focusLines(W, H, seed, { inner: 0.42, dense: 0.6 })}<rect width="${W}" height="${H}" fill="#fff" opacity=".55"/>`);
    const first = ctx.looks.values().next().value;
    const [a, b] = [beat.cast[0], beat.cast[1] || beat.cast[0]];
    if (!measureOnly) out.push(`<g transform="translate(${S.x} ${S.y})">${hands(ctx.looks.get(a) || first, ctx.looks.get(b) || first, f, S.w, S.h)}</g>`);
  } else if (beat.kind === "close") {
    if (!measureOnly) out.push(moodBackground(beat, W, H, f, seed));
    const id = beat.cast[0];
    const silhouette = !!beat.shadow;
    if (asp >= 2.3) {
      // extreme close-up: the eyes across a thin panel
      const sc = Math.min((S.w * 0.72) / 90, S.h / 54);
      const e = em(id) === "menace" ? "angry" : em(id);
      if (!measureOnly) out.push(`<rect width="${W}" height="${H}" fill="url(#${f.id}-dots-light)" opacity=".5"/>`);
      if (!measureOnly) out.push(bustAt(ctx, f, id, S.x + S.w / 2 - 142 * sc, S.y + S.h * 0.56 - 126 * sc, sc, { emotion: e, silhouette }));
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
      if (!measureOnly) out.push(bustAt(ctx, f, id, x, y, sc, { emotion: em(id), facing, silhouette }));
      heads[id] = { x: x + 120 * sc, y: y + 60 * sc };
    }
  } else if (beat.kind === "ots") {
    // over the shoulder: the listener's back large in front, the speaker facing them
    if (!measureOnly) out.push(moodBackground(beat, W, H, f, seed));
    const [sp, ls] = beat.front ? shoulderPair(beat, beat.cast, null) : beat.cast;
    const sb = Math.min((S.h * 1.3) / 300, (S.w * 0.8) / 240);
    const ss = sb * 0.6;
    const sx = S.x + S.w * 0.96 - 240 * ss, sy = S.y + S.h * 0.2;
    if (!measureOnly) out.push(bustAt(ctx, f, sp, sx, sy, ss, { emotion: em(sp), facing: -1 }));
    heads[sp] = { x: sx + 120 * ss, y: sy + 70 * ss };
    if (beat.front) heads[ls] = { x: S.x + S.w * 0.16, y: S.y + S.h * 0.62 };
    const look = ctx.looks.get(ls);
    if (look) if (!measureOnly) out.push(`<g transform="translate(${(S.x - 240 * sb * 0.28).toFixed(1)} ${(S.y + S.h - 300 * sb * 0.78).toFixed(1)}) scale(${sb.toFixed(3)})">${backBust(look, f)}</g>`);
  } else if (beat.kind === "two" || beat.kind === "action") {
    if (!measureOnly) out.push(beat.kind === "action" ? `<rect width="${W}" height="${H}" fill="#fff"/>${speedLines(W, H, seed, { angle: -12 })}` : moodBackground(beat, W, H, f, seed));
    const ids = beat.cast.slice(0, 2);
    const v = beat.kind === "two" ? beat.variant || 0 : 0;
    if (ids.length === 2 && v === 2 && asp >= 0.95) {
      // over the shoulder of the second person
      const [sp, ls] = beat.front ? shoulderPair(beat, ids, speaker) : ids.includes(speaker) ? [speaker, ids.find((x) => x !== speaker)] : ids;
      const sb = Math.min((S.h * 1.3) / 300, (S.w * 0.8) / 240), ss = sb * 0.6;
      const sx = S.x + S.w * 0.96 - 240 * ss, sy = S.y + S.h * 0.2;
      if (!measureOnly) out.push(bustAt(ctx, f, sp, sx, sy, ss, { emotion: em(sp), facing: -1 }));
      heads[sp] = { x: sx + 120 * ss, y: sy + 70 * ss };
      if (beat.front) heads[ls] = { x: S.x + S.w * 0.16, y: S.y + S.h * 0.62 };
      const look = ctx.looks.get(ls);
      if (look) if (!measureOnly) out.push(`<g transform="translate(${(S.x - 240 * sb * 0.28).toFixed(1)} ${(S.y + S.h - 300 * sb * 0.78).toFixed(1)}) scale(${sb.toFixed(3)})">${backBust(look, f)}</g>`);
    } else if (ids.length === 2 && (asp < 0.95 || v === 1)) {
      // depth: one person large in front, the other further back; both run off the bottom edge
      const front = beat.front && ids.includes(beat.front) ? beat.front : ids.includes(speaker) ? speaker : ids[0];
      const back = ids.find((id) => id !== front);
      const tallP = asp < 0.95;
      const s1 = tallP ? Math.min((S.w * 0.92) / 240, (S.h * 0.66) / 300) : Math.min((S.h * 1.2) / 300, (S.w * 0.6) / 240);
      const s2 = s1 * (tallP ? 0.72 : 0.74);
      const fx = S.x + S.w - 240 * s1 - S.w * (tallP ? 0.02 : 0.06), fy = S.y + S.h - 300 * s1 * (tallP ? 0.98 : 0.82);
      const bx = tallP ? S.x + S.w * 0.02 : S.x + S.w * 0.12, by = S.y + S.h - 300 * s2 * (tallP ? 0.94 : 0.86);
      if (!measureOnly) out.push(bustAt(ctx, f, back, bx, by, s2, { emotion: em(back), facing: 1 }));
      if (!measureOnly) out.push(bustAt(ctx, f, front, fx, fy, s1, { emotion: em(front), facing: -1 }));
      heads[back] = { x: bx + 120 * s2, y: by + 60 * s2 };
      heads[front] = { x: fx + 120 * s1, y: fy + 60 * s1 };
    } else {
      // facing each other, close enough to share the frame
      const sc = Math.min((S.h * 1.08) / 300, (S.w * 0.56) / 240);
      const top = S.y + S.h - 300 * sc + S.h * 0.12;
      ids.forEach((id, i) => {
        const x = i === 0 ? S.x + S.w * 0.5 - 240 * sc * 0.92 : S.x + S.w * 0.5 - 240 * sc * 0.08;
        const tilt = beat.kind === "action" ? (i ? 6 : -6) : 0;
        if (!measureOnly) out.push(`<g transform="rotate(${tilt} ${S.x + S.w / 2} ${S.y + S.h / 2})">${bustAt(ctx, f, id, x, top + (i ? S.h * 0.04 : 0), sc, { emotion: em(id), facing: i === 0 ? 1 : -1 })}</g>`);
        heads[id] = { x: x + 120 * sc, y: top + 70 * sc };
      });
    }
    if (beat.kind === "action" && beat.sfx) if (!measureOnly) out.push(sfx(beat.sfx, S.x + S.w * 0.5, S.y + S.h * 0.7, Math.min(58, S.h * 0.24), -8));
  } else if (beat.kind === "reveal") {
    if (!measureOnly) out.push(`<rect width="${W}" height="${H}" fill="#fff"/>${focusLines(W, H, seed, { inner: 0.3 })}`);
    const newcomer = beat.newcomer;
    const others = beat.cast.filter((id) => id !== newcomer);
    const big = Math.min((S.h * 1.12) / 300, (S.w * 0.72) / 240);
    const nx = S.x + S.w - 240 * big - S.w * 0.03;
    if (newcomer) {
      if (!measureOnly) out.push(bustAt(ctx, f, newcomer, nx, S.y + S.h * 0.04, big, { emotion: "menace", facing: -1, silhouette: beat.shadow || RE.tense.test(beat.text) }));
      heads[newcomer] = { x: nx + 120 * big, y: S.y + S.h * 0.25 };
    }
    others.slice(0, 2).forEach((id, i) => {
      const s2 = Math.min((S.h * 0.6) / 300, (S.w * 0.3) / 240);
      const x = S.x + S.w * 0.03 + i * 150 * s2;
      if (!measureOnly) out.push(bustAt(ctx, f, id, x, S.y + S.h - 300 * s2 + 10, s2, { emotion: em(id), facing: 1 }));
      heads[id] = { x: x + 120 * s2, y: S.y + S.h - 300 * s2 + 70 * s2 };
    });
    if (!measureOnly) out.push(sfx(beat.sfx || "!!", S.x + S.w * 0.46, S.y + S.h * 0.62, Math.min(beat.sfx ? 72 : 64, S.h * 0.3), -12));
  }
  return { svg: out.join(""), heads };
}

/** Conservative advances choose line breaks; explicit SVG textLength then
 * makes the actual fallback-font glyph width obey that same plan. */
const letteringAdvance = (text, size) => [...String(text)].reduce((sum, char) => sum +
  (/\s/u.test(char) ? .34 : /[ilI1.,'’!:;|]/u.test(char) ? .34 : /[MW@%]/u.test(char) ? 1.04 : /[A-Z0-9]/u.test(char) ? .76 : /[\u2e80-\uffff]/u.test(char) ? 1.05 : .63) * size, 0);

/** Wrap complete text, splitting an unbroken word rather than dropping its end. */
export function boundedLetteringLines(text, width, size) {
  const lines = [], limit = Math.max(1, width), words = String(text || "").trim().split(/\s+/u).filter(Boolean);
  let line = "";
  for (const word of words) {
    if (line && letteringAdvance(line + " " + word, size) <= limit) { line += " " + word; continue; }
    if (line) { lines.push(line); line = ""; }
    let fragment = "";
    for (const char of [...word]) {
      if (fragment && letteringAdvance(fragment + char, size) > limit) { lines.push(fragment); fragment = ""; }
      fragment += char;
    }
    line = fragment;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function letteringBlock(kind, text, maxWidth, size, extra = {}) {
  const dialogue = kind === "dialogue" || kind === "thought", padding = dialogue ? 10 : 7, lineHeight = size * 1.6;
  const tailMargin = dialogue ? 8 : 0, bodyLimit = Math.max(4, maxWidth - tailMargin * 2);
  // Straight usable sides give speech room without the huge empty corners of
  // an ellipse. Padding includes the rounded corners and complete glyph height.
  const textLimit = Math.max(1, bodyLimit - padding * 2);
  const content = dialogue || kind === "title" ? String(text).toUpperCase() : String(text);
  const lines = boundedLetteringLines(content, textLimit, size);
  const lengths = lines.map(line => Math.min(textLimit, letteringAdvance(line, size)));
  const textWidth = Math.max(1, ...lengths), textHeight = lines.length * lineHeight;
  const bodyW = Math.min(bodyLimit, textWidth + padding * 2), bodyH = textHeight + padding * 2;
  return { kind, text: content, lines, lengths, size, lineHeight, bodyW, bodyH, padding, tailMargin,
    w: bodyW + tailMargin * 2, h: bodyH + tailMargin * 2, ...extra };
}

export function visualThoughtEntries(beat, options = {}) {
  return mangaLetteringEntries(beat, options).flatMap((entry, readingIndex) => {
    const thinkerId = entry.thinkerId || entry.line?.speakerId;
    const image = entry.kind === "thought" && beat.thoughtImages?.[thinkerId];
    return image?.data ? [{ ...entry, thinkerId, readingIndex, image }] : [];
  });
}

function letteringBlocks(beat, width, fs, fraction = 1, options = {}) {
  const available = Math.max(4, width - 16), maximum = Math.min(available, Math.max(120, available * fraction));
  return mangaLetteringEntries(beat, options).flatMap((entry, readingIndex) => {
    if (entry.kind === "thought" && beat.thoughtImages?.[entry.thinkerId || entry.line?.speakerId]?.data) return [];
    return [letteringBlock(entry.kind, entry.text, maximum,
      entry.kind === "caption" ? fs.cap : fs.bal, { part: entry.part, line: entry.line, sourceText: entry.sourceText, thinkerId: entry.thinkerId, readingIndex })];
  });
}

function letteringPositionKey(block) {
  return block.kind === "dialogue" ? speechPositionKey(block.readingIndex)
    : block.kind === "thought" ? thoughtPositionKey(block.readingIndex) : null;
}

/** Measured, external lettering lanes. Type is never scaled: pacing/page layout
 * supplies enough height to keep at least 70% of every frame for illustration. */
export function mangaLetteringLanes(beat, width, { personas = [], fs = { cap: 14, bal: 14, title: 11 }, rtl = false, generatedMode = true, height = null, excludeOverlays = false } = {}) {
  const fitted = new Set(excludeOverlays ? beat.fitOverlays || [] : []);
  const allBlocks = letteringBlocks(beat, width, fs, 1, { personas });
  const overlays = allBlocks.filter(block => fitted.has(letteringPositionKey(block)))
    .map(block => ({ ...block, x: 8, y: 4 }));
  const blocks = allBlocks.filter(block => !fitted.has(letteringPositionKey(block))), gap = 8, pad = 8;
  const pack = (selected, heads = null) => {
    let cursor = rtl ? width - pad : pad, y = 4, rowHeight = 0;
    const placed = [];
    for (const block of selected) {
      const head = heads?.[block.thinkerId || block.line?.speakerId];
      const aligned = Number.isFinite(head?.x) ? Math.max(pad, Math.min(width - pad - block.w, head.x - block.w / 2)) : null;
      let x = aligned ?? (rtl ? cursor - block.w : cursor);
      // Source order is immutable. A reply on the opposite side starts a new
      // row instead of crossing an earlier balloon or swapping the exchange.
      if (rowHeight && (rtl ? x + block.w > cursor : x < cursor) || x < pad || x + block.w > width - pad) {
        y += rowHeight ? rowHeight + gap : 0; rowHeight = 0;
        cursor = rtl ? width - pad : pad;
        x = aligned ?? (rtl ? cursor - block.w : cursor);
      }
      placed.push({ ...block, x, y });
      cursor = rtl ? x - gap : x + block.w + gap;
      rowHeight = Math.max(rowHeight, block.h);
    }
    return { blocks: placed, height: placed.length ? y + rowHeight + 4 : 0 };
  };
  const images = visualThoughtEntries(beat, { personas }), firstImage = images[0]?.readingIndex;
  // With a visual thought in the middle, earlier words stay above it and later
  // words below. Pacing limits a panel to two entries, so no exchange is reordered.
  const isTop = block => images.length ? block.readingIndex < firstImage : block.kind === "caption";
  let top = pack(blocks.filter(isTop));
  const spoken = blocks.filter(block => !isTop(block));
  let bottom = { blocks: [], height: 0 }, reserved = 0;
  // Figure positions can change with the remaining illustration height. Reserve
  // monotonically, then measure again with the exact rectangle that will draw.
  for (let pass = 0; pass <= spoken.length + 1; pass++) {
    const artHeight = Math.max(1, (height ?? width) - top.height - reserved);
    const thinkerX = images.length ? intendedCharacterAnchors(beat)[images[0].thinkerId]?.x : .5;
    const region = visualThoughtLayout({ x: 0, y: 0, w: width, h: artHeight }, images.length, thinkerX);
    const heads = Object.fromEntries(Object.entries(letteringCharacterHeads(beat, region.art.w, artHeight, { generatedMode }))
      .map(([id, head]) => [id, { ...head, x: head.x + region.art.x }]));
    if (images.length) top = pack(blocks.filter(isTop), heads);
    bottom = pack(spoken, heads);
    if (bottom.height <= reserved) break;
    reserved = bottom.height;
  }
  bottom.height = reserved;
  return { top, bottom, height: top.height + bottom.height, ...(overlays.length ? { overlays } : {}) };
}

export function mangaLetteringMinHeight(beat, width, options = {}) {
  const visualCount = visualThoughtEntries(beat, options).length;
  const visualMinimum = visualCount ? Math.max(160, Math.min(300, width * .45), visualCount * 110) : 0;
  if (options.generatedMode === false) {
    // A taller page cell can change the built-in camera composition and swap
    // which side a figure occupies. Reserve enough for separate spoken rows;
    // actual rendering still packs compactly and gives spare space to the art.
    const lanes = mangaLetteringLanes(beat, width, options), spoken = lanes.bottom.blocks;
    const bottom = spoken.length ? 8 + spoken.reduce((sum, block) => sum + block.h, 0) + 8 * (spoken.length - 1) : 0;
    return Math.max(visualMinimum, lanes.top.height + bottom ? Math.ceil((lanes.top.height + bottom) / .30) + 2 : 0);
  }
  let height = 0;
  for (let pass = 0; pass < 12; pass++) {
    const lanes = mangaLetteringLanes(beat, width, { ...options, height });
    const minimum = lanes.height ? Math.ceil(lanes.height / .30) + 2 : 0;
    if (minimum <= height) return Math.max(visualMinimum, height);
    height = minimum;
  }
  return Math.max(visualMinimum, height);
}

function letteringRegions(ctx, beat, S) {
  const lanes = mangaLetteringLanes(beat, S.w, { ...ctx, height: S.h, excludeOverlays: ctx.excludeOverlays !== false });
  const bottom = lanes.bottom.blocks.map(block => ({ ...block, y: S.h - lanes.bottom.height + block.y }));
  const blocks = [...lanes.top.blocks, ...bottom];
  if (lanes.overlays?.length) blocks.push(...lanes.overlays);
  if (lanes.overlays?.length) blocks.sort((a, b) => a.readingIndex - b.readingIndex);
  const entries = visualThoughtEntries(beat, ctx);
  const thinkerX = entries.length ? intendedCharacterAnchors(beat)[entries[0].thinkerId]?.x : .5;
  const region = { x: S.x, y: S.y + lanes.top.height, w: S.w, h: S.h - lanes.height };
  let visual = visualThoughtLayout(region, entries.length, thinkerX);
  if (entries.length === 1 && !ctx.generatedMode && !beat.artwork) {
    // Narrowing the picture can move a built-in bust much lower in a tall
    // panel. Use the very same geometry as the drawn figure, not the default
    // generated-image anchor. Multiple thoughts keep their nonoverlapping rows.
    const head = letteringCharacterHeads(beat, visual.art.w, visual.art.h, { generatedMode: false })[entries[0].thinkerId];
    if (Number.isFinite(head?.y)) visual = visualThoughtLayout(region, 1, thinkerX, head.y / visual.art.h);
  }
  const originalArt = visual.art;
  // A manually placed bubble is an overlay, not a reservation in its old lane.
  // Keep all original block coordinates and measurements: dragging cannot
  // repaginate the book, move another caption, or change an image request.
  // The remaining occupied envelope protects mixed rows and later captions.
  const moved = block => {
    // Full-page frames are shared with generation. A new drag changes its
    // bubble only; explicit Fit pages snapshots any released lettering lane.
    if (beat.filledPage && !beat.fitOverlays?.includes(letteringPositionKey(block))) return false;
    const position = block.kind === "dialogue" ? beat.speechPositions?.[speechPositionKey(block.readingIndex)]
      : block.kind === "thought" ? beat.thoughtPositions?.[thoughtPositionKey(block.readingIndex)] : null;
    return position && typeof position === "object" && !Array.isArray(position) &&
      Number.isFinite(position.x) && Number.isFinite(position.y) &&
      position.x >= 0 && position.x <= 1 && position.y >= 0 && position.y <= 1;
  };
  if (blocks.some(moved)) {
    const fixedTop = lanes.top.blocks.filter(block => !moved(block));
    const fixedBottom = bottom.filter(block => !moved(block));
    const topEdge = fixedTop.length ? Math.max(...fixedTop.map(block => block.y + block.h)) + 4 : 0;
    const bottomEdge = fixedBottom.length ? Math.min(...fixedBottom.map(block => block.y)) - 4 : S.h;
    // Image-filled thought clouds retain their original column and geometry.
    visual.art = { ...visual.art, y: S.y + topEdge, h: Math.max(1, bottomEdge - topEdge) };
  }
  // A width-limited image cannot get larger from extra vertical room. Keep its
  // old viewport (and matching speaker anchors) so a drag does not merely
  // recenter the same pixels underneath a deliberately positioned bubble.
  let picture = visual.art;
  if (ctx.generatedMode && beat.artwork && visual.art !== originalArt) {
    const aspect = beatArtworkAspect(beat);
    const fitHeight = rect => Math.min(rect.h, rect.w / aspect);
    if (!aspect || fitHeight(visual.art) <= fitHeight(originalArt) + .001) picture = originalArt;
  }
  return { art: visual.art, picture, thoughts: entries.map((entry, index) => ({ ...entry, ...visual.clouds[index] })),
    blocks, height: S.h - visual.art.h };
}

/** Complete measured fallback; the same line plan is rendered, without rewrap. */
export function groupedLetteringLayout(beat, width, height, fs = { cap: 14, bal: 14, title: 11 }) {
  const blocks = letteringBlocks(beat, width, fs), pad = 8;
  let y = pad;
  for (const block of blocks) { block.x = pad; block.y = y; y += block.h + 8; }
  const contentWidth = Math.max(width, ...blocks.map(block => block.x + block.w + pad));
  return { blocks, width: contentWidth, height: y,
    scale: Math.min(1, Math.max(.001, width - .001) / contentWidth, Math.max(.001, height - .001) / Math.max(1, y)) };
}

/** Pack short captions and balloons into corners, accounting for complete tails. */
function compactLetteringLayout(beat, width, height, fs, rtl, heads) {
  const pad = 8, gap = 8;
  const intersects = (a, b) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
  const faces = Object.values(heads).map(head => ({ x: head.x - width * .10, y: head.y - height * .13, w: width * .20, h: height * .26 }));
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const choices = [];
  for (const fraction of [.48, .65, .82, 1]) {
    const blocks = letteringBlocks(beat, width, fs, fraction);
    if (blocks.some(block => block.w > width - pad * 2 || block.h > height - pad * 2)) continue;
    let states = [{ blocks: [], score: 0 }];
    for (const block of blocks) {
      const next = [];
      for (const state of states) {
        const last = state.blocks.at(-1), start = rtl ? width - pad - block.w : pad, end = rtl ? pad : width - pad - block.w;
        const xs = [...new Set([start, end, ...(last ? [rtl ? last.x - gap - block.w : last.x + last.w + gap] : [])])];
        const ys = [...new Set([pad, ...(last ? [last.y, ...state.blocks.map(previous => previous.y + previous.h + gap)] : []), height - pad - block.h])];
        for (const y of ys) for (const x of xs) {
          const box = { ...block, x, y };
          if (x < pad || x + box.w > width - pad || y < pad || y + box.h > height - pad || state.blocks.some(previous => intersects(box, previous))) continue;
          // Every following box is below the preceding row, or farther along
          // that same row. Face avoidance can never reverse the reading order.
          if (last && !(y >= last.y + last.h + gap || Math.abs(y - last.y) < .001 && (rtl ? x + box.w + gap <= last.x : x >= last.x + last.w + gap))) continue;
          const faceCost = faces.reduce((sum, face) => sum + overlap(box, face) / Math.max(1, face.w * face.h), 0);
          const score = state.score + faceCost * 20 + box.w * box.h / Math.max(1, width * height) + y / height * .025 + (x === start ? 0 : .015);
          next.push({ blocks: [...state.blocks, box], score });
        }
      }
      states = next.sort((a, b) => a.score - b.score).slice(0, 24);
      if (!states.length) break;
    }
    if (states[0]?.blocks.length === blocks.length) choices.push(states[0]);
  }
  const best = choices.sort((a, b) => a.score - b.score)[0];
  return best ? { blocks: best.blocks, width, height, scale: 1 } : null;
}

function editableLettering(svg, beat, block) {
  let attrs;
  if (block.kind === "title") attrs = `data-edit="title" data-scene="${esc(beat.sceneId)}"`;
  else if (!block.line || block.kind === "caption") {
    const index = block.line?.para ?? block.part.paraIndex ?? -1, sentence = block.line?.sentence ?? block.part.sentence;
    attrs = `data-edit="para" data-scene="${esc(beat.sceneId)}" data-index="${index}"${sentence !== undefined ? ` data-sentence="${sentence}"` : ""}`;
  }
  else {
    const line = block.line;
    attrs = line.para !== undefined
      ? `data-edit="para" data-from="speech" data-scene="${esc(beat.sceneId)}" data-index="${line.para}"${line.sentence !== undefined ? ` data-sentence="${line.sentence}"` : ""}`
      : `data-edit="line" data-scene="${esc(beat.sceneId)}" data-index="${line.lineIndex}" data-speaker="${esc(line.speakerId || "")}"`;
  }
  const persona = block.thinkerId || block.line?.speakerId;
  if ((block.kind === "dialogue" || block.kind === "thought") && persona && !attrs.includes("data-speaker="))
    attrs += ` data-speaker="${esc(persona)}"`;
  let accessible = block.speakerLabel || "";
  if (block.kind === "thought") {
    attrs += ' data-thought="true" data-bubble="true"';
    if (block.drag && thoughtPositionKey(block.readingIndex)) {
      const { rect, bounds } = block.drag;
      attrs += ` data-thought-index="${block.readingIndex}" data-drag-x="${rect.x}" data-drag-y="${rect.y}" data-drag-width="${rect.w}" data-drag-height="${rect.h}"` +
        ` data-drag-bound-x="${bounds.x}" data-drag-bound-y="${bounds.y}" data-drag-bound-width="${bounds.w}" data-drag-bound-height="${bounds.h}"` +
        ' tabindex="0" role="button"';
      accessible += `${accessible ? ". " : ""}Move thought bubble; drag or use arrow keys. Press Enter to edit.`;
    }
  }
  if (block.kind === "dialogue" && block.drag && speechPositionKey(block.readingIndex)) {
    const { rect, bounds } = block.drag;
    attrs += ` data-bubble="true" data-speech-index="${block.readingIndex}" data-drag-x="${rect.x}" data-drag-y="${rect.y}" data-drag-width="${rect.w}" data-drag-height="${rect.h}"` +
      ` data-drag-bound-x="${bounds.x}" data-drag-bound-y="${bounds.y}" data-drag-bound-width="${bounds.w}" data-drag-bound-height="${bounds.h}"` +
      ' tabindex="0" role="button"';
    accessible += `${accessible ? ". " : ""}Move speech bubble; drag or use arrow keys. Press Enter to edit.`;
  }
  if (block.drag?.art) {
    const { x, y, w, h } = block.drag.art;
    attrs += ` data-drag-art-x="${x}" data-drag-art-y="${y}" data-drag-art-width="${w}" data-drag-art-height="${h}"`;
  }
  if (block.drag?.dropArt) {
    const { x, y, w, h } = block.drag.dropArt;
    attrs += ` data-drag-drop-art-x="${x}" data-drag-drop-art-y="${y}" data-drag-drop-art-width="${w}" data-drag-drop-art-height="${h}"`;
  }
  if (accessible) attrs += ` aria-label="${esc(accessible)}"`;
  return svg.replace("<g>", `<g class="m-edit" ${attrs} data-panel="${esc(beat.key || "")}">`);
}

/** A short tail crosses an actual straight side of the rounded speech body.
 * Its entire tip remains in the reserved margin, even at diagonal angles. */
export function speechTailPoints(block, head) {
  const { x, y, w, h, bodyW, bodyH, tailMargin } = block;
  const bx = x + tailMargin, by = y + tailMargin, cx = bx + bodyW / 2, cy = by + bodyH / 2;
  const dx = (head?.x ?? cx + 8) - cx, dy = (head?.y ?? y + h + 20) - cy;
  const radius = Math.min(14, bodyW / 4, bodyH / 4), halfBase = 4, extension = Math.min(6, tailMargin - 1);
  const bound = (value, low, high) => Math.max(low, Math.min(high, value));
  if (Math.abs(dx) / bodyW > Math.abs(dy) / bodyH) {
    const sign = dx < 0 ? -1 : 1, edge = sign > 0 ? bx + bodyW - 1 : bx + 1;
    const anchor = bound(cy + dy / Math.max(.001, Math.abs(dx)) * bodyW / 2, by + radius + halfBase + 1, by + bodyH - radius - halfBase - 1);
    return [[edge - sign * 3, anchor - halfBase],
      [bound(edge + sign * extension, x + 2, x + w - 2), bound(anchor + dy / Math.max(.001, Math.abs(dx)) * extension, y + 2, y + h - 2)],
      [edge - sign * 3, anchor + halfBase]];
  }
  const sign = dy < 0 ? -1 : 1, edge = sign > 0 ? by + bodyH - 1 : by + 1;
  const anchor = bound(cx + dx / Math.max(.001, Math.abs(dy)) * bodyH / 2, bx + radius + halfBase + 1, bx + bodyW - radius - halfBase - 1);
  return [[anchor - halfBase, edge - sign * 3],
    [bound(anchor + dx / Math.max(.001, Math.abs(dy)) * extension, x + 2, x + w - 2), bound(edge + sign * extension, y + 2, y + h - 2)],
    [anchor + halfBase, edge - sign * 3]];
}

/** A nameplate uses only the existing balloon margin and padding. It never
 * changes line wrapping, panel geometry or a saved illustration's request. */
export function speakerBadgeLayout(block, name, head) {
  const fullName = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!fullName || !["dialogue", "thought"].includes(block.kind)) return null;
  const size = 10, maximum = Math.max(1, block.w - 12), chars = [...fullName];
  let label = fullName;
  if (letteringAdvance(label, size) > maximum) {
    while (chars.length && letteringAdvance(chars.join("") + "…", size) > maximum) chars.pop();
    label = chars.join("").trimEnd() + "…";
  }
  const length = Math.min(maximum, letteringAdvance(label, size));
  const w = length + 8, h = 17, y = block.y + .5;
  const tail = speechTailPoints(block, head);
  const tailBox = { x: Math.min(...tail.map(p => p[0])) - 1, y: Math.min(...tail.map(p => p[1])) - 1,
    w: Math.max(...tail.map(p => p[0])) - Math.min(...tail.map(p => p[0])) + 2,
    h: Math.max(...tail.map(p => p[1])) - Math.min(...tail.map(p => p[1])) + 2 };
  const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const options = [block.x + 2, block.x + block.w - w - 2].map(x => ({ x, y, w, h }));
  options.sort((a, b) => Math.abs(b.x + w / 2 - tail[1][0]) - Math.abs(a.x + w / 2 - tail[1][0]));
  // A very short line leaves no upper corner beside the tail. Its lower edge
  // has the same reserved padding, so the name can move there without hiding it.
  const rect = options.find(option => !overlaps(option, tailBox)) || { ...options[0], y: block.y + block.h - h - .5 };
  return { ...rect, label, fullName, size, length, baseline: rect.y + 12 };
}

function renderLetteringBlock(beat, block, head, speakerName) {
  const { x, y, w, h, bodyW, bodyH, kind, size, lines, lengths, lineHeight, padding, tailMargin } = block;
  const dialogue = kind === "dialogue" || kind === "thought", thought = kind === "thought", title = kind === "title";
  const bx = x + tailMargin, by = y + tailMargin;
  const centerX = bx + bodyW / 2, centerY = by + bodyH / 2;
  let shape;
  if (dialogue) {
    const points = speechTailPoints(block, head);
    const tail = thought ? `<circle cx="${points[1][0]}" cy="${points[1][1]}" r="1.5" fill="#fff" stroke="${INK}" stroke-width="1"/>`
      : `<path d="M${points.map(point => point.join(" ")).join("L")}Z" fill="#fff" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`;
    shape = tail + `<rect class="${thought ? "m-thought-body" : "m-speech-body"}" x="${bx + 1}" y="${by + 1}" width="${bodyW - 2}" height="${bodyH - 2}" rx="${Math.min(14, bodyW / 4, bodyH / 4)}" fill="#fff" stroke="${INK}" stroke-width="2"${thought ? ' stroke-dasharray="4 3"' : ''}/>`;
  } else shape = `<rect class="m-caption-area" x="${bx + 1}" y="${by + 1}" width="${Math.max(1,bodyW - 2)}" height="${Math.max(1,bodyH - 2)}" fill="none" stroke="none"/>`;
  const top = by + padding;
  const text = lines.map((line, i) => `<text x="${dialogue || title ? centerX : bx + padding}" y="${top + size * 1.15 + i * lineHeight}"${dialogue || title ? ' text-anchor="middle"' : ''} textLength="${Math.max(.01,lengths[i])}" lengthAdjust="spacingAndGlyphs" font-family="${kind === "caption" ? "Georgia,'Times New Roman',serif" : FONT}" font-size="${size}"${dialogue || title ? ' font-weight="700"' : ''} fill="${title ? "#fff" : INK}">${esc(line)}</text>`).join("");
  const badge = speakerBadgeLayout(block, speakerName, head);
  const speakerLabel = badge ? `${badge.fullName} ${thought ? "thinks" : "says"}: ${block.sourceText || block.text}` : "";
  const source = speakerLabel || block.sourceText && block.sourceText !== block.text ? `<title>${esc(speakerLabel || block.sourceText)}</title>` : "";
  const nameplate = badge ? `<rect class="m-speaker-badge" x="${badge.x}" y="${badge.y}" width="${badge.w}" height="${badge.h}" rx="3" fill="#fff" stroke="${INK}" stroke-width=".8" aria-hidden="true"/><text class="m-speaker-name" x="${badge.x + 4}" y="${badge.baseline}" textLength="${Math.max(.01, badge.length)}" lengthAdjust="spacingAndGlyphs" font-family="${FONT}" font-size="${badge.size}" font-weight="700" fill="${INK}" aria-hidden="true">${esc(badge.label)}</text>` : "";
  return editableLettering(`<g>${source}${shape}${text}${nameplate}</g>`, beat, { ...block, speakerLabel });
}

/** All lettering geometry stays inside the panel's upright safe rectangle. */
function panelLetters(ctx, beat, S, heads, regions = letteringRegions(ctx, beat, S)) {
  const localHeads = Object.fromEntries(Object.entries(heads).map(([id, head]) => [id, { x: head.x - S.x, y: head.y - S.y }]));
  const pixels = fittedPicture(beat, regions.picture);
  const art = pixels && { ...pixels, x: pixels.x - S.x, y: pixels.y - S.y };
  const out = regions.blocks.map(block => {
    const speaker = block.thinkerId || block.line?.speakerId;
    const head = localHeads[speaker], name = ctx.personas?.find(person => person.id === speaker)?.name;
    if (!["thought", "dialogue"].includes(block.kind)) return renderLetteringBlock(beat, block, head);
    const bounds = { x: 0, y: 0, w: S.w, h: S.h };
    const position = block.kind === "thought" ? beat.thoughtPositions?.[thoughtPositionKey(block.readingIndex)]
      : beat.speechPositions?.[speechPositionKey(block.readingIndex)];
    const rect = placedBubble(bounds, block, position, art);
    let dropArt = art;
    if (art && !normalizeBubblePosition(position)) {
      const field = block.kind === "thought" ? "thoughtPositions" : "speechPositions";
      const key = block.kind === "thought" ? thoughtPositionKey(block.readingIndex) : speechPositionKey(block.readingIndex);
      const released = { ...beat, [field]: { ...beat[field], [key]: { x: .5, y: .5 } } };
      const next = fittedPicture(beat, letteringRegions(ctx, released, S).picture);
      if (next) dropArt = { ...next, x: next.x - S.x, y: next.y - S.y };
    }
    return renderLetteringBlock(beat, { ...block, x: rect.x, y: rect.y, drag: { rect, bounds, art, dropArt } }, head, name);
  }).join("");
  return `<g class="m-panel-lettering m-outside-lettering" data-panel="${esc(beat.key || "")}" data-scene="${esc(beat.sceneId)}" transform="translate(${S.x} ${S.y}) scale(1)">${out}</g>`;
}

function panelThoughtImages(beat, regions, prefix, bounds) {
  return (regions.thoughts || []).map((entry, index) => {
    // The draggable rectangle includes every connector dot and its stroke.
    // Moving it never changes the art region or the page's original layout.
    const original = thoughtImageBounds(entry), pixels = fittedPicture(beat, regions.picture);
    const position = beat.thoughtPositions?.[thoughtPositionKey(entry.readingIndex)];
    const rect = placedBubble(bounds, original, position, pixels);
    const dx = rect.x - original.x, dy = rect.y - original.y;
    const moved = { ...entry, x: entry.x + dx, y: entry.y + dy, drag: { rect, bounds, art: pixels } };
    const id = `${prefix}-thought-${index}`, shape = thoughtCloudPath(moved);
    const dots = entry.dots.map(dot => `<circle cx="${dot.x + dx}" cy="${dot.y + dy}" r="${dot.r}" fill="#fff" stroke="${INK}" stroke-width="1"/>`).join("");
    const title = `<title>${esc(entry.sourceText || entry.text)}</title>`;
    const art = `<clipPath id="${id}"><path d="${shape}"/></clipPath><image class="m-thought-image" href="${esc(entry.image.data)}" x="${moved.x}" y="${moved.y}" width="${entry.w}" height="${entry.h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/><path class="m-thought-image-body" d="${shape}" fill="none" stroke="${INK}" stroke-width="2"/>`;
    return editableLettering(`<g>${title}${dots}${art}</g>`, beat, moved);
  }).join("");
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
    const ai = art && (Object.hasOwn(images, b.key) ? images[b.key] : !b.pacingParentKey && images[beatKey(b)]);
    if (ai && project.assets?.[ai]) {
      b.artwork = project.assets[ai].data; b.ai = true;
      beatArtworkAssets.set(b, project.assets[ai]);
      continue;
    }
    // Reuse artwork from an older project for the same passage (not art drawn for
    // text that has since changed: that stays with the old wording).
    const src = (b.source || b.text || "").trim();
    const panel = art && !b.pacingParentKey && src && scene?.panels.find((p) => p.artwork && !p.artworkStale && (p.caption || "").trim() === src);
    if (panel && project.assets?.[panel.artwork]) {
      b.artwork = project.assets[panel.artwork].data;
      beatArtworkAssets.set(b, project.assets[panel.artwork]);
    }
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
    const regions = letteringRegions(ctx, c.beat, S), A = regions.art;
    const drawn = panelArt(ctx, f, c.beat, bb.w, bb.h, regions.picture, seed);
    const g = `<g data-beat="${esc(c.beat.key || "")}" data-scene="${esc(c.beat.sceneId)}" data-intent="${c.beat.intent || "neutral"}" transform="translate(${bb.x.toFixed(1)} ${bb.y.toFixed(1)})"><clipPath id="${cid}"><path d="${path(local)}"/></clipPath><clipPath id="${cid}-art"><rect x="${A.x}" y="${A.y}" width="${A.w}" height="${A.h}"/></clipPath>${c.inset ? `<path d="${path(local)}" fill="#fff" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>` : ""}<g class="m-panel-art" data-art-x="${A.x}" data-art-y="${A.y}" data-art-width="${A.w}" data-art-height="${A.h}" clip-path="url(#${cid}-art)">${drawn.svg}</g><g class="m-visual-thoughts">${panelThoughtImages(c.beat, regions, cid, S)}</g><path d="${path(local)}" fill="none" stroke="${INK}" stroke-width="${intentBorder(c.beat, c.inset)}" stroke-linejoin="round"/></g>`;
    (c.inset ? insets : art).push(g);
    const lt = panelLetters(ctx, c.beat, S, drawn.heads, regions);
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
<g class="m-edit" data-edit="booktitle"><text x="${x + 16}" y="${y + 24}" textLength="${Math.min(bw - 32, letteringAdvance(chapter.toUpperCase(), 13))}" lengthAdjust="spacingAndGlyphs" font-family="${FONT}" font-weight="700" font-size="13" fill="#fff">${esc(chapter.toUpperCase())}</text></g>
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
    const ctx = personaCtx(project, { rtl, art, fs: { cap: 14, bal: 14, title: 11 } });
    const strips = layoutStrip(beats, 380, { personas: project.personas, rtl, generatedMode: art !== false });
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
  const ctx = personaCtx(project, { rtl, art, fs: { cap: 14, bal: 14, title: 11 } });
  anchorLegacyBubbles(beats, ctx);
  const pages = layoutDisplayPages(beats, { rtl, personas: project.personas, generatedMode: art !== false });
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
    // The cover carries the book heading; story frames reserve the image for art.
    const title = "";
    const scenes = [...new Set(page.cells.map((c) => c.beat.sceneId))].join(" ");
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Manga page ${pi + 1}" data-scenes="${esc(scenes)}"><defs>${toneDefs(id)}</defs><rect width="${W}" height="${H}" fill="#fff"/>${drawCells(ctx, f, page.cells, id, live)}${title}${pi === pages.length - 1 && !page.splash ? end : ""}${pi === 0 ? "" : folio}</svg>`;
  });
  Object.defineProperty(out, "scenes", { value: pages.map((pg) => [...new Set(pg.cells.map((c) => c.beat.sceneId))]) });
  Object.defineProperty(out, "panels", { value: pages.map(pg => pg.cells.map(c => ({ sceneId: c.beat.sceneId, key: c.beat.key }))) });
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
/** Characters whose faces this composition can actually establish. */
export function visibleFaceIds(beat) {
  if (beat.explicitBack) return [];
  if (beat.faceIds) return [...beat.faceIds];
  const cast = beat.cast || [];
  if (["hands", "setting", "away", "cover"].includes(beat.kind)) return [];
  if (beat.kind === "reveal" && beat.shadow) return cast.filter(id => id !== beat.newcomer);
  if (beat.shadow) return [];
  if (beat.kind === "close") return cast.slice(0, 1);
  if (beat.kind === "ots") return shoulderPair(beat, cast, beat.dialogue?.[0]?.speakerId).slice(0, 1).filter(Boolean);
  return [...cast];
}

/** A usable identity for any visible person: their uploaded drawing first,
 * otherwise the clearest earlier face view, never a hand/back/silhouette. */
export function characterReferenceFor(project, plan, item, personaId) {
  if (!personaId) return null;
  const scene = project.scenes.find(value => value.id === item.sceneId);
  const design = assignedCharacterReference(project, scene, personaId);
  if (design) return design.data;
  const local = resolveSceneReferences(project, scene);
  if (local.assignments.some(image => image.kind === "ambiguous" && image.personaId === personaId)) return null;
  const stop = plan.findIndex(value => value.key === item.key && value.sceneId === item.sceneId);
  const previous = stop < 0 ? plan : plan.slice(0, stop);
  const rank = { close: 4, two: 3, ots: 2, establish: 1, action: 1, reveal: 1 };
  return previous.map((panel, index) => {
    const sourceScene = project.scenes.find(value => value.id === panel.sceneId);
    return { panel, index, asset: project.assets?.[sourceScene?.mangaArtFits?.[panel.key]?.sourceAsset || sourceScene?.mangaArt?.[panel.key]] };
  })
    .filter(({ panel, asset }) => asset?.data && visibleFaceIds(panel).includes(personaId))
    .sort((a, b) => (rank[b.panel.kind] || 0) - (rank[a.panel.kind] || 0) || b.index - a.index)[0]?.asset.data || null;
}
export const referenceFor = (project, plan, item) => characterReferenceFor(project, plan, item, item?.main);

/** What each kind of panel is called, for labels. */
export const PANEL_NAMES = { ...SHOT_LABELS, establish: "Establishing", setting: "Setting", away: "Walking away", action: "Action", reveal: "Reveal", caption: "Caption" };
/**
 * This scene's panels only, each as its own small SVG, drawn exactly as in the
 * manga (the whole chapter is worked out so shot choices match). For the stager.
 */
export function renderScenePanels(project, sceneId, { rtl = true, prefix = "sv", art = true } = {}) {
  const chapter = attachArtwork(project, chapterBeats(project), { art });
  const ctx = personaCtx(project, { rtl, art, fs: { cap: 14, bal: 14, title: 11 } });
  anchorLegacyBubbles(chapter, ctx);
  const beats = chapter.filter(b => b.sceneId === sceneId);
  const frames = project.mangaPageFit?.version === 1 ? new Map(mangaPageFrames(project, { rtl }).map(frame => [`${frame.sceneId}:${frame.key}`, frame])) : null;
  const name = (id) => project.personas.find((p) => p.id === id)?.name || "someone";
  return beats.map((b, i) => {
    const id = `${prefix}${i}`;
    const f = palette(id);
    const frame = frames?.get(`${b.sceneId}:${b.key}`);
    const w = frame?.w || 356, h = frame?.h || Math.max(Math.round(w * (STRIP_H[b.kind] || 0.6)), mangaLetteringMinHeight(b, w, ctx));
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
  // Keep the complete, editable title in a bounded band; the illustration never
  // sits under lettering. Break long words too, without changing the saved title.
  const words = title.split(/\s+/).flatMap(word => word.match(/.{1,28}/gu) || []);
  const lines = words.reduce((acc, word) => { const last = acc.at(-1); if (last && (last + " " + word).length <= 28) acc[acc.length - 1] = last + " " + word; else acc.push(word); return acc; }, []);
  if (!lines.length) lines.push("Untitled story");
  const big = Math.min(58, 560 / Math.max(...lines.map(line => [...line].length)) * 1.45, 176 / (lines.length * 1.1));
  const titleHeight = Math.min(204, Math.max(80, 24 + lines.length * big * 1.1));
  const artTop = titleHeight + 44, artBottom = h - 46, artHeight = artBottom - artTop;
  const chapter = (project.subtitle || "Chapter 1").split("·")[0].trim().toUpperCase();
  const chapterSize = Math.min(17, 560 / Math.max(1, [...chapter].length) * 1.55);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cover: ${esc(title)}" data-beat="cover" data-scene=""><defs>${toneDefs(id)}<linearGradient id="${id}-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="#d9d9d9"/></linearGradient></defs>
${coverImage ? `<rect width="${w}" height="${h}" fill="#f5f4f0"/><image class="m-generated-cover" href="${esc(coverImage)}" x="12" y="${artTop}" width="${w - 24}" height="${artHeight}" preserveAspectRatio="xMidYMid meet"/>` : art ? `<g class="m-art-pending" aria-label="Cover not generated. Use Build manga."><rect width="${w}" height="${h}" fill="#f5f4f0"/><text x="${w / 2}" y="${artTop + artHeight / 2}" text-anchor="middle" font-family="${FONT}" font-size="23" fill="#777b76">Cover not generated</text><text x="${w / 2}" y="${artTop + artHeight / 2 + 34}" text-anchor="middle" font-family="${FONT}" font-size="17" fill="#888d87">Build manga</text></g>` : `
<rect width="${w}" height="${h}" fill="url(#${id}-sky)"/>
<g opacity=".35">${focusLines(w, h, "cover:" + title, { inner: 0.2, dense: 0.8 })}</g>
<rect y="${h * 0.62}" width="${w}" height="${h * 0.38}" fill="url(#${id}-dots-light)" opacity=".7"/>
${ordered.join("")}`}
<g class="m-edit" data-edit="storytitle">
<rect class="m-cover-title-band" width="${w}" height="${titleHeight}" fill="${INK}"/>
${lines.map((line, i) => `<text x="${w / 2}" y="${14 + big * .92 + i * big * 1.1}" text-anchor="middle" textLength="${Math.min(w - 40, letteringAdvance(line.toUpperCase(), big))}" lengthAdjust="spacingAndGlyphs" font-family="Impact,'Arial Black',${FONT}" font-size="${big}" fill="#fff">${esc(line.toUpperCase())}</text>`).join("")}</g>
<g class="m-edit" data-edit="booktitle"><rect x="0" y="${titleHeight}" width="${w}" height="44" fill="#fff" stroke="${INK}" stroke-width="2"/><text x="${w / 2}" y="${titleHeight + 28}" text-anchor="middle" textLength="${Math.min(w - 40, letteringAdvance(chapter, chapterSize))}" lengthAdjust="spacingAndGlyphs" font-family="${FONT}" font-weight="700" font-size="${chapterSize}" fill="${INK}">${esc(chapter)}</text></g>
<rect y="${h - 46}" width="${w}" height="46" fill="#fff" stroke="${INK}" stroke-width="2"/><text x="20" y="${h - 17}" font-family="${FONT}" font-weight="700" font-size="15" letter-spacing="3" fill="${INK}">MANGAMATION</text><text x="${w - 20}" y="${h - 17}" text-anchor="end" textLength="${Math.min(w - 240, letteringAdvance(cast.map(pid => project.personas.find(person => person.id === pid)?.name).filter(Boolean).join(" · "), 13))}" lengthAdjust="spacingAndGlyphs" font-family="Georgia,serif" font-size="13" fill="#444">${esc(cast.map(pid => project.personas.find(person => person.id === pid)?.name).filter(Boolean).join(" · "))}</text>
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
  // User corrections place lettering around already generated art. They must
  // not alter the prompt, requested image format, or saved-art provenance.
  const displayBeats = attachArtwork(project, chapterBeats(project));
  const beats = displayBeats.map(({ bubbleSides, thoughtImages, thoughtPositions, speechPositions, fitOverlays, ...beat }) => beat);
  const looks = new Map(project.personas.map((p, i) => [p.id, lookOf(p, i)]));
  const out = [];
  const shared = project.mangaPageFit?.version === 1;
  const pages = shared ? layoutDisplayPages(displayBeats, { rtl, personas: project.personas }) : layoutPages(beats, { rtl, personas: project.personas });
  const sharedFrames = shared ? new Map(framesFromPages(pages,
    personaCtx(project, { rtl, art: true, fs: { cap: 14, bal: 14, title: 11 } }))
    .map(frame => [`${frame.sceneId}:${frame.key}`, frame])) : null;
  const byKey = new Map(beats.map(beat => [`${beat.sceneId}:${beat.key}`, beat]));
  for (const page of pages) {
    for (const c of page.cells) {
      const b = byKey.get(`${c.beat.sceneId}:${c.beat.key}`);
      const safe = safeBox(c.pts, { x0: PAGE.side, y0: PAGE.top, x1: PAGE.w - PAGE.side, y1: PAGE.h - PAGE.bottom });
      const width = safe.x1 - safe.x0, height = safe.y1 - safe.y0;
      const artHeight = height - mangaLetteringLanes(b, width, { personas: project.personas, rtl, height }).height;
      const frame = sharedFrames?.get(`${b.sceneId}:${b.key}`);
      const asp = frame?.aspect || width / artHeight;
      const size = asp >= 1.25 ? "1536x1024" : asp <= 0.8 ? "1024x1536" : "1024x1024";
      const name = (id) => project.personas.find((p) => p.id === id)?.name || "someone";
      const nonhuman = new Set(b.cast.filter(id => isNonhumanPersona(project.personas.find(person => person.id === id))));
      const hasNonhuman = nonhuman.size > 0;
      const names = b.cast.map(name);
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0] || "";
      const scene = project.scenes.find((x) => x.id === b.sceneId);
      const customSetting = resolveSceneReferences(project, scene).setting || scene?.settingDescription?.trim();
      const place = customSetting ? sceneSettingText(project, scene) : PLACES[b.setting] || PLACES.road;
      const feel = (id) => nonhuman.has(id) ? "body language suited to the current moment, using only authored features" : FEELING[b.emotions[id] || "neutral"];
      const sp = b.dialogue[0]?.speakerId;
      let shot = {
        establish: `${b.faceCoverage ? "Group shot with clearly visible faces" : "Establishing wide shot"} of ${place}${list ? `, with ${list} in the scene` : ""}.`,
        setting: `Wide shot of ${place}, no people.`,
        away: b.explicitBack ? `Wide rear view of ${list} departing through ${place}.` : `Three-quarter view of ${list} departing through ${place}, their faces visible as they go.`,
        hands: `Close-up of two hands reaching for each other${list ? ` (${list})` : ""}, sleeves visible, focus lines behind.`,
        close: `Close-up of ${names[0] || "the character"}: face and shoulders, ${feel(b.cast[0])}${b.shadow ? ", face in deep shadow" : ""}.`,
        two: `${b.groupShot ? "Medium group shot with every face visible" : b.explicitWide ? "Wide full-body shot" : "Medium shot"} of ${list} facing each other${b.cast[1] ? `; ${names[0]} with ${feel(b.cast[0])}, ${names[1]} with ${feel(b.cast[1])}` : ""}${b.front ? `; ${name(b.front)} nearer the camera, ${name(b.cast.slice(0, 2).find((id) => id !== b.front))} further back` : ""}.`,
        ots: b.front
          ? (([fc, sh]) => `Over-the-shoulder shot from behind ${name(sh)}, looking at ${name(fc)}, who has ${feel(fc)}.`)(shoulderPair(b, b.cast, null))
          : `Over-the-shoulder shot from behind ${names[1] || "the listener"}, looking at ${names[0] || "the speaker"}, who has ${feel(b.cast[0])}.`,
        action: `Dynamic action shot of ${list}, strong diagonals and speed lines, tilted camera.`,
        reveal: `Dramatic reveal: ${b.newcomer ? name(b.newcomer) : "a stranger"} appears ${b.shadow ? "as a dark silhouette with glinting eyes" : "with a menacing look"}, focus lines; ${b.cast.filter((id) => id !== b.newcomer).map(name).join(" and ") || "the others"} react in shock in the foreground.`,
      }[b.kind] || `Panel showing ${list || place}.`;
      if (hasNonhuman) {
        // Camera vocabulary must not manufacture shoulders, hair or hands on a
        // character whose authored body has none. Human-only prompts stay exact.
        if (b.kind === "close" && nonhuman.has(b.cast[0])) shot = `Close-up of ${names[0]}'s authored nonhuman form and identifying features.`;
        else if (b.kind === "hands") shot = `Close-up of the interaction involving ${list}. Show only the body parts described in the story; do not add human hands to nonhuman characters.`;
        else if (b.kind === "ots") shot = `View from behind ${names[1] || "the listener"}, looking toward ${names[0] || "the speaker"}; preserve each character's authored anatomy.`;
        else if (b.kind === "away" && !b.explicitBack) shot = `Three-quarter view of ${list} departing through ${place}, their identifying features visible as they go.`;
        else if (b.kind === "reveal" && nonhuman.has(b.newcomer)) shot = `Dramatic reveal: ${name(b.newcomer)} appears in the authored nonhuman form; the other visible characters react in the foreground.`;
        else shot = shot.replace("clearly visible faces", "clearly readable character forms").replace("every face visible", "every character's identifying features visible").replace(" facing each other", "");
      }
      const people = b.cast.map((id) => {
        const p = project.personas.find((x) => x.id === id);
        const lk = looks.get(id);
        // notes pinned to this persona on the scene's board go along with their definition
        const pinned = pinnedTo(scene, id).notes;
        const reference = assignedCharacterReference(project, scene, id);
        const look = reference ? nonhuman.has(id) ? " Identity: match the supplied nonhuman shape and markings. Keep authored scene props." : " Identity: match the supplied identity reference for face and hair. Keep authored scene outfits and story props." : nonhuman.has(id) ? ` ${NONHUMAN_FORM}` : ` Look: ${HAIR[lk.hair]}, ${TONE[lk.hairTone]} hair${lk.scarf ? ", a scarf" : ""}${lk.coat ? ", a coat" : ""}${lk.glasses ? ", glasses" : ""}.`;
        return p ? `- ${p.name}${p.role ? ` (${p.role})` : ""}: ${(p.description || "").trim()}${look}${pinned.length ? ` In this scene: ${pinned.join(" ")}` : ""}`.replace(/\s+/g, " ") : "";
      }).filter(Boolean);
      const parts = b.segments || [b];
      const describeLine = (line, text = line.text, kind = line.kind) => kind === "caption"
        ? `Written clue or narration, not spoken: ${text}`
        : kind === "thought" ? `${name(line.speakerId)} thinks privately “${text}”; this is internal thought, not aloud.`
          : `${name(line.speakerId)} says “${text}” (do not draw any words).`;
      // Keep the exact source even when its visible actions no longer need
      // captions. Hosted quotations retain their own origin, not their host's.
      const originalContext = [...new Set(parts.flatMap(part => [
        !part.visualOnly && (part.source || part.text || ""), ...part.dialogue.map(line => line.source || describeLine(line)),
      ]).filter(Boolean))].join("\n");
      const moment = b.pacedLettering?.length
        ? b.pacedLettering.map(entry => entry.line
          ? describeLine(entry.line, entry.text, entry.kind === "thought" ? "thought" : entry.line.kind)
          : entry.kind === "thought" ? describeLine({ speakerId: entry.thinkerId, kind: "thought" }, entry.text)
            : entry.text).filter(Boolean).join(" ")
        : parts.flatMap(part => [part.text || "", ...part.dialogue.map(line => describeLine(line))]).filter(Boolean).join(" ");
      // A close-up can crop the named owner of a hood, hand or other detail
      // out of its focal cast. Keep that participant's identity available if
      // the action shows them, without turning the shot into a group portrait.
      // Use only this panel's narration, never names mentioned in dialogue or
      // the unabridged context belonging to other panels.
      const visibleAction = b.pacedLettering?.length
        ? b.pacedLettering.filter(entry => !entry.line && entry.kind !== "thought").map(entry => entry.text).join(" ")
        : parts.map(part => part.text || "").join(" ");
      const supportingCast = b.kind === "close" ? mentionedIn(project, visibleAction)
        .filter(id => {
          if (!scene.cast.includes(id) || b.cast.includes(id)) return false;
          const person = project.personas.find(value => value.id === id);
          const named = person.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          // A laptop or other detached possession does not put its owner in
          // frame. Body and worn-clothing details do need their owner's design.
          return new RegExp(`${named}(?:['’]s|['’])\\s+(?:(?:left|right|raised|outstretched)\\s+)?(?:hood|sleeves?|collar|shoulders?|hands?|arms?|face|head|hair|eyes?|back|chest|lap|knees?|legs?|feet|foot)\\b`, "iu").test(visibleAction);
        }) : [];
      const prompt = [
        hasNonhuman ? "Black-and-white Japanese manga panel: confident clean ink lines, varied line weight, screentones, hatching, solid blacks and expressive character acting." : "Black-and-white Japanese manga panel at the quality of a published weekly manga: confident clean ink lines with varied line weight, screentone shading, hatching, solid blacks, expressive anime-style faces.",
        hasNonhuman ? `${NONHUMAN_LETTERING} The art fills the image edge to edge.` : "Draw no text at all: no letters, no speech balloons, no captions, no sound effects, no signature, no panel border; the art fills the whole image edge to edge.",
        `Shot: ${shot}`,
        intentDirection(b.intent),
        supportingCast.length ? `Keep the focal subject distinct and preserve the specified close-up. Show only the parts of named supporting participants required by this action; if a face appears, preserve that person's identity without forcing another face into the composition.${hasNonhuman ? ` ${NONHUMAN_FORM}` : ""}` : hasNonhuman ? `Keep the ${b.cast.length} visible characters distinct. Keep human faces and nonhuman identifying forms readable. ${NONHUMAN_FORM}` : b.kind === "hands" ? `Visible detail participants: ${list}. Show their hands only; other people mentioned in the surrounding narration are outside this detail frame.` : b.cast.length ? `Keep the ${b.cast.length} visible character${b.cast.length === 1 ? "" : "s"} distinct.${!b.explicitBack && !b.shadow ? " Make their faces readable, without substituting silhouettes or duplicating one face across different people." : ""}` : "",
        moment ? `Moment: ${moment}` : b.visualOnly ? `Moment: Silent visual panel ${b.visualIndex} in this scene. Show a quiet staging or environmental detail in continuity; do not repeat action or add dialogue. Scene context: ${(scene.draft || scene.action || scene.notes || "").slice(0, 700)}` : "",
        originalContext ? `Original story context (unabridged):\n${originalContext}` : "",
        b.pacingCount > 1 ? `This is panel ${b.pacingIndex + 1} of ${b.pacingCount} for this moment. Depict the current Moment above; the complete source is context, not a request to replay every action or utterance in each continuation. Preserve the same people, setting and continuity.` : "",
        `Setting: ${place}.${(() => { const d = placeDetails(scene); return d.length ? ` Details: ${d.join(" ").replace(/\s+/g, " ")}` : ""; })()}`,
        people.length ? `Characters (keep these designs exactly the same in every panel):\n${people.join("\n")}` : "",
        hasNonhuman ? "Lettering is placed outside this image. Keep each character’s identifying features fully inside the image edges." : "Lettering is placed outside this image. Use the illustration area for the scene, with all faces fully inside its edges.",
      ].filter(Boolean).join("\n");
      out.push({ key: b.key, sceneId: b.sceneId, kind: b.kind, ...(frame ? { frame } : {}), main: b.cast[0] || null, cast: [...b.cast], ...(supportingCast.length ? { supportingCast } : {}), faceIds: visibleFaceIds(b), shadow: b.shadow, size, prompt, hasArt: !!b.ai, label: `${project.scenes.find((x) => x.id === b.sceneId)?.title || ""} · ${b.kind === "ots" ? "over the shoulder" : b.kind}${names.length ? ` · ${list}` : ""}` });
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
  const hasNonhuman = characters.some(isNonhumanPersona);
  const first = scenes[0];
  const place = resolveSceneReferences(project, first).setting || first.settingDescription?.trim()
    ? sceneSettingText(project, first) : PLACES[settingFor(first, "")] || PLACES.road;
  const prompt = [
    "A polished black-and-white Japanese manga book cover, portrait composition, confident clean ink, screentone shading, hatching and solid blacks. One continuous illustration, not a page of panels.",
    hasNonhuman ? `${NONHUMAN_LETTERING} The title and chapter are placed outside the illustration.` : "Draw no text, letters, logo, captions, balloons, signature or border. The title and chapter will be placed outside this illustration. Keep each head and face comfortably inside the image edges.",
    `Book: ${project.title || "Untitled story"}. Chapter: ${project.subtitle || "Chapter 1"}.`,
    hasNonhuman ? `Show exactly these ${characters.length} distinct characters in one cover composition: ${characters.map(person => person.name).join(", ")}. Keep human faces and nonhuman identifying forms clearly visible, unobstructed and recognizable. Preserve each identity from its own reference. ${NONHUMAN_FORM}` : characters.length ? `Show exactly these ${characters.length} distinct story characters in a cohesive cover composition: ${characters.map(person => person.name).join(", ")}. Use front or three-quarter views with every face clearly visible, unobstructed and recognizable; no silhouettes, hidden faces, cropped heads or duplicated identities. Preserve each person's identity from their attached reference, which overrides any conflicting appearance text.` : "No characters are selected. Make an atmospheric environmental cover with no people.",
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
