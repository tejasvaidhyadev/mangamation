import { validateProject } from "./model.js";

/** Restore saved work before considering legacy data or a new starter. */
export async function openStartupProject(library, { createDefault, readLegacy } = {}) {
  const current = await library.current();
  if (current) return current;

  let legacy = null;
  try {
    legacy = await readLegacy?.();
  } catch {
    // Older browser storage is optional; library failures still reach the caller.
  }
  const initial = legacy
    ? validateProject(JSON.parse(legacy), { restoreSuggestions: true })
    : await createDefault();
  return library.create(initial);
}
