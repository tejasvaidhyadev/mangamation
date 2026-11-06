import test from "node:test";
import assert from "node:assert/strict";
import { createPlayback } from "../src/playback.js";
function fixture(durations = [1, 2]) {
  let time = 0,
    id = 0;
  const jobs = new Map(),
    frames = [],
    states = [];
  const player = createPlayback({
    items: durations.map((duration) => ({ duration })),
    onFrame: (item, index) => frames.push(index),
    onState: (state) => states.push(state),
    now: () => time,
    schedule: (fn, delay) => {
      jobs.set(++id, { fn, at: time + delay });
      return id;
    },
    cancel: (id) => jobs.delete(id),
  });
  const tick = (ms) => {
    const end = time + ms;
    while (true) {
      const next = [...jobs.entries()]
        .filter(([, job]) => job.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      time = next[1].at;
      jobs.delete(next[0]);
      next[1].fn();
    }
    time = end;
  };
  return { player, tick, frames, states, jobs };
}
test("pause freezes elapsed time and resume continues only the remaining panel duration", () => {
  const f = fixture();
  f.player.start();
  f.tick(400);
  f.player.toggle();
  assert.equal(f.player.state().elapsed, 400);
  f.tick(5000);
  assert.equal(f.player.state().elapsed, 400);
  assert.deepEqual(f.frames, [0]);
  f.player.toggle();
  f.tick(599);
  assert.equal(f.player.state().index, 0);
  f.tick(1);
  assert.equal(f.player.state().index, 1);
  assert.deepEqual(f.frames, [0, 1]);
});
test("resuming a paused final panel does not replay; replay is available only after completion", () => {
  const f = fixture();
  f.player.start();
  f.tick(1500);
  f.player.toggle();
  assert.equal(f.player.state().index, 1);
  assert.equal(f.player.state().elapsed, 500);
  f.player.toggle();
  assert.equal(f.player.state().index, 1);
  f.tick(1500);
  assert.equal(f.player.state().ended, true);
  assert.equal(f.player.state().playing, false);
  f.player.toggle();
  assert.equal(f.player.state().index, 0);
  assert.equal(f.player.state().playing, true);
});
test("previous and next restart the chosen panel while retaining pause or play state", () => {
  const f = fixture([1, 2, 3]);
  f.player.start();
  f.tick(500);
  f.player.toggle();
  f.player.next();
  assert.equal(f.player.state().index, 1);
  assert.equal(f.player.state().elapsed, 0);
  assert.equal(f.player.state().playing, false);
  f.tick(5000);
  assert.equal(f.player.state().index, 1);
  f.player.toggle();
  f.player.previous();
  f.tick(999);
  assert.equal(f.player.state().index, 0);
  f.tick(1);
  assert.equal(f.player.state().index, 1);
});
test("closing a player cancels pending work and prevents later UI callbacks", () => {
  const f = fixture();
  f.player.start();
  f.tick(100);
  f.player.destroy();
  assert.equal(f.jobs.size, 0);
  f.tick(10000);
  f.player.toggle();
  f.player.next();
  assert.deepEqual(f.frames, [0]);
});
test("a one-panel scene completes and replays without out-of-range navigation", () => {
  const f = fixture([1]);
  f.player.start();
  f.player.previous();
  f.player.next();
  f.tick(1000);
  assert.equal(f.player.state().ended, true);
  assert.deepEqual(f.frames, [0]);
  f.player.toggle();
  assert.deepEqual(f.frames, [0, 0]);
});
