import testStory from "../docs/test-stories/test-story.mangamation.json" with { type: "json" };
import gulfExample from "../docs/test-stories/mind-the-gulf.mangamation.json" with { type: "json" };
import gulfReferenceDemo from "../docs/test-stories/mind-the-gulf-reference-demo.mangamation.json" with { type: "json" };
import thoughtAssets from "../docs/test-stories/thought-cloud-assets.json" with { type: "json" };
import { copy } from "./model.js";

const examples = { "test-story": testStory, "gulf-example": gulfExample, "gulf-reference-demo": gulfReferenceDemo, "thought-assets": thoughtAssets };

/** The downloadable standalone edition keeps its examples available offline. */
export async function loadExample(name, { onProgress, signal } = {}) {
  signal?.throwIfAborted();
  if (!Object.hasOwn(examples, name)) throw new Error(`Unknown example: ${name}`);
  const result = copy(examples[name]);
  onProgress?.({ stage: "ready", completed: 0, total: 0, loadedBytes: 0, totalBytes: 0 });
  return result;
}
