import { mangaLetteringEntries } from "./manga-lettering-display.js";

// Timeline groups are a minimum rhythm. Crowded groups acquire extra panels;
// the source remains intact for editing and illustration context.
export const PANEL_LETTERING_BUDGET = Object.freeze({ words: 20, sentences: 3, entries: 2, balloons: 2,
  captionWords: 12, balloonWords: 14, captionChars: 72, balloonChars: 84 });
export const letteringWordCount = text => String(text || "").trim().split(/\s+/u).filter(Boolean).length;
const sentenceEnds = text => [...text.matchAll(/[.!?。！？]+[”"’']*/gu)].filter(match => {
  const end = match.index + match[0].length, next = text[end] || "";
  if (/[!?。！？]/u.test(match[0])) return true;
  // Full stops can separate unspaced sentences, but not decimal digits.
  if (/\d/u.test(text[match.index - 1] || "") && /\d/u.test(next)) return false;
  return !next || /[\s\p{Lu}]/u.test(next);
}).map(match => match.index + match[0].length);
export function letteringSentenceCount(text) {
  const value = String(text || "").trim();
  if (!value) return 0;
  const endings = sentenceEnds(value);
  return endings.length + (endings.at(-1) === value.length ? 0 : 1);
}
const limitsFor = entry => entry.kind === "caption"
  ? { words: PANEL_LETTERING_BUDGET.captionWords, chars: PANEL_LETTERING_BUDGET.captionChars }
  : { words: PANEL_LETTERING_BUDGET.balloonWords, chars: PANEL_LETTERING_BUDGET.balloonChars };
const textSize = text => [...text].length;

/** Split at complete sentences or clauses when possible. The fallback keeps
 * every word/character; it never inserts an ellipsis or silently removes an end. */
export function splitLetteringEntry(entry) {
  const text = String(entry.text || "").trim(), limit = limitsFor(entry);
  if (!text) return [];
  if (letteringWordCount(text) <= limit.words && textSize(text) <= limit.chars && letteringSentenceCount(text) <= PANEL_LETTERING_BUDGET.sentences) return [entry];
  const parts = [];
  let cursor = 0;
  while (cursor < text.length) {
    while (/\s/u.test(text[cursor] || "") && cursor < text.length) cursor++;
    if (cursor >= text.length) break;
    const rest = text.slice(cursor), tokens = [...rest.matchAll(/\S+/gu)];
    const charsEnd = [...rest].slice(0, limit.chars).join("").length;
    let end = Math.min(rest.length, charsEnd, tokens[Math.min(tokens.length, limit.words) - 1].index + tokens[Math.min(tokens.length, limit.words) - 1][0].length);
    const candidate = rest.slice(0, end), sentences = sentenceEnds(candidate);
    if (sentences.length >= PANEL_LETTERING_BUDGET.sentences) {
      end = sentences[PANEL_LETTERING_BUDGET.sentences - 1];
    }
    if (end < rest.length) {
      const window = rest.slice(0, end), minimum = Math.min(24, end * .4);
      const ends = expression => [...window.matchAll(expression)].map(match => match.index + match[0].length).filter(at => at >= minimum);
      const sentence = sentenceEnds(window).filter(at => at >= minimum).at(-1);
      const clause = ends(/[,;:—–](?=\s|$)/gu).at(-1);
      if (sentence || clause) end = sentence || clause;
      else {
        const complete = tokens.filter(token => token.index + token[0].length <= end);
        if (complete.length) end = complete.at(-1).index + complete.at(-1)[0].length;
        // Keep a trailing negation or connector with the words it qualifies.
        const last = rest.slice(0, end).match(/\b(?:not|no|never|without|neither|nor|but|only|just|to|in|on|at|with|from|of|for|and|or|the|a|an)\s*$/iu);
        if (last && last.index > 0) end = last.index;
      }
    }
    const fragment = rest.slice(0, end).trimEnd();
    parts.push({ ...entry, text: fragment, sourceText: entry.sourceText ?? entry.text,
      pacingTextStart: cursor, pacingTextEnd: cursor + fragment.length });
    cursor += end;
  }
  return parts;
}

const costs = entries => ({ words: entries.reduce((sum, entry) => sum + letteringWordCount(entry.text), 0),
  sentences: entries.reduce((sum, entry) => sum + letteringSentenceCount(entry.text), 0),
  balloons: entries.filter(entry => entry.kind !== "caption").length,
  captions: entries.filter(entry => entry.kind === "caption").length, entries: entries.length });
const fits = entries => {
  const size = costs(entries), budget = PANEL_LETTERING_BUDGET;
  const captionAfterBalloon = entries.some((entry, index) => entry.kind === "caption" && entries.slice(0, index).some(previous => previous.kind !== "caption"));
  return !captionAfterBalloon && size.words <= budget.words && size.sentences <= budget.sentences && size.balloons <= budget.balloons && size.captions <= 1 && size.entries <= budget.entries;
};
const hash = value => {
  let n = 0x811c9dc5;
  for (const char of value) { n ^= char.codePointAt(0); n = Math.imul(n, 0x01000193) >>> 0; }
  return n.toString(36).padStart(7, "0");
};
const address = entry => [entry.kind, entry.part?.paraIndex, entry.part?.sentence,
  entry.line?.speakerId, entry.line?.para, entry.line?.sentence, entry.line?.lineIndex, entry.thinkerId];

/** Keeps the original key when a beat fits. Every beat carries its measured
 * display entries; new child panels retain full source and edit addresses. */
export function paceMangaBeat(beat, { personas = [] } = {}) {
  const entries = mangaLetteringEntries(beat, { personas });
  const fragments = entries.flatMap(splitLetteringEntry);
  if (entries.length === fragments.length && fragments.every((entry, i) => entry === entries[i]) && fits(entries)) return [{ ...beat, pacedLettering: entries }];
  const groups = [];
  for (const entry of fragments) {
    const previous = groups.at(-1);
    if (previous && fits([...previous, entry])) previous.push(entry);
    else groups.push([entry]);
  }
  // A purely visual moment still receives its timeline panel.
  if (!groups.length) return [{ ...beat, pacedLettering: entries }];
  const used = new Map();
  return groups.map((group, index) => {
    const parts = [...new Set(group.map(entry => entry.part).filter(Boolean))];
    const visual = parts.find(part => part.explicitShot) || parts.find(part => ["reveal", "action", "hands", "ots"].includes(part.kind)) || parts[0] || beat;
    let cast = [...new Set([...parts.flatMap(part => part.cast || []), ...group.map(entry => entry.line?.speakerId || entry.thinkerId)].filter(Boolean))];
    if (!cast.length) cast = [...beat.cast];
    let kind = visual.kind;
    if (kind === "hands") cast = cast.slice(0, 2);
    else if (kind === "close" && cast.length > 1 && !visual.explicitShot) kind = "two";
    else if (kind === "setting" && cast.length) kind = cast.length > 1 ? "two" : "close";
    const base = `p${hash(JSON.stringify(["paced-v1", beat.key, kind, cast, group.map(entry => [address(entry), entry.text])]))}`;
    const occurrence = used.get(base) || 0; used.set(base, occurrence + 1);
    const key = occurrence ? `${base}x${occurrence.toString(36).padStart(7, "0")}` : base;
    return { ...beat, ...visual, kind, cast, key,
      // Full original context stays available to every new image request.
      source: beat.source, segments: beat.segments || [beat], text: beat.text, dialogue: beat.dialogue,
      emotions: { ...visual.emotions, ...beat.emotions },
      sceneTitle: index === 0 ? beat.sceneTitle : undefined,
      pacedLettering: group, pacingParentKey: beat.key, pacingIndex: index, pacingCount: groups.length };
  });
}
