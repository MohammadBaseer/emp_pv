"use client";

import { actions } from "./store";
import { ui } from "./ui-store";

/** Start a conversation with an employee and show the conversation panel. */
export function openConversationWith(employeeId: string, type: "chat" | "call") {
  const id = actions.startConversation([employeeId], type);
  ui.openConversation(id);
  return id;
}
