// Resizable panes for the Writing view: drag the handle between two panes (mouse,
// touch or pen), use the arrow keys on it, or double-click it to go back to the
// default size. Sizes are kept in localStorage so the layout survives a reload.

const KEY = "mangamation.writing.layout";

export function loadLayout() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
export function saveLayout(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode: keep it for this visit */ }
}

/**
 * Make `handle` a separator.
 * axis "x" moves sideways (between columns), "y" up and down (between rows).
 * get() → current size, set(size) applies one (the caller clamps), reset() clears it,
 * done() runs when a drag or key press ends (to save).
 */
export function makeSplitter(handle, { axis, label, get, set, reset, done, sign = 1 }) {
  handle.setAttribute("role", "separator");
  handle.setAttribute("aria-orientation", axis === "x" ? "vertical" : "horizontal");
  handle.setAttribute("aria-label", label);
  handle.title = `${label} — drag to resize, double-click to reset`;
  if (!handle.hasAttribute("tabindex")) handle.tabIndex = 0;
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, a, input, textarea, select")) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const from = axis === "x" ? e.clientX : e.clientY;
    const size0 = get();
    let frame = 0, last = from;
    document.body.classList.add("w-resizing", `w-resizing-${axis}`);
    handle.classList.add("dragging");
    const move = (ev) => {
      last = axis === "x" ? ev.clientX : ev.clientY;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; set(size0 + sign * (last - from)); });
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      cancelAnimationFrame(frame);
      set(size0 + sign * (last - from));
      document.body.classList.remove("w-resizing", `w-resizing-${axis}`);
      handle.classList.remove("dragging");
      done?.();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  handle.addEventListener("dblclick", (e) => {
    if (e.target.closest("button")) return;
    reset();
    done?.();
  });
  handle.addEventListener("keydown", (e) => {
    if (e.target !== handle) return;
    const step = { x: { ArrowLeft: -1, ArrowRight: 1 }, y: { ArrowUp: -1, ArrowDown: 1 } }[axis][e.key];
    if (step) {
      e.preventDefault();
      set(get() + sign * step * (e.shiftKey ? 80 : 20));
      done?.();
    } else if (e.key === "Home") {
      e.preventDefault();
      reset();
      done?.();
    }
  });
}
