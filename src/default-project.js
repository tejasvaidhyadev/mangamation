import snapshot from "../docs/default-project.mangamation.json" with { type: "json" };
import { validateProject } from "./model.js";

/** Validation clones the bundled book so edits never change the starter. */
export function defaultProject() {
  return validateProject(snapshot, { restoreSuggestions: true });
}
