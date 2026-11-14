// Client for the two Writing view model routes. Every call is explicit (a button
// press) and every result becomes a suggestion; on any failure the caller falls
// back to the offline rules in writing-rules.js.

const SETTINGS_KEY = "mangamation.writing.ai";
export const ai = {
  configured: false,
  model: null,
  enabled: (() => { try { return localStorage.getItem(SETTINGS_KEY) !== "off"; } catch { return true; } })(),
};
export function setAIEnabled(on) {
  ai.enabled = on;
  try { localStorage.setItem(SETTINGS_KEY, on ? "on" : "off"); } catch { /* storage unavailable */ }
}
export async function refreshAIStatus() {
  try {
    const r = await fetch("/api/story/status", { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      ai.configured = !!j.configured;
      ai.model = j.model || null;
    } else ai.configured = false;
  } catch { ai.configured = false; }
  return ai;
}
export const useAI = () => ai.configured && ai.enabled;
export async function connectKey(apiKey) {
  const r = await fetch("/api/image-models/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "The key could not be connected.");
  return refreshAIStatus();
}
async function post(path, body, signal) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The writing model could not answer (${r.status}).`);
  return j;
}
export const aiSuggest = (body, signal) => post("/api/writing/suggest", body, signal);
export const aiInfer = (body, signal) => post("/api/writing/infer", body, signal);
