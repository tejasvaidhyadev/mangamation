// Offline rules for the Writing view's two coupling directions.
// They keep the prototype usable without an API key and serve as the
// fallback when the model is unavailable. Deliberately small and explicit.

export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const splitSentences = (text) =>
  (text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?…]["”’)]?)\s+(?=["“(]?[\p{Lu}0-9])/u)
    .map((x) => x.trim())
    .filter(Boolean);

const SYN = {
  ally: "allies", allies: "allies", allied: "allies", partners: "allies", companions: "allies",
  mentor: "mentor", mentors: "mentor", teacher: "mentor",
  rival: "rivals", rivals: "rivals", enemy: "enemies", enemies: "enemies",
  pursues: "pursues", pursue: "pursues", follows: "pursues", hunts: "pursues", chases: "pursues",
  unknown: "unknown", strangers: "strangers", stranger: "strangers",
  friend: "friends", friends: "friends", family: "family", siblings: "family",
  lovers: "lovers", protects: "protects", betrays: "betrays", distrust: "distrust",
};
export const normLabel = (l) => SYN[(l || "").trim().toLowerCase()] || (l || "").trim().toLowerCase();

const T = {
  allies: ["{AB} agree to travel together.", "{A} and {B} decide to face what comes next side by side.", "{A} and {B} become allies."],
  mentor: ["{A} has been guiding {B} for a long time.", "{A} takes {B} under their wing.", "{A} begins to teach {B} what they know."],
  rivals: ["From that moment, {A} and {B} are rivals.", "{A} and {B} size each other up as rivals.", "{AB} become rivals."],
  enemies: ["{A} and {B} turn against each other.", "There is no going back: {A} and {B} are enemies now."],
  pursues: ["{A} follows {B} at a distance.", "{A} sets out after {B}.", "{A} keeps {B} in sight, unseen."],
  strangers: ["{A} and {B} are still strangers to each other.", "{B} does not yet know who {A} is."],
  unknown: ["{B} does not yet know who {A} is.", "{A} is still a stranger to {B}."],
  friends: ["{A} and {B} become friends.", "Something like friendship begins between {A} and {B}."],
  family: ["{A} and {B} learn they are family.", "{A} and {B} share the same blood."],
  lovers: ["{A} and {B} fall for each other.", "Neither {A} nor {B} can look away from the other."],
  protects: ["{A} vows to protect {B}.", "{A} steps in front of {B}, shielding them."],
  betrays: ["{A} betrays {B}.", "{A} turns on {B} when it matters most."],
  distrust: ["Trust between {A} and {B} begins to fracture.", "{A} no longer trusts {B}."],
  _default: ["{A} and {B} are now {label}.", "What lies between {A} and {B} becomes {label}."],
  _removed: ["{A} and {B} part ways.", "Whatever bound {A} and {B} is gone."],
  _joins: ["{X} enters the story.", "Someone new appears: {X}.", "{X} arrives."],
  _leaves: ["{X} leaves the story.", "{X} is gone."],
};
const fill = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const mentionsName = (text, name) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(name)}(?![\\p{L}\\p{N}_])`, "u").test(text || "");

/** Graph → text: one sentence for one change. `variant` cycles alternatives (Regenerate). */
export function sentenceForChange(nameOf, change, { prevText = "", variant = 0 } = {}) {
  if (change.type === "persona_added" || change.type === "persona_removed") {
    const list = change.type === "persona_added" ? T._joins : T._leaves;
    return fill(list[variant % list.length], { X: nameOf(change.personaId) });
  }
  const A = nameOf(change.from);
  const B = nameOf(change.to);
  const both = mentionsName(prevText, A) && mentionsName(prevText, B);
  const list = change.type === "relation_removed" ? T._removed : T[normLabel(change.label)] || T._default;
  return cap(fill(list[variant % list.length], { A, B, AB: both ? "They" : `${A} and ${B}`, label: (change.label || "").toLowerCase() }));
}

// ------------------------------------------------------------ text → graph
const RULES = [
  { label: "Rivals", mutual: true, re: /\b(ambush\w*|attack\w*|duel\w*|rival\w*|challeng\w*|fight\w*|fought|clash\w*|oppos\w*)\b/iu },
  { label: "Pursues", mutual: false, re: /\b(follow\w*|pursu\w*|chas(?:e|es|ed|ing)|stalk\w*|hunt\w*|track(?:s|ed|ing)?|tail(?:s|ed|ing))\b/iu },
  { label: "Enemies", mutual: true, re: /\b(enem\w*|hate[sd]?|hating|despis\w*)\b/iu },
  { label: "Betrays", mutual: false, re: /\b(betray\w*|double-cross\w*|deceiv\w*)\b/iu },
  { label: "Distrust", mutual: true, re: /\b(no longer trust\w*|distrust\w*|cannot trust|can['’]t trust)\b/iu },
  { label: "Mentor", mutual: false, re: /\b(mentor\w*|teach\w*|taught|train(?:s|ed|ing)?|apprentic\w*)\b/iu },
  { label: "Protects", mutual: false, re: /\b(protect\w*|shield\w*|guard(?:s|ed|ing)?|defend\w*)\b/iu },
  { label: "Lovers", mutual: true, re: /\b(in love|fall(?:s)? for|fell for|kiss\w*|marr(?:y|ies|ied))\b/iu },
  { label: "Family", mutual: true, re: /\b(sibling\w*|brother|sister|cousin)\b/iu },
  { label: "Friends", mutual: true, re: /\b(befriend\w*|friends?|friendship)\b/iu },
  { label: "Allies", mutual: true, re: /\b(ally|allies|allied|alliance|together|join(?:s|ed)? forces|team(?:s|ed)? up|help(?:s|ed|ing)?|rescu\w*|sav(?:e|es|ed|ing))\b/iu },
];
const STOP = new Set(
  ("The A An And But Or So Then When While After Before As At On In Into Of From To By With Without Under Over Through Across Behind Beyond " +
    "He She They It We I You His Her Their Its Our My Your This That These Those There Here Who What Where Why How Which " +
    "Suddenly Meanwhile Later Soon Now Once Still Yet Even Only Just Also Finally Night Morning Evening Chapter Scene Something Someone Nobody Everyone " +
    "Thank Let Yes No Not Oh Ah Hey Well Please Come Go Look Wait Stop Run Persona").split(" "),
);
const NEGATED = /\b(not|never|no longer|aren['’]t|isn['’]t|cannot|can['’]t|won['’]t)\b/iu;
const PLURAL_OBJECT = /^\S+(?:\s+\w+){0,2}?\s+(them|both|the two|the pair)\b/iu;

export function findMentions(people, sentence) {
  const found = [];
  for (const p of people) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])(${escapeRe(p.name)})(?![\\p{L}\\p{N}_])`, "gu");
    let m;
    while ((m = re.exec(sentence))) {
      // "A" followed by a lowercase word is the article ("A rival appears") unless that word
      // reads as a verb ("A helps", "A arrived", "A is").
      if (p.name === "A") {
        const next = sentence.slice(m.index + 1).match(/^\s+(\p{Ll}[\p{L}'-]*)/u)?.[1];
        const verb = next && (/^(is|was|has|had|will|would|can|could|must|does|did|and|never|still|then)$/.test(next) || (/(s|ed)$/.test(next) && !/(ss|us|is)$/.test(next)));
        if (next && !verb) continue;
      }
      found.push({ id: p.id, idx: m.index, len: m[1].length });
    }
  }
  return found.sort((a, b) => a.idx - b.idx);
}

function findNewNames(people, sentence) {
  const known = new Set(people.flatMap((p) => [p.name, ...p.name.split(/\s+/)]));
  const out = [];
  const re = /(?<![\p{L}\p{N}_])(\p{Lu}[\p{L}'-]*)(?![\p{L}\p{N}_])/gu;
  let m;
  while ((m = re.exec(sentence))) {
    const w = m[1];
    if (known.has(w) || STOP.has(w) || w === "A" || w === "I") continue;
    const before = sentence.slice(0, m.index).trimEnd();
    const sentenceStart = before === "" || /[.!?:"“]$/.test(before);
    if (sentenceStart && w.length > 1) continue;
    if (w.length > 1 && w === w.toUpperCase()) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * Infer graph edits from new passages.
 * @param people   [{id, name}] every known persona
 * @param net      the relation net in force ({personaIds, relations:[{from,to,label}]})
 * @param passages new text
 * @param context  earlier text, used only to resolve "them"/"the two"
 * @returns {newPersonas:[{tempId,name,description}], relations:[{from,to,label,mutual,evidence}]}
 */
export function inferFromText(people, net, passages, context = []) {
  const newPersonas = [];
  const relations = [];
  let recent = [];
  for (const sentence of context.flatMap(splitSentences)) for (const m of findMentions(people, sentence)) recent.push(m.id);

  const pairTaken = (a, b) => relations.some((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a));
  const existing = (a, b) => (net?.relations || []).find((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a));

  for (const text of passages) {
    for (const sentence of splitSentences(text)) {
      for (const w of findNewNames(people.concat(newPersonas.map((n) => ({ id: n.tempId, name: n.name }))), sentence)) {
        const role = (sentence.match(new RegExp(`${escapeRe(w)},\\s+(an?\\s+[\\p{Ll} ]+?)(?:\\s+who\\b|[,.;]|$)`, "u")) || [])[1];
        newPersonas.push({ tempId: "new-" + w.replace(/\W+/g, "_"), name: w, description: role ? cap(role) + "." : "" });
      }
      const everyone = people.concat(newPersonas.map((n) => ({ id: n.tempId, name: n.name })));
      const ments = findMentions(everyone, sentence);
      const ids = [...new Set(ments.map((m) => m.id))];
      const negated = NEGATED.test(sentence);
      for (const rule of RULES) {
        const m = sentence.match(rule.re);
        if (!m) continue;
        if (negated && rule.label !== "Distrust") continue;
        const at = m.index;
        const passive = sentence.slice(at).match(/^\S+\s+by\s+([\p{L}'-]+)/u);
        let agent = passive ? ments.find((x) => sentence.slice(x.idx, x.idx + x.len) === passive[1])?.id : null;
        agent ||= [...ments].reverse().find((x) => x.idx < at)?.id || ids[0];
        if (!agent) continue;
        let patients;
        if (PLURAL_OBJECT.test(sentence.slice(at))) {
          const pool = [...recent, ...ments.filter((x) => x.idx < at).map((x) => x.id)].filter((id) => id !== agent);
          patients = [...new Set(pool.reverse())].slice(0, 2);
        } else {
          const other = ids.find((id) => id !== agent && ments.some((x) => x.id === id && x.idx < at)) || ids.find((id) => id !== agent);
          patients = other ? [other] : [];
        }
        for (const patient of patients) {
          if (pairTaken(agent, patient)) continue;
          const ex = existing(agent, patient);
          if (ex && normLabel(ex.label) === normLabel(rule.label)) continue;
          relations.push({ from: agent, to: patient, label: rule.label, mutual: rule.mutual, evidence: m[0] });
        }
      }
      for (const m of ments) recent.push(m.id);
    }
  }
  return { newPersonas: newPersonas.filter((n) => relations.some((r) => r.from === n.tempId || r.to === n.tempId) || passages.some((t) => mentionsName(t, n.name))), relations };
}
