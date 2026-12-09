/** Only an explicit authored form overrides the human drawing defaults. */
export function isNonhumanPersona(persona) {
  const name = String(persona?.name || "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = name ? new RegExp(`^${name}\\s+is\\s+(?:(?:a|an)\\s+)?non[- ]?human\\b`, "i") : null;
  return [persona?.description, persona?.role].some(value => {
    // Form declarations describe this persona. A nonhuman animal being studied
    // or a robot carried by a person must not change that person's anatomy.
    const text = String(value || "").trim();
    return /^(?:form\s*:\s*)?(?:(?:a|an)\s+)?non[- ]?human\b/i.test(text) || !!named?.test(text);
  });
}

export const NONHUMAN_LETTERING = "Draw no text, letters, dialogue balloons, captions, sound effects, signature or panel border. Empty balloon-shaped forms are allowed only when they are part of an explicitly described nonhuman character's body, never lettering containers.";
export const NONHUMAN_FORM = "Preserve the authored nonhuman body and identifying features; do not impose human hair, clothing or anatomy that the author did not specify.";
