"use client";

import { useSyncExternalStore } from "react";
import { createStore } from "./store/core";

interface UIState {
  conversationId?: string;
  sidebarCollapsed: boolean;
}

const initial: UIState = { sidebarCollapsed: false };
export const uiStore = createStore<UIState>(initial);

export function useUI(): UIState {
  return useSyncExternalStore(uiStore.subscribe, uiStore.get, () => initial);
}

export const ui = {
  openConversation: (id: string) => uiStore.mutate((s) => { s.conversationId = id; }),
  closeConversation: () => uiStore.mutate((s) => { s.conversationId = undefined; }),
  toggleSidebar: () => uiStore.mutate((s) => { s.sidebarCollapsed = !s.sidebarCollapsed; }),
};
