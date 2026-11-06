// A small adapter for panel timing; visual motion uses the browser's Animation API.
export function createPlayback({
  items,
  onFrame,
  onState,
  now = () => performance.now(),
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  if (!items.length)
    throw new Error("Build this scene’s panels before playing.");
  let index = 0,
    elapsed = 0,
    started = 0,
    playing = false,
    ended = false,
    disposed = false,
    timer;
  const duration = () => items[index].duration * 1000;
  const currentTime = () =>
    Math.min(
      duration(),
      elapsed + (playing ? Math.max(0, now() - started) : 0),
    );
  const state = () => ({
    index,
    playing,
    ended,
    elapsed: currentTime(),
    duration: duration(),
    count: items.length,
  });
  const emit = () => onState(state());
  function clear() {
    cancel(timer);
    timer = undefined;
  }
  function arm() {
    clear();
    if (!playing || disposed) return;
    timer = schedule(
      () => {
        if (disposed || !playing) return;
        if (index + 1 < items.length) load(index + 1, true);
        else {
          elapsed = duration();
          playing = false;
          ended = true;
          emit();
        }
      },
      Math.max(0, duration() - currentTime()),
    );
  }
  function load(next, run) {
    clear();
    index = next;
    elapsed = 0;
    started = now();
    playing = run;
    ended = false;
    onFrame(items[index], index);
    emit();
    arm();
  }
  return {
    start() {
      if (!disposed) load(0, true);
    },
    toggle() {
      if (disposed) return;
      if (ended) return load(0, true);
      if (playing) {
        elapsed = currentTime();
        playing = false;
        clear();
      } else {
        playing = true;
        started = now();
        arm();
      }
      emit();
    },
    previous() {
      if (!disposed && index > 0) load(index - 1, playing);
    },
    next() {
      if (!disposed && index + 1 < items.length) load(index + 1, playing);
    },
    state,
    destroy() {
      disposed = true;
      playing = false;
      clear();
    },
  };
}
export const cameraFrames = {
  still: [{ transform: "none" }, { transform: "none" }],
  "push-in": [{ transform: "scale(1)" }, { transform: "scale(1.12)" }],
  "pan-left": [
    { transform: "scale(1.12) translateX(3%)" },
    { transform: "scale(1.12) translateX(-3%)" },
  ],
  "pan-right": [
    { transform: "scale(1.12) translateX(-3%)" },
    { transform: "scale(1.12) translateX(3%)" },
  ],
};
