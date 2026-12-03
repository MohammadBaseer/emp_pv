// Demo-mode intent parsing for chat/call messages. Replaced by the real agent runtime
// (docs/10-ai-employee-architecture.md) once the API is connected.

import type { Employee } from "./types";

export type Intent =
  | { kind: "add_participant"; employeeId: string }
  | { kind: "create_ticket"; title: string }
  | { kind: "status" }
  | { kind: "chat" };

const TICKET_RE = /\b(ticket|task|track|create an issue|open an issue)\b/i;
const STATUS_RE = /\b(status|how is it going|how's it going|how is the|update me|progress)\b/i;
const ADD_RE = /\b(put|bring|add|get|invite|loop in)\s+([a-z]+)\b/i;

export function parseIntent(text: string, candidates: Pick<Employee, "id" | "name">[]): Intent {
  const add = text.match(ADD_RE);
  if (add) {
    const name = add[2].toLowerCase();
    const match = candidates.find((c) => c.name.toLowerCase() === name);
    if (match) return { kind: "add_participant", employeeId: match.id };
  }
  if (TICKET_RE.test(text)) return { kind: "create_ticket", title: ticketTitle(text) };
  if (STATUS_RE.test(text)) return { kind: "status" };
  return { kind: "chat" };
}

/** Turn "Can you create a ticket to fix the invoice export?" into "Fix the invoice export". */
export function ticketTitle(text: string): string {
  let t = text.trim().replace(/[?.!]+$/, "");
  t = t.replace(/^(hey\s+|hi\s+)?[A-Z][a-z]+,\s*/, ""); // "Theo, please …"
  t = t.replace(/^(please\s+)?(can|could|would)\s+you\s+(please\s+)?/i, "");
  t = t.replace(/^(please\s+)?(create|open|make|add|file)\s+(a\s+|an\s+)?(new\s+)?(ticket|task|issue)\s*(for|to|about|:)?\s*/i, "");
  t = t.replace(/\s*,?\s*please$/i, "");
  t = t.trim();
  if (!t) return "Follow-up from conversation";
  return t.charAt(0).toUpperCase() + t.slice(1, 120);
}

/** Return the participant who is addressed by name, or the first participant. */
export function pickResponder(text: string, participants: Pick<Employee, "id" | "name">[]): string | undefined {
  const lower = text.toLowerCase();
  const named = participants.find((p) => new RegExp(`\\b${p.name.toLowerCase()}\\b`).test(lower));
  return (named ?? participants[0])?.id;
}
