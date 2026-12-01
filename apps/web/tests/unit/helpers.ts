import { createActions, type Deps } from "../../src/lib/store/actions";
import { createStore } from "../../src/lib/store/core";
import { createSeed } from "../../src/lib/seed";
import type { AppState } from "../../src/lib/types";

/** A store with a manual clock and a queue of scheduled callbacks. */
export function setup() {
  let clock = Date.UTC(2026, 11, 1, 9);
  let seq = 0;
  const queue: { at: number; fn: () => void }[] = [];
  const deps: Deps = {
    now: () => clock,
    schedule: (fn, ms) => void queue.push({ at: clock + ms, fn }),
    id: (prefix) => `${prefix}-t${++seq}`,
  };
  const store = createStore<AppState>(createSeed(clock));
  const actions = createActions(store, deps);
  /** Advance time, running callbacks in order (including ones they schedule). */
  function advance(ms: number) {
    const target = clock + ms;
    for (;;) {
      queue.sort((a, b) => a.at - b.at);
      const next = queue[0];
      if (!next || next.at > target) break;
      queue.shift();
      clock = next.at;
      next.fn();
    }
    clock = target;
  }
  return { store, actions, advance, s: () => store.get() };
}
