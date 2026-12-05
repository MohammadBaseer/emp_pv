"use client";

import { actions, appStore } from "./store";
import { ui } from "./ui-store";
import { isDemo } from "./workspace";

/** Marks a panel of a real project; the rest of the id is the employee's. */
export const LIVE_CHAT = "live:";

/** Start a conversation with an employee and show the conversation panel. */
export function openConversationWith(employeeId: string, type: "chat" | "call") {
  // Real projects have one chat per employee, kept by the API. Calls are demo only.
  const id = isDemo(appStore.get().project.id) ? actions.startConversation([employeeId], type) : `${LIVE_CHAT}${employeeId}`;
  ui.openConversation(id);
  return id;
}
