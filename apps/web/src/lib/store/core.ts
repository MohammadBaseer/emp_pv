// Minimal external store (no React dependency) so actions can be unit-tested in Node.

export type Listener = () => void;

export interface Store<S> {
  get(): S;
  /** Clone the state, let `fn` mutate the clone, then publish it. */
  mutate(fn: (draft: S) => void): void;
  replace(next: S): void;
  subscribe(listener: Listener): () => void;
}

export function createStore<S>(initial: S, onChange?: (state: S) => void): Store<S> {
  let state = initial;
  const listeners = new Set<Listener>();
  const publish = (next: S) => {
    state = next;
    onChange?.(state);
    listeners.forEach((l) => l());
  };
  return {
    get: () => state,
    mutate(fn) {
      const draft = structuredClone(state);
      fn(draft);
      publish(draft);
    },
    replace: publish,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
