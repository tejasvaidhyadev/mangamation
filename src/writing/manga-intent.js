// Only clear scene-wide directions affect the page treatment. The full Visual
// notes still reach the image model; ambiguous prose is never reduced to a tag.
const STYLES = {
  quiet: { label: "Quiet", words: /\b(quiet|calm|peaceful|still|contemplative)\b/i, border: 1.8, pause: 1.18,
    direction: "Use restrained linework, open negative space and an unhurried composition. Keep the authored setting and action visible." },
  gentle: { label: "Gentle / romantic", words: /\b(gentle|tender|romantic|warm|intimate)\b/i, border: 2, pause: 1.12,
    direction: "Use delicate ink, soft screentones and intimate spacing. Convey warmth through the authored expressions; do not invent romantic actions or props." },
  tense: { label: "Tense / suspenseful", words: /\b(tense|suspenseful|ominous|eerie|suspense|noir)\b/i, border: 3.6, pause: 1.05,
    direction: "Use controlled contrast, deliberate shadows and suspenseful negative space. Preserve readable faces and clues; do not invent threats or events." },
  energetic: { label: "Energetic", words: /\b(energetic|dynamic|fast[- ]paced|urgent|explosive)\b/i, border: 4, pause: 1,
    direction: "Use assertive ink and directional composition. Add motion accents only to movement actually described in this panel." },
  dreamlike: { label: "Dreamlike", words: /\b(dreamlike|dreamy|ethereal|surreal)\b/i, border: 1.5, pause: 1.18,
    direction: "Use airy screentones, soft transitions and spacious composition. Keep character identity and authored objects intact; do not invent a dream sequence." },
};

export function visualIntent(notes = "") {
  const found = new Set(), excluded = new Set();
  const unquoted = notes.replace(/"[^"]*"|“[^”]*”|'[^']*'/g, "");
  for (const raw of unquoted.split(/[.;\n]|\bthen\b/i)) {
    const clause = raw.trim();
    if (!clause) continue;
    // A quiet character, a warm coat or a sentence inside a quotation is not
    // a request to change the style of the whole scene.
    const matches = Object.entries(STYLES).filter(([, style]) => style.words.test(clause));
    if (/\b(no|not|never|without|avoid|rather|instead)\b|n['’]t\b/i.test(clause)) {
      for (const [id] of matches) excluded.add(id);
      continue;
    }
    const subject = "(?:mood|tone|atmosphere|pacing|style)";
    const directed = new RegExp(`^${subject}\\s*(?::|=)`, "i").test(clause)
      || matches.some(([, style]) => {
        const cue = style.words.exec(clause)[0];
        return new RegExp(`^(?:(?:use|keep)\\s+)?(?:(?:a|an)\\s+)?${cue}\\s+${subject}\\b|^${subject}\\s+(?:(?:is|should be)\\s+)?${cue}\\b|^(?:make|keep)\\s+(?:(?:the|a|an|this)\\s+)?(?:scene|panel|${subject})\\s+(?:(?:feel|look|be)\\s+)?${cue}\\b`, "i").test(clause);
      });
    const standalone = matches.length === 1 && clause.replace(matches[0][1].words, "").trim() === "";
    if (directed || standalone) for (const [id] of matches) found.add(id);
  }
  if (found.size !== 1 || excluded.has([...found][0])) return null;
  const id = [...found][0];
  return { id, ...STYLES[id] };
}

export function intentBorder(beat, inset = false) {
  return STYLES[beat.intent]?.border ?? (beat.kind === "action" ? 3.6 : beat.kind === "reveal" ? 3.2 : inset ? 2.6 : 2.8);
}
export const intentPause = beat => STYLES[beat.intent]?.pause ?? 1;
export function intentDirection(intent) {
  const style = STYLES[intent];
  return style ? `Author's visual intent: ${style.label}. ${style.direction} This treatment takes precedence over generic stylistic embellishments; retain the specified Shot and Moment.` : "";
}
