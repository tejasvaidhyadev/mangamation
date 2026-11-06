import interact from "interactjs";
import { moveFrame, resizeFrame, constrainFrame } from "./frame-layout.js";

export function mountDirectTools({
  getContext,
  onSelect,
  onTransform,
  onCreate,
  onText,
  onSceneMove,
  onCancel,
}) {
  const controller = new AbortController(),
    viewport = document.getElementById("board-viewport");
  let active = null,
    suppressUntil = 0,
    inline = null;
  const world = () => document.getElementById("canvas-world");
  const scale = () => getContext().scale || 1;
  const point = (e) => {
    const r = world().getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / scale(),
      y: (e.clientY - r.top) / scale(),
    };
  };
  const find = (id) => {
    const { project } = getContext();
    const scene = project.scenes.find((s) => s.panels.some((p) => p.id === id));
    return { scene, panel: scene?.panels.find((p) => p.id === id) };
  };
  const paint = (el, frame, scene) => {
    Object.assign(el.style, {
      left: `${frame.x - scene.canvas.x}px`,
      top: `${frame.y - scene.canvas.y}px`,
      width: `${frame.width}px`,
      height: `${frame.height}px`,
    });
    const size = el.querySelector(".frame-size");
    if (size) size.textContent = `${frame.width} × ${frame.height}`;
    for (const [key, value] of Object.entries(frame)) {
      const input = document.querySelector(`[data-frame-field="${key}"]`);
      if (input) input.value = value;
    }
  };
  const start = (e) => {
    const ctx = getContext();
    if (
      ctx.tool !== "select" ||
      world().classList.contains("hand-mode") ||
      inline
    ) {
      e.interaction.stop();
      return;
    }
    const id = e.target.dataset.id,
      { scene, panel } = find(id);
    if (!panel) return;
    onSelect(scene.id, id);
    active = {
      kind: e.type.startsWith("resize") ? "resize" : "move",
      id,
      scene,
      el: e.target,
      initial: { ...panel.frame },
      frame: { ...panel.frame },
      dx: 0,
      dy: 0,
      interaction: e.interaction,
    };
    e.target.classList.add("manipulating");
  };
  const finish = () => {
    if (!active) return;
    const item = active;
    active = null;
    suppressUntil = performance.now() + 200;
    item.el?.classList.remove("manipulating");
    if (item.kind === "create") {
      item.el.remove();
      onCreate(item.frame);
      return;
    }
    if (item.kind === "scene") {
      if (item.dx || item.dy) onSceneMove(item.id, item.dx, item.dy);
      return;
    }
    if (JSON.stringify(item.initial) !== JSON.stringify(item.frame))
      onTransform(item.id, item.frame);
  };
  const panelInteraction = interact(".story-panel")
    .draggable({
      ignoreFrom:
        ".resize-handle-frame,.canvas-text-editor,.panel-drag,[data-inline-field]",
      listeners: {
        start,
        move: (e) => {
          if (!active || active.kind !== "move") return;
          active.dx += e.dx / scale();
          active.dy += e.dy / scale();
          active.frame = moveFrame(active.initial, active.dx, active.dy);
          paint(active.el, active.frame, active.scene);
        },
        end: finish,
      },
    })
    .resizable({
      edges: {
        left: ".resize-left",
        right: ".resize-right",
        top: ".resize-top",
        bottom: ".resize-bottom",
      },
      listeners: {
        start,
        move: (e) => {
          if (!active || active.kind !== "resize") return;
          active.dx += e.dx / scale();
          active.dy += e.dy / scale();
          active.frame = resizeFrame(
            active.initial,
            active.dx,
            active.dy,
            e.edges,
          );
          paint(active.el, active.frame, active.scene);
        },
        end: finish,
      },
    });
  const createInteraction = interact(viewport)
    .draggable({
      manualStart: true,
      listeners: {
        start: (e) => {
          const p = point(e);
          const el = document.createElement("div");
          el.className = "frame-draw-preview";
          world().append(el);
          active = {
            kind: "create",
            start: p,
            el,
            frame: { ...p, width: 288, height: 315 },
            interaction: e.interaction,
          };
        },
        move: (e) => {
          if (active?.kind !== "create") return;
          const p = point(e),
            a = active.start;
          active.frame = constrainFrame({
            x: Math.min(a.x, p.x),
            y: Math.min(a.y, p.y),
            width: Math.abs(a.x - p.x),
            height: Math.abs(a.y - p.y),
          });
          Object.assign(active.el.style, {
            left: `${active.frame.x}px`,
            top: `${active.frame.y}px`,
            width: `${active.frame.width}px`,
            height: `${active.frame.height}px`,
          });
        },
        end: finish,
      },
    })
    .on("down", (e) => {
      if (
        getContext().tool === "frame" &&
        !e.target.closest(".story-panel,.board-scene>header") &&
        !world().classList.contains("hand-mode")
      )
        e.interaction.start({ name: "drag" }, createInteraction, viewport);
    });
  const sceneInteraction = interact(".scene-move").draggable({
    listeners: {
      start: (e) => {
        if (
          getContext().tool !== "select" ||
          world().classList.contains("hand-mode")
        ) {
          e.interaction.stop();
          return;
        }
        const el = e.target.closest(".board-scene");
        const scene = getContext().project.scenes.find(
          (s) => s.id === el.dataset.id,
        );
        active = {
          kind: "scene",
          id: scene.id,
          el,
          initial: { ...scene.canvas },
          dx: 0,
          dy: 0,
          interaction: e.interaction,
        };
      },
      move: (e) => {
        if (active?.kind !== "scene") return;
        active.dx += e.dx / scale();
        active.dy += e.dy / scale();
        active.el.style.left = `${active.initial.x + active.dx}px`;
        active.el.style.top = `${active.initial.y + active.dy}px`;
      },
      end: finish,
    },
  });
  function cancel() {
    if (!active) return false;
    const item = active;
    active = null;
    item.interaction.stop();
    item.el.classList.remove("manipulating");
    if (item.kind === "create") item.el.remove();
    suppressUntil = performance.now() + 200;
    onCancel();
    return true;
  }
  function editText(el, field = "caption") {
    if (inline) return;
    const { scene, panel } = find(el.dataset.id);
    if (!panel) return;
    onSelect(scene.id, panel.id);
    const target = document.querySelector(
      `.story-panel[data-id="${panel.id}"] [data-inline-field="${field}"]`,
    );
    if (!target) return;
    const input = document.createElement("textarea");
    input.className = "canvas-text-editor panzoom-exclude";
    input.value = panel[field];
    input.maxLength = 20000;
    input.setAttribute(
      "aria-label",
      field === "caption"
        ? "Edit caption on canvas"
        : "Edit dialogue on canvas",
    );
    input.placeholder =
      field === "caption" ? "Describe this panel…" : "Add dialogue…";
    target.replaceChildren(input);
    inline = { input, id: panel.id, field, original: panel[field] };
    const done = (save) => {
      if (!inline || inline.input !== input) return;
      const previous = inline;
      inline = null;
      if (save && input.value !== previous.original)
        onText(previous.id, field, input.value);
      else onCancel();
    };
    input.addEventListener("blur", () => done(true), { once: true });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        e.stopPropagation();
        done(true);
      }
    });
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }
  viewport.addEventListener(
    "dblclick",
    (e) => {
      const el = e.target.closest(".story-panel");
      if (el && getContext().tool !== "hand")
        editText(
          el,
          e.target.closest("[data-inline-field]")?.dataset.inlineField ||
            "caption",
        );
    },
    { signal: controller.signal },
  );
  viewport.addEventListener(
    "click",
    (e) => {
      if (performance.now() < suppressUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (inline) return;
      const el = e.target.closest(".story-panel");
      if (el && getContext().tool === "text") {
        e.preventDefault();
        e.stopImmediatePropagation();
        editText(
          el,
          e.target.closest("[data-inline-field]")?.dataset.inlineField ||
            "caption",
        );
      } else if (
        !el &&
        !e.target.closest(".board-scene>header") &&
        getContext().tool === "select" &&
        !world().classList.contains("hand-mode")
      )
        onSelect(null, null);
    },
    { capture: true, signal: controller.signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && active) {
        e.preventDefault();
        e.stopImmediatePropagation();
        cancel();
      }
    },
    { capture: true, signal: controller.signal },
  );
  viewport.addEventListener("pointercancel", () => cancel(), {
    capture: true,
    signal: controller.signal,
  });
  return {
    editText,
    cancel,
    destroy() {
      controller.abort();
      panelInteraction.unset();
      createInteraction.unset();
      sceneInteraction.unset();
    },
  };
}
