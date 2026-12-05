import { createImageService } from "./image-service.js";
import { createWritingService } from "./writing-service.js";

// The SDK client owns the key in memory. Nothing here uses browser storage,
// project data, an environment file or a proxy. Reloading the page forgets it.
export function createBrowserAI({ clientFactory } = {}) {
  const images = createImageService({ clientFactory });
  const writing = createWritingService({ getClient: images.client });
  const listeners = new Set();
  const status = () => ({
    ...images.status(),
    ...writing.status(),
    busy: images.status().busy || writing.status().busy,
  });
  const changed = () => {
    for (const listener of listeners) listener(status());
  };
  const idle = () => {
    if (status().busy)
      throw new Error(
        "Wait for the current OpenAI request to finish before changing the key.",
      );
  };
  return {
    status,
    connect(key) {
      idle();
      images.connect(typeof key === "string" ? key.trim() : key);
      changed();
      return status();
    },
    disconnect() {
      idle();
      images.disconnect();
      changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    infer: writing.infer,
    suggest: writing.suggest,
    revise: writing.revise,
    structured: writing.structured,
    generate: images.generate,
  };
}

export const browserAI = createBrowserAI();
