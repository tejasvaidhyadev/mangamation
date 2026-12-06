/** A single captured pointer owns a canvas gesture until release or cancellation. */
export function captureCanvasDrag(down, { target, isCurrent = () => true, onMove, onFinish, threshold = 6 }) {
  const doc = target.ownerDocument, win = doc.defaultView;
  let finished = false, moved = false, lastX = down.clientX, lastY = down.clientY;
  const cancel = () => finish(true);
  const finish = cancelled => {
    if (finished) return;
    finished = true;
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
    target.removeEventListener("pointercancel", interrupted);
    target.removeEventListener("lostpointercapture", interrupted);
    doc.removeEventListener("keydown", key, true);
    win.removeEventListener("blur", cancel);
    if (target.hasPointerCapture(down.pointerId)) target.releasePointerCapture(down.pointerId);
    onFinish({ moved, cancelled });
  };
  const move = event => {
    if (finished || event.pointerId !== down.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!isCurrent()) { cancel(); return; }
    if (!moved && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < threshold) return;
    moved = true;
    lastX = event.clientX; lastY = event.clientY;
    onMove(event);
  };
  const up = event => {
    if (finished || event.pointerId !== down.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    // Include a final position even when the browser coalesces the last move.
    if (event.clientX !== lastX || event.clientY !== lastY) move(event);
    finish(!isCurrent());
  };
  const interrupted = event => { if (event.pointerId === down.pointerId) cancel(); };
  const key = event => {
    if (event.key !== "Escape") return;
    event.preventDefault(); event.stopPropagation();
    cancel();
  };
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
  target.addEventListener("pointercancel", interrupted);
  target.addEventListener("lostpointercapture", interrupted);
  doc.addEventListener("keydown", key, true);
  win.addEventListener("blur", cancel);
  try { target.setPointerCapture(down.pointerId); } catch { cancel(); }
  return cancel;
}
