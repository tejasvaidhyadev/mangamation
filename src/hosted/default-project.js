import { validateProject } from "../model.js";
import { loadExample } from "./example-projects.js";

export async function defaultProject(options) {
  return validateProject(await loadExample("default", options), { restoreSuggestions: true });
}
