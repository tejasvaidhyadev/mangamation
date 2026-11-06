import Panzoom from "@panzoom/panzoom";
import Split from "split.js";

import { fitTransform } from "./canvas-geometry.js";

export function mountDocks(u) {
  const splits = [];
  const shell = document.querySelector(".shell");
  if (!u.sidebarHidden && shell.clientWidth >= 760) {
    splits.push(
      Split(["#layers-dock", "#studio-dock"], {
        sizes: u.layerSizes || [16, 84],
        minSize: [150, 400],
        maxSize: [320, Infinity],
        gutterSize: 4,
        onDragEnd: (sizes) => (u.layerSizes = sizes),
      }),
    );
  }
  const canvas = document.querySelector("#canvas-dock");
  const props = document.querySelector("#properties-dock");
  if (
    canvas &&
    props &&
    !u.inspectorHidden &&
    canvas.parentElement.clientWidth >= 600
  ) {
    const w = canvas.parentElement.clientWidth;
    splits.push(
      Split([canvas, props], {
        sizes: u.propertySizes || [((w - 264) / w) * 100, (264 / w) * 100],
        minSize: [260, 230],
        maxSize: [Infinity, 400],
        gutterSize: 4,
        onDragEnd: (sizes) => (u.propertySizes = sizes),
      }),
    );
  }
  const editor = document.getElementById("editor-pane"),
    preview = document.getElementById("preview-pane");
  if (editor && preview && editor.parentElement.clientWidth >= 650) {
    splits.push(
      Split([editor, preview], {
        sizes: u.previewSizes || [64, 36],
        minSize: [300, 250],
        gutterSize: 4,
        onDragEnd: (sizes) => (u.previewSizes = sizes),
      }),
    );
  }
  // Split.js supplies pointer resizing; add equivalent keyboard resizing.
  const gutters = [...document.querySelectorAll(".gutter")];
  gutters.forEach((g, i) => {
    g.tabIndex = 0;
    g.setAttribute("role", "separator");
    g.setAttribute("aria-orientation", "vertical");
    g.setAttribute("aria-label", "Resize dock");
    g.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const sizes = splits[i].getSizes();
      const next = Math.min(
        80,
        Math.max(20, sizes[0] + (e.key === "ArrowRight" ? 2 : -2)),
      );
      splits[i].setSizes([next, 100 - next]);
    });
  });
  return () => splits.forEach((s) => s.destroy());
}

export function mountCanvas(u) {
  const viewport = document.getElementById("board-viewport"),
    world = document.getElementById("canvas-world");
  const controller = new AbortController();
  let alive = true,
    ready = false,
    pendingFit,
    space = false;
  const saved = u.canvasView;
  const pz = Panzoom(world, {
    canvas: true,
    minScale: 0.08,
    maxScale: 2.5,
    step: 0.15,
    startScale: saved?.scale || 1,
    startX: saved?.x || 0,
    startY: saved?.y || 0,
    excludeClass: "panzoom-exclude",
    cursor: "default",
    handleStartEvent: (e) => {
      if (space || u.canvasTool === "hand") {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  });
  const updateTool = () => {
    const hand = space || u.canvasTool === "hand";
    world.classList.toggle("hand-mode", hand);
    document
      .querySelector(".canvas-dock")
      .classList.toggle("frame-tool", u.canvasTool === "frame");
    document
      .querySelector(".canvas-dock")
      .classList.toggle("text-tool", u.canvasTool === "text");
    pz.setOptions({
      excludeClass: hand ? "no-exclusions" : "panzoom-exclude",
      cursor: hand
        ? "grab"
        : u.canvasTool === "frame"
          ? "crosshair"
          : "default",
      disablePan: !hand,
    });
  };
  const change = (e) => {
    if (!alive) return;
    u.canvasView = document.getElementById("scene-order").children.length
      ? { x: e.detail.x, y: e.detail.y, scale: e.detail.scale }
      : null;
    world.style.setProperty("--canvas-inverse", 1 / e.detail.scale);
    const label = document.querySelector(".zoom-level");
    if (label) label.textContent = `${Math.round(e.detail.scale * 100)}%`;
  };
  world.addEventListener("panzoomchange", change, {
    signal: controller.signal,
  });
  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) pz.zoomWithWheel(e);
      else {
        const pos = pz.getPan(),
          scale = pz.getScale();
        pz.pan(pos.x - e.deltaX / scale, pos.y - e.deltaY / scale, {
          force: true,
        });
      }
    },
    { passive: false, signal: controller.signal },
  );
  const fit = (target) => {
    if (!alive) return;
    if (!ready) {
      pendingFit = target || null;
      return;
    }
    const elements = target
      ? [target]
      : [...world.querySelectorAll(".story-panel,.board-scene>header")];
    if (!elements.length) return;
    const base = world.getBoundingClientRect(),
      scale = pz.getScale();
    const rects = elements.map((e) => e.getBoundingClientRect());
    const x = (Math.min(...rects.map((r) => r.left)) - base.left) / scale;
    const y = (Math.min(...rects.map((r) => r.top)) - base.top) / scale;
    const width =
      (Math.max(...rects.map((r) => r.right)) - base.left) / scale - x;
    const height =
      (Math.max(...rects.map((r) => r.bottom)) - base.top) / scale - y;
    const view = fitTransform(
      {
        width: viewport.clientWidth,
        height: Math.max(100, viewport.clientHeight - 64),
      },
      { width: world.offsetWidth, height: world.offsetHeight },
      { x, y, width, height },
      32,
    );
    pz.zoom(view.scale, { animate: false });
    pz.pan(view.x, view.y, { animate: false, force: true });
  };
  const zoomAtCenter = (scale) => {
    const rect = viewport.getBoundingClientRect();
    pz.zoomToPoint(scale, {
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + (rect.height - 64) / 2,
    });
  };
  const editable = (e) =>
    e.target.closest("input,textarea,select,[contenteditable]") ||
    document.querySelector(".modal");
  document.addEventListener(
    "keydown",
    (e) => {
      if (editable(e)) return;
      if (e.code === "Space") {
        e.preventDefault();
        space = true;
        updateTool();
      }
      if (e.shiftKey && e.code === "Digit1") {
        e.preventDefault();
        fit();
      }
      if (e.shiftKey && e.code === "Digit2") {
        e.preventDefault();
        fit(world.querySelector(".story-panel.selected"));
      }
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomAtCenter(pz.getScale() * 1.15);
      }
      if (e.key === "-") {
        e.preventDefault();
        zoomAtCenter(pz.getScale() / 1.15);
      }
    },
    { signal: controller.signal },
  );
  document.addEventListener(
    "keyup",
    (e) => {
      if (e.code === "Space") {
        space = false;
        updateTool();
      }
    },
    { signal: controller.signal },
  );
  window.addEventListener(
    "blur",
    () => {
      space = false;
      updateTool();
    },
    { signal: controller.signal },
  );
  updateTool();
  // Panzoom queues its initial pan in a timer. Fit only after it has run,
  // otherwise selecting a layer immediately can restore the previous position.
  const readyTimer = setTimeout(() => {
    if (!alive) return;
    ready = true;
    if (pendingFit !== undefined) fit(pendingFit);
    else if (!saved) fit();
  }, 0);
  return {
    fit,
    zoomIn: () => zoomAtCenter(pz.getScale() * 1.15),
    zoomOut: () => zoomAtCenter(pz.getScale() / 1.15),
    reset: () => zoomAtCenter(1),
    setTool: updateTool,
    getScale: () => pz.getScale(),
    destroy() {
      alive = false;
      clearTimeout(readyTimer);
      controller.abort();
      pz.destroy();
    },
  };
}
