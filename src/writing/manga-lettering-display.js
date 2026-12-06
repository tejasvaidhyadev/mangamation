// Display-only manga adaptation. Visible action remains in the illustration
// prompt; unseen facts remain lettered. The complete authored story is untouched.
const phrases = [
  ["due to the fact that", "because"], ["despite the fact that", "although"],
  ["in the event that", "if"], ["at this point in time", "now"],
  ["in order to", "to"], ["with the exception of", "except"],
  ["cannot", "can't"], ["can not", "can't"], ["will not", "won't"],
  ["do not", "don't"], ["does not", "doesn't"], ["did not", "didn't"],
  ["is not", "isn't"], ["are not", "aren't"], ["was not", "wasn't"], ["were not", "weren't"],
  ["have not", "haven't"], ["has not", "hasn't"], ["had not", "hadn't"],
  ["could not", "couldn't"], ["should not", "shouldn't"], ["would not", "wouldn't"], ["must not", "mustn't"],
];
const matchCase = (text, original) => original === original.toUpperCase() ? text.toUpperCase()
  : /^[A-Z]/.test(original) ? text[0].toUpperCase() + text.slice(1) : text;

/** Short, grammatical equivalents only; never a word limit or sentence slice. */
export function conciseMangaText(value, { dialogue = false } = {}) {
  let text = String(value || "").trim().replace(/\s+/gu, " ");
  // A complete existential statement becomes a familiar manga fragment:
  // "There is no letter." -> "No letter." Its entire predicate survives.
  if (dialogue) text = text.replace(/^There (?:is|are) (?!(?:not|never)\b)([^.!?]+)([.!?]?)$/i,
    (_, predicate, punctuation) => predicate[0].toUpperCase() + predicate.slice(1) + punctuation);
  const shorten = part => {
    for (const [phrase, shorter] of phrases) part = part.replace(new RegExp(`\\b${phrase}\\b${/not|cannot/.test(phrase) ? "(?!\\s+(?:only|just|merely)\\b)" : ""}`, "gi"), match => matchCase(shorter, match));
    return part;
  };
  // A quoted inscription, password or literal wording must remain exact. The
  // surrounding narration can still become shorter without touching the quote.
  const quoted = /“[^”]*”|"(?:[^"\\]|\\.)*"|‘[^’]*’|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])/gu;
  let cursor = 0, out = "";
  for (const match of text.matchAll(quoted)) {
    out += shorten(text.slice(cursor, match.index)) + match[0];
    cursor = match.index + match[0].length;
  }
  return out + shorten(text.slice(cursor));
}

const sameText = text => String(text || "").trim().replace(/\s+/gu, " ").toLowerCase();
const escapePattern = text => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const protectedFact = /\b(no|not|never|neither|nor|only|without|before|after|since|ago|yesterday|tomorrow|midnight|years?|months?|days?|had|used to|because|therefore|unless|until|despite|although|knows?|knew|believes?|realizes?|remembers?|forgot|secret|hidden|concealed|lining|addressed|belongs?|belonging|owner|code|password|evidence|invitation|promise|must|might|may|would|could)\b|\b\w+n['’]t\b/i;
const qualifiedAction = /\b(?:that|which|who|whose|forged|counterfeit|fake|stolen|poisoned|false|original|missing|deceive|mislead|betray|trick|prevent|prove|avoid|distract)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\b\d+\b|\b[\p{L}]+['’]s\b|\b(?:her|his|their|my|your|our)\s+(?!(?:hands?|palm|feet|face|head|eyes|arms?|shoulder)\b)\w+/iu;
const visualVerb = /^(?:arrives?|waits?|walks?|runs?|stands?|sits?|kneels?|looks?|turns?|points?|holds?|carries|carry|carrying|steps?|enters?|opens?|closes?|takes?|accepts?|gives?|hands?|lifts?|raises?|lowers?|unlocks?|locks?|reaches?|catches?|pulls?|pushes?|touches?|places?|sets?|smiles?|nods?|waves?|embraces?|hugs?|begins? tending|tends?)\b/i;
const finishClause = text => { const raw = text.trim().replace(/^[,;]\s*|[;]\s*$/g, ""), value = raw ? raw[0].toUpperCase() + raw.slice(1) : ""; return value && /[.!?…]$/.test(value) ? value : value ? value + "." : ""; };

/** Retain uncertain/hidden/qualified facts; omit only recognizable visible
 * action by people actually in this panel. Returned text keeps source mapping. */
export function adaptMangaNarration(part, { personas = [], cast = part.cast || [] } = {}) {
  if (typeof part.displayText === "string") return part.displayText ? [{ kind: part.displayKind || "caption", text: part.displayText, thinkerId: part.thinkerId }] : [];
  const original = String(part.text || "").trim();
  if (!original) return [];
  const people = personas.filter(person => cast.includes(person.id) && person.name?.trim());
  if (!people.length) return [{ kind: "caption", text: original }];
  const names = people.map(person => escapePattern(person.name)).join("|");
  const plural = people.length >= 2 ? "|the two(?: new allies)?|both" : "";
  const subject = new RegExp(`^(?:${names}${plural})(?:,\\s*[^,]+,)?\\s+`, "i");
  const namedStart = `(?:${names}|(?:the )?(?:two|both)(?: new allies)?|he|she|they)`;
  const separator = new RegExp(`;\\s*|,?\\s+(?:and|while)\\s+(?=${namedStart}\\b)`, "gi");
  const out = [];
  for (const raw of original.split(separator)) {
    const clause = raw.trim(); if (!clause) continue;
    const thought = clause.match(new RegExp(`^(${names})\\s+thinks(?:\\s+to (?:herself|himself|themself|themselves))?\\s*(?:[:,]\\s*|that\\s+)?(.+)$`, "i"));
    if (thought && !/[“”"]/.test(thought[2])) {
      out.push({ kind: "thought", text: finishClause(thought[2]), thinkerId: people.find(person => person.name.toLowerCase() === thought[1].toLowerCase())?.id });
      continue;
    }
    // Literal clues, negation, causal information and history cannot be inferred
    // reliably from an illustration. Never remove their complete clauses.
    const qualifiers = people.length >= 2 ? clause.replace(/^the two(?: new allies)?\s+/i, "") : clause;
    if (/[“”"‘]/u.test(clause) || protectedFact.test(clause) || qualifiedAction.test(qualifiers)) {
      // The carrier/action is visible; the envelope's addressee is not. Extract
      // this complete object phrase only when no negation/exception qualifies it.
      const object = clause.match(/\b(?:carrying|carries|holds?|holding|receives?|with)\s+((?:an?|the)\s+[^;]+\b(?:addressed|belonging)\s+to\s+[^;]+)$/i);
      const prefix = object ? clause.slice(0, object.index) : "";
      const addressed = object && subject.test(clause) && visualVerb.test(clause.replace(subject, ""))
        && !protectedFact.test(prefix) && !qualifiedAction.test(prefix)
        && !/\b(no|not|never|only|without|neither|nor)\b|n['’]t\b/i.test(clause)
        ? object[1].replace(/\s+in\s+(?:(?:her|his|their)\s+)?hands?[.!?]?$/i, "") : null;
      out.push({ kind: "caption", text: finishClause(addressed || clause) });
      continue;
    }
    const trust = clause.match(new RegExp(`^(Trusting\\s+(?:${names})),\\s*(.+)$`, "i"));
    let action = clause;
    if (trust) { out.push({ kind: "caption", text: finishClause(trust[1]) }); action = trust[2]; }
    const start = action.match(subject);
    if (start && visualVerb.test(action.slice(start[0].length))) continue;
    if (/^(?:rain falls?|snow falls?|wind blows?|water flows?|light spills?|the sun rises?|the shadows? stretch(?:es)?)\b/i.test(action)) continue;
    out.push({ kind: "caption", text: finishClause(action) });
  }
  return out;
}

/** Source-addressed entries for one existing panel. Scene titles are authoring
 * metadata, not narration; they remain on the timeline and in the Stager. */
export function mangaLetteringEntries(beat, options = {}) {
  if (Array.isArray(beat.pacedLettering)) return beat.pacedLettering;
  const entries = (beat.segments || [beat]).flatMap(part => [
    ...adaptMangaNarration(part, { ...options, cast: part.cast || beat.cast || [] }).map(entry => ({ ...entry, sourceText: part.sourceText ?? part.text, part })),
    ...(part.dialogue || []).map(line => ({ kind: line.kind === "thought" || line.thought ? "thought" : line.kind === "caption" ? "caption" : "dialogue",
      text: line.displayText ?? line.text, sourceText: line.sourceText ?? line.source ?? line.text, part, line,
      ...(line.kind === "thought" || line.thought ? { thinkerId: line.speakerId } : {}), literal: line.kind === "caption" })),
  ]);
  // Keep every utterance beside its authored segment. Visual placement follows
  // this order; it must not rearrange the exchange to avoid a face.
  const seen = new Map();
  return entries.filter(entry => {
    // Keep purposeful repetition at different source locations or by different
    // speakers. Only duplicated representations of the same source are removed.
    const address = !entry.line
      ? ["caption", entry.part.paraIndex, entry.part.sentence]
      : ["dialogue", entry.line.speakerId, entry.line.para, entry.line.sentence, entry.line.lineIndex];
    const key = JSON.stringify([...address, sameText(entry.text)]);
    const original = entry.line || entry.part;
    if (seen.get(key) === original) return false;
    seen.set(key, original); return true;
  }).map(entry => ({ ...entry, text: entry.literal || typeof entry.part.displayText === "string" || typeof entry.line?.displayText === "string" ? entry.text
    : conciseMangaText(entry.text, { dialogue: entry.kind === "dialogue" }) }));
}
