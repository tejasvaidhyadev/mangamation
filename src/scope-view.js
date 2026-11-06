import { esc } from "./art.js";
export function scopeContent(scope) {
  return `<dl class="scope-fields">${[
    ["Purpose", scope.purpose],
    ["Setting", scope.setting],
    ["Conflict", scope.conflict],
    ["Ending", scope.ending],
    ["Keep outside this scene", scope.boundaries],
  ]
    .map(
      ([label, value]) =>
        `<div><dt>${label}</dt><dd>${esc(value || "Not established")}</dd></div>`,
    )
    .join(
      "",
    )}</dl><div class="scope-beats"><strong>Key beats</strong><ol>${scope.beats.map((beat) => `<li>${esc(beat)}</li>`).join("")}</ol></div>${scope.questions?.length ? `<div class="scope-questions"><strong>Questions for you</strong><ul>${scope.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul></div>` : ""}`;
}
