import { marked } from "marked";
import { activeNet, makeScene, uid, copy } from "./model.js";

export const SCRIPT_EXAMPLE = `# The last train
Mika waits beneath the station clock. The platform is almost empty.

Mika: You came.
Ren: I said I would.

The last train arrives in a wash of light.

# A small promise
Ren puts a folded drawing in Mika's hand.

Ren: Keep a place for me in the next chapter.
Mika: Always.`;

/** Markdown supplies the document structure. Story-specific parsing only identifies speakers. */
export function parseScript(source) {
  if (typeof source !== "string" || !source.trim())
    throw new Error("Paste a script first.");
  if (source.length > 100000)
    throw new Error("Import up to 100,000 characters at a time.");
  const scenes = [];
  let current = null;
  for (const token of marked.lexer(source)) {
    if (token.type === "heading" && token.depth <= 2) {
      current = { title: token.text.slice(0, 160), blocks: [] };
      scenes.push(current);
    } else if (token.type !== "space" && token.type !== "hr") {
      if (!current) {
        current = { title: "Opening scene", blocks: [] };
        scenes.push(current);
      }
      // Keep author text as text; never execute or render imported HTML.
      current.blocks.push((token.text ?? token.raw).trim());
    }
  }
  if (!scenes.length)
    throw new Error("Add at least a scene heading or a paragraph.");
  if (scenes.length > 200)
    throw new Error("Import up to 200 scenes at a time.");
  const names = new Map();
  for (const scene of scenes) {
    if (scene.blocks.join("\n\n").length > 20000)
      throw new Error(
        `“${scene.title}” exceeds 20,000 characters. Split it into more scenes.`,
      );
    scene.beats = scene.blocks.map((block) => {
      const action = [],
        dialogue = [],
        cast = [];
      for (const line of block.split("\n")) {
        const speaker = line.match(
          /^([\p{L}][\p{L}\p{N} .’'_-]{0,49}):\s+(.+)$/u,
        );
        if (speaker) {
          const name = speaker[1].trim();
          names.set(name.toLocaleLowerCase(), name);
          cast.push(name);
          dialogue.push(line);
        } else action.push(line);
      }
      return {
        caption: action.join("\n"),
        dialogue: dialogue.join("\n"),
        cast,
      };
    });
    if (!scene.beats.length)
      scene.beats.push({ caption: "", dialogue: "", cast: [] });
    if (scene.beats.length > 30)
      throw new Error(
        `“${scene.title}” has more than 30 paragraphs. Split it into more scenes.`,
      );
  }
  return {
    scenes,
    names: [...names.values()],
    panelCount: scenes.reduce((n, s) => n + s.beats.length, 0),
  };
}

export function makePanel(values = {}) {
  return {
    id: uid("panel"),
    shot: "wide",
    focus: "",
    caption: "",
    dialogue: "",
    duration: 3,
    motion: "still",
    status: "draft",
    artwork: "",
    illustration: false,
    ...values,
  };
}

export function appendScript(project, parsed) {
  if (project.scenes.length + parsed.scenes.length > 200)
    throw new Error("This project supports 200 scenes.");
  const newNames = parsed.names.filter(
    (name) =>
      !project.personas.some(
        (p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      ),
  );
  if (project.personas.length + newNames.length > 60)
    throw new Error("This project supports 60 characters.");
  let start = Math.max(0, ...project.scenes.map((s) => s.start + s.duration));
  if (start + parsed.scenes.length * 2 > 1000)
    throw new Error(
      "There is not enough space after the last scene. Adjust the timeline first.",
    );
  const n = activeNet(project, start);
  for (const name of newNames) {
    const p = {
      id: uid("person"),
      name,
      role: "",
      description: "",
      color: "#67887c",
      hair: "short",
    };
    project.personas.push(p);
    n.personaIds.push(p.id);
    n.nodes[p.id] = [25 + (n.personaIds.length % 4) * 16, 45];
  }
  const added = [];
  for (const entry of parsed.scenes) {
    const named = new Set(
      entry.beats.flatMap((b) => b.cast).map((v) => v.toLocaleLowerCase()),
    );
    const cast = project.personas
      .filter((p) => named.has(p.name.toLocaleLowerCase()))
      .map((p) => p.id);
    const currentNet = activeNet(project, start);
    for (const id of cast)
      if (!currentNet.personaIds.includes(id)) {
        currentNet.personaIds.push(id);
        currentNet.nodes[id] = [50, 50];
      }
    const s = makeScene(start, 0, cast);
    s.title = entry.title;
    s.draft = entry.blocks.join("\n\n");
    s.action = entry.beats
      .map((b) => b.caption)
      .filter(Boolean)
      .join("\n\n");
    s.dialogue = entry.beats
      .map((b) => b.dialogue)
      .filter(Boolean)
      .join("\n");
    s.panels = entry.beats.map((b) =>
      makePanel({
        caption: b.caption,
        dialogue: b.dialogue,
        focus: cast[0] || "",
      }),
    );
    project.scenes.push(s);
    added.push(s);
    start += 2;
  }
  if (project.readingOrder)
    project.readingOrder.push(...added.map((s) => s.id));
  return added;
}

export function reorderScenes(project, ids) {
  if (
    ids.length !== project.scenes.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !project.scenes.some((s) => s.id === id))
  )
    throw new Error("Reading order must include each scene exactly once.");
  project.readingOrder = [...ids];
}

export function movePanel(project, fromId, toId, panelId, index) {
  const from = project.scenes.find((s) => s.id === fromId),
    to = project.scenes.find((s) => s.id === toId);
  if (!from || !to) throw new Error("Scene no longer exists.");
  const oldIndex = from.panels.findIndex((p) => p.id === panelId);
  if (oldIndex < 0) throw new Error("Panel no longer exists.");
  if (from !== to && to.panels.length >= 30)
    throw new Error("Each scene supports up to 30 panels.");
  const [p] = from.panels.splice(oldIndex, 1);
  if (!to.cast.includes(p.focus)) p.focus = to.cast[0] || "";
  to.panels.splice(Math.max(0, Math.min(index, to.panels.length)), 0, p);
}

export function duplicatePanel(scene, id) {
  if (scene.panels.length >= 30)
    throw new Error("Each scene supports up to 30 panels.");
  const i = scene.panels.findIndex((p) => p.id === id);
  if (i < 0) throw new Error("Panel no longer exists.");
  const p = { ...copy(scene.panels[i]), id: uid("panel"), status: "draft" };
  if (p.frame)
    p.frame = {
      ...p.frame,
      x: Math.min(1000000, p.frame.x + 24),
      y: Math.min(1000000, p.frame.y + 24),
    };
  scene.panels.splice(i + 1, 0, p);
  return p;
}

export function projectProgress(project) {
  const panels = project.scenes.flatMap((s) => s.panels);
  return {
    total: panels.length,
    ready: panels.filter((p) => p.status === "ready").length,
    artwork: panels.filter((p) => p.artwork && project.assets?.[p.artwork])
      .length,
    words: project.scenes.reduce(
      (n, s) => n + (s.draft.trim() ? s.draft.trim().split(/\s+/).length : 0),
      0,
    ),
  };
}
