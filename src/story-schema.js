const string = (maxLength) => ({ type: "string", maxLength });
const strings = (maxItems, maxLength) => ({
  type: "array",
  maxItems,
  items: string(maxLength),
});
const object = (properties) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
export const scopeSchema = object({
  purpose: string(2000),
  setting: string(1000),
  conflict: string(2000),
  beats: strings(8, 800),
  ending: string(2000),
  boundaries: string(2000),
});
export const revisionSchema = object({
  summary: string(2000),
  draft: { ...string(20000), minLength: 1 },
  scope: scopeSchema,
  relationshipUpdates: {
    type: "array",
    maxItems: 30,
    items: object({
      from: string(80),
      to: string(80),
      label: { ...string(120), minLength: 1 },
      reason: string(1000),
    }),
  },
  questions: strings(8, 1000),
});
// A second validation boundary protects imports, mocked responses, and provider errors.
export function matchesSchema(value, schema) {
  if (schema.enum) return schema.enum.includes(value);
  if (schema.type === "string")
    return (
      typeof value === "string" &&
      value.length <= schema.maxLength &&
      (!schema.minLength || value.trim().length >= schema.minLength)
    );
  if (schema.type === "array")
    return (
      Array.isArray(value) &&
      (!schema.minItems || value.length >= schema.minItems) &&
      value.length <= schema.maxItems &&
      value.every((item) => matchesSchema(item, schema.items))
    );
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => key in schema.properties) &&
    schema.required.every((key) =>
      matchesSchema(value[key], schema.properties[key]),
    )
  );
}
export const sceneSyncSchema = object({
  summary: string(2000),
  draft: string(20000),
  scope: scopeSchema,
  newPersonas: {
    type: "array",
    maxItems: 12,
    items: object({
      id: string(80),
      name: string(80),
      role: string(160),
      description: string(600),
      evidence: string(2000),
    }),
  },
  relationshipUpdates: {
    type: "array",
    maxItems: 60,
    items: object({
      from: string(80),
      to: string(80),
      operation: { type: "string", enum: ["set", "remove"] },
      label: string(120),
      evidence: string(2000),
      reason: string(1000),
    }),
  },
  panelPlan: {
    type: "array",
    maxItems: 12,
    items: object({
      source: { ...string(6000), minLength: 1 },
      beat: { ...string(500), minLength: 1 },
      visual: { ...string(1600), minLength: 1 },
      shot: { type: "string", enum: ["wide", "close", "two-shot"] },
      cast: strings(12, 80),
      focus: string(80),
      caption: string(2000),
      dialogue: string(3000),
    }),
  },
  questions: strings(8, 1000),
});
// Constrain model identifiers at generation time, before semantic validation.
export function sceneSyncOutputSchema(context, authority, direction = "") {
  const schema = structuredClone(sceneSyncSchema);
  const newIds = Array.from({ length: 12 }, (_, i) => `new-persona-${i + 1}`);
  const knownIds = context.personas.map((p) => p.id);
  const allowedIds =
    authority === "graph" ? context.net.personaIds : [...knownIds, ...newIds];
  const identifier = { type: "string", enum: [...new Set(allowedIds)] };
  // An empty graph can still ask a question; it must not produce a panel cast.
  const castIdentifier = allowedIds.length
    ? identifier
    : { type: "string", enum: [""] };
  schema.properties.newPersonas.items.properties.id = {
    type: "string",
    enum: newIds,
  };
  for (const endpoint of ["from", "to"])
    schema.properties.relationshipUpdates.items.properties[endpoint] =
      castIdentifier;
  const panel = schema.properties.panelPlan.items.properties;
  panel.cast.items = castIdentifier;
  panel.focus = {
    type: "string",
    enum: ["", ...new Set(allowedIds)],
    description:
      "One ID from this panel's cast, or an empty string for no single focus. Never a name or the word cast.",
  };
  if (authority === "text" && context.scene.draft.trim() && !direction.trim())
    schema.properties.draft = {
      type: "string",
      enum: [""],
      description:
        "Return an empty string. The app preserves the current draft exactly; ground panels in sceneContext.scene.draft.",
    };
  if (authority === "graph") {
    schema.properties.newPersonas.maxItems = 0;
    schema.properties.relationshipUpdates.maxItems = 0;
  }
  return schema;
}
export class SceneSyncValidationError extends Error {}
const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
function containsExcerpt(source, quote) {
  const normalized = normalize(quote);
  if (!normalized) return false;
  if (source.includes(normalized)) return true;
  // Models sometimes wrap verbatim evidence in quotation marks. Accept only
  // one matched outer pair, and only if the entire inner excerpt is present.
  const closing = { '"': '"', "'": "'", "“": "”", "‘": "’" }[normalized[0]];
  const inner = normalized.slice(1, -1).trim();
  return Boolean(
    closing && normalized.at(-1) === closing && inner && source.includes(inner),
  );
}
const pair = (r) => [r.from, r.to].sort().join(":");
export function validateSceneSync(
  value,
  context,
  authority,
  direction = "",
  baseline = { relations: [] },
) {
  if (!matchesSchema(value, sceneSyncSchema))
    throw new SceneSyncValidationError(
      "The model returned an incomplete scene sync.",
    );
  if (
    authority === "text" &&
    context.scene.draft.trim() &&
    !direction.trim() &&
    value.draft !== context.scene.draft
  )
    throw new SceneSyncValidationError(
      "The model changed the authoritative draft. Story-to-graph sync must keep your writing unchanged.",
    );
  if (!value.questions.length && !value.draft.trim())
    throw new SceneSyncValidationError(
      "The model returned an empty scene draft.",
    );
  const source = normalize(
    [
      context.scene.draft,
      context.scene.action,
      context.scene.dialogue,
      direction,
    ].join("\n"),
  );
  const ids = new Set(context.personas.map((p) => p.id)),
    names = new Set(context.personas.map((p) => normalize(p.name)));
  const evidence = (quote) => containsExcerpt(source, quote);
  for (const p of value.newPersonas) {
    if (
      !/^new-[a-zA-Z0-9_-]{1,70}$/.test(p.id) ||
      ids.has(p.id) ||
      !p.name.trim() ||
      names.has(normalize(p.name)) ||
      !evidence(p.evidence) ||
      !normalize(p.evidence).includes(normalize(p.name))
    )
      throw new SceneSyncValidationError(
        "A proposed persona is not grounded in your story.",
      );
    ids.add(p.id);
    names.add(normalize(p.name));
  }
  if (ids.size > 60)
    throw new SceneSyncValidationError(
      "This story supports up to 60 personas.",
    );
  const old = new Map(
      baseline.relations.map((r) => [pair(r), r.label.toLowerCase()]),
    ),
    current = new Map(
      context.net.relationships.map((r) => [pair(r), r.label.toLowerCase()]),
    );
  const protectedPairs = new Set(
    [...new Set([...old.keys(), ...current.keys()])].filter(
      (key) => old.get(key) !== current.get(key),
    ),
  );
  const seen = new Set();
  for (const r of value.relationshipUpdates) {
    const key = pair(r);
    if (
      !ids.has(r.from) ||
      !ids.has(r.to) ||
      r.from === r.to ||
      seen.has(key) ||
      !evidence(r.evidence) ||
      (r.operation === "set" && !r.label.trim())
    )
      throw new SceneSyncValidationError(
        "A relationship proposal lacks valid personas or story evidence.",
      );
    if (
      authority === "merge" &&
      protectedPairs.has(key) &&
      (r.operation === "remove" ? undefined : r.label.toLowerCase()) !==
        current.get(key)
    )
      throw new SceneSyncValidationError(
        "This proposal contradicts a graph edit. Choose which source to keep and Sync again.",
      );
    seen.add(key);
  }
  if (
    authority === "graph" &&
    (value.relationshipUpdates.length || value.newPersonas.length)
  )
    throw new SceneSyncValidationError(
      "Graph-to-story sync must preserve the graph.",
    );
  if (!value.questions.length && !value.panelPlan.length)
    throw new SceneSyncValidationError(
      "The scene needs at least one planned panel.",
    );
  const draft = normalize(value.draft);
  for (const p of value.panelPlan) {
    if (
      authority === "graph" &&
      p.cast.some((id) => !context.net.personaIds.includes(id))
    )
      throw new SceneSyncValidationError(
        "The panel uses a persona outside the authoritative graph.",
      );
    if (
      !containsExcerpt(draft, p.source) ||
      new Set(p.cast).size !== p.cast.length ||
      p.cast.some((id) => !ids.has(id)) ||
      (p.focus && !p.cast.includes(p.focus))
    )
      throw new SceneSyncValidationError(
        "A panel is not grounded in the revised scene and its cast.",
      );
    for (const line of [p.caption, p.dialogue]
      .flatMap((v) => v.split("\n"))
      .filter((v) => v.trim()))
      if (!draft.includes(normalize(line)))
        throw new SceneSyncValidationError(
          "Panel lettering must come from the agreed scene text.",
        );
  }
  return value;
}
export function validateRevision(value, people) {
  if (!matchesSchema(value, revisionSchema))
    throw new Error(
      "The writing model returned an incomplete revision. Try again with clearer direction.",
    );
  const ids = new Set(people.map((p) => p.id)),
    pairs = new Set();
  for (const r of value.relationshipUpdates) {
    const key = [r.from, r.to].sort().join(":");
    if (!ids.has(r.from) || !ids.has(r.to) || r.from === r.to || pairs.has(key))
      throw new Error(
        "The revision contains an unknown or conflicting relationship. Your story has not changed.",
      );
    pairs.add(key);
  }
  return value;
}
