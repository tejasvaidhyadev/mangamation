import { browserAI } from "../ai/connection.js";
import { requestOutline, requestScene, continueStory } from "../ai/story-generator.js";

const SETTINGS_KEY = "mangamation.writing.ai";
export const ai = {
  ...browserAI.status(),
  enabled: (() => {
    try {
      return localStorage.getItem(SETTINGS_KEY) !== "off";
    } catch {
      return true;
    }
  })(),
};
browserAI.subscribe((status) => Object.assign(ai, status));
export function setAIEnabled(on) {
  ai.enabled = on;
  try {
    localStorage.setItem(SETTINGS_KEY, on ? "on" : "off");
  } catch {
    /* preferences are optional */
  }
}
// When the app runs from the dev server on this computer (npm run dev with
// MANGAMATION_OPENAI_KEY_FILE set), connect with the key the dev server
// provides. Opened as a file or from anywhere else, nothing is requested; the
// built app served by npm start asks too, but that server never answers with a key.
let localKeyTried = null;
function connectLocalKey() {
  const loc = globalThis.location;
  if (!loc || !/^https?:$/.test(loc.protocol) || !["127.0.0.1", "localhost"].includes(loc.hostname)) return Promise.resolve();
  return (localKeyTried ??= fetch("/__local/openai-key", { cache: "no-store", credentials: "omit" })
    .then(async (res) => {
      if (!res.ok || browserAI.status().configured) return;
      const key = (await res.text()).trim();
      if (key) browserAI.connect(key);
    })
    .catch(() => {}));
}
export async function refreshAIStatus() {
  await connectLocalKey();
  Object.assign(ai, browserAI.status());
  return ai;
}
export const useAI = () => ai.configured && ai.enabled;
export function connectKey(key) {
  browserAI.connect(key);
  setAIEnabled(true);
  return ai;
}
export const forgetKey = () => browserAI.disconnect();
export const onAIChange = (listener) => browserAI.subscribe(listener);
export const aiSuggest = (body, signal) => browserAI.suggest(body, signal);
export const aiInfer = (body, signal) => browserAI.infer(body, signal);
export const aiRevise = (body, signal) => browserAI.revise(body, signal);
export const imageStatus = () => browserAI.status();
export const generateImage = (body, signal) => browserAI.generate(body, signal);
// Generate a story with AI: the outline, one scene, or the empty scenes of a story.
export const aiOutline = (brief, signal) => requestOutline(browserAI, brief, signal);
export const aiScene = (outline, index, done, signal) => requestScene(browserAI, outline, index, done, signal);
export const aiContinueStory = (project, opts) => continueStory(browserAI, project, opts);
