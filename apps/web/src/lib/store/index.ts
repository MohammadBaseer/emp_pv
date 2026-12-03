"use client";

import { useSyncExternalStore } from "react";
import { createSeed, STATE_VERSION } from "../seed";
import type { AppState } from "../types";
import { createActions, recoverInterruptedRuns } from "./actions";
import { createStore } from "./core";

const STORAGE_KEY = "crew-demo-state";
const HOUR = 3_600_000;

// Server render and hydration both use a seed anchored to the current hour, so they match.
const serverSnapshot = createSeed(Math.floor(Date.now() / HOUR) * HOUR);

function loadInitial(): AppState {
  if (typeof window === "undefined") return serverSnapshot;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppState;
      if (parsed.version === STATE_VERSION) return recoverInterruptedRuns(parsed, Date.now());
    }
  } catch {
    // Storage can be unavailable (private mode, sandboxed iframes); fall back to the seed.
  }
  return serverSnapshot;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pending: AppState | undefined;
function flush() {
  clearTimeout(saveTimer);
  if (!pending) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
  } catch {
    // Ignore quota/availability errors; the demo keeps working in memory.
  }
  pending = undefined;
}
function persist(state: AppState) {
  if (typeof window === "undefined") return;
  pending = state;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 150);
}
if (typeof window !== "undefined") {
  // Write the last change before the page goes away (reload, tab close, navigation).
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
}

export const appStore = createStore<AppState>(loadInitial(), persist);
export const actions = createActions(appStore);

/** Subscribe to the whole app state. Derive slices with useMemo in components. */
export function useAppState(): AppState {
  return useSyncExternalStore(appStore.subscribe, appStore.get, () => serverSnapshot);
}
