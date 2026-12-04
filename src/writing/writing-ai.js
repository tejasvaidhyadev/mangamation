import { browserAI } from "../ai/connection.js";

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
export async function refreshAIStatus() {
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
export const imageStatus = () => browserAI.status();
export const generateImage = (body, signal) => browserAI.generate(body, signal);
