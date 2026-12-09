import { loadHostedExample } from "./load-example.js";

const names = new Set(["default", "test-story", "gulf-example", "gulf-reference-demo", "thought-assets"]);

/** Only requested examples are downloaded; opening saved work never calls this. */
export function loadExample(name, options = {}) {
  if (!names.has(name)) return Promise.reject(new Error(`Unknown example: ${name}`));
  return loadHostedExample(new URL(`examples/${name}.json`, document.baseURI), options);
}
