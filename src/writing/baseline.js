// Chat-driven baseline for the planned study (proposal §4): the same model as the
// Writing view, reached only through conversation, with a plain draft box.

import { logEvent, studyLog, startSession, summary, exportLog } from "./study-log.js";
import { refreshAIStatus, connectKey, ai } from "./writing-ai.js";

const $ = (id) => document.getElementById(id);
const DRAFT_KEY = "mangamation.baseline.draft";
const CHAT_KEY = "mangamation.baseline.chat";
let messages = (() => { try { return JSON.parse(localStorage.getItem(CHAT_KEY)) || []; } catch { return []; } })();
let busy = false;
const save = () => { try { localStorage.setItem(CHAT_KEY, JSON.stringify(messages)); localStorage.setItem(DRAFT_KEY, $("b-draft").value); } catch { /* memory only */ } };

if (studyLog().condition !== "baseline-chat") startSession(studyLog().participant, "baseline-chat");
$("b-pid").value = studyLog().participant;
try { $("b-draft").value = localStorage.getItem(DRAFT_KEY) || ""; } catch { /* empty */ }

function render() {
  const box = $("b-messages");
  box.replaceChildren(...messages.map((m, i) => {
    const el = document.createElement("div");
    el.className = "b-msg " + m.role;
    const text = document.createElement("div");
    text.textContent = m.content;
    el.append(text);
    if (m.role === "assistant") {
      const ins = document.createElement("button");
      ins.type = "button";
      ins.textContent = "Insert into draft";
      ins.onclick = () => {
        const d = $("b-draft");
        d.value = [d.value.trim(), m.content.trim()].filter(Boolean).join("\n\n");
        save();
        logEvent("chat_insert", { message: i });
      };
      el.append(ins);
    }
    return el;
  }));
  if (!messages.length) box.innerHTML = '<p class="b-hint">Start by telling the assistant about your characters and the two scenes you want to write.</p>';
  box.scrollTop = box.scrollHeight;
  $("b-send").disabled = busy;
  $("b-regen").disabled = busy || !messages.some((m) => m.role === "assistant");
  $("b-send").textContent = busy ? "Waiting…" : "Send";
}
async function ask() {
  busy = true;
  render();
  try {
    const r = await fetch("/api/writing/chat", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: messages.slice(-40), draft: $("b-draft").value.slice(0, 40000) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "The model could not answer.");
    messages.push({ role: "assistant", content: j.reply });
  } catch (err) {
    $("b-status").textContent = err.message;
  }
  busy = false;
  save();
  render();
}
$("b-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("b-input").value.trim();
  if (!v || busy) return;
  messages.push({ role: "user", content: v });
  $("b-input").value = "";
  logEvent("chat_prompt", { length: v.length });
  ask();
});
$("b-input").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) $("b-form").requestSubmit(); });
$("b-regen").addEventListener("click", () => {
  if (busy) return;
  while (messages.length && messages.at(-1).role === "assistant") messages.pop();
  if (!messages.length) return;
  logEvent("chat_regenerate");
  ask();
});
let editTimer = null;
$("b-draft").addEventListener("input", () => {
  save();
  clearTimeout(editTimer);
  editTimer = setTimeout(() => logEvent("text_edit", { length: $("b-draft").value.length }), 1500);
});
$("b-new").addEventListener("click", () => {
  startSession($("b-pid").value.trim(), "baseline-chat");
  messages = [];
  $("b-draft").value = "";
  save();
  render();
  $("b-status").textContent = "New session started.";
});
$("b-pid").addEventListener("change", () => { studyLog().participant = $("b-pid").value.trim(); logEvent("participant_set"); });
$("b-export").addEventListener("click", () => { exportLog(); $("b-status").textContent = `Exported ${studyLog().events.length} events · ${JSON.stringify(summary())}`; });

refreshAIStatus().then(() => {
  if (ai.configured) { $("b-status").textContent = `Connected to ${ai.model}.`; return; }
  const status = $("b-status");
  status.innerHTML = "";
  const input = Object.assign(document.createElement("input"), { type: "password", placeholder: "OpenAI API key (kept in the local server’s memory)" });
  const btn = Object.assign(document.createElement("button"), { type: "button", textContent: "Connect" });
  btn.onclick = async () => { try { await connectKey(input.value); status.textContent = `Connected to ${ai.model}.`; } catch (err) { status.textContent = err.message; } };
  status.append("No model connected. ", input, btn);
});
render();
