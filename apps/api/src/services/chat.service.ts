

export const MAX_MESSAGE_CHARS = 4_000;

/** How much of the chat the employee is shown again with each message. */
export const HISTORY_MESSAGES = 20;

export const HISTORY_CHARS = 20_000;

export const SHOWN_MESSAGES = 200;

export const ARCHIVE_MESSAGES = 2_000;

export const SUGGEST = "suggest_task";

export const suggestTool = {
  name: SUGGEST,
  description: "Suggest one task for yourself to the teammate you are chatting with. Nothing is created: they read your suggestion and decide. Use it when work should be done or kept track of, not for plain answers.",
  parameters: {
    type: "object",
    properties: { title: { type: "string", description: "A short title" }, description: { type: "string", description: "What should be done" } },
    required: ["title"],
  },
};

/** The first usable suggestion from the model's calls; its text is cut and nothing else is trusted. */
export function readSuggestion(calls: { name: string; args: Record<string, unknown> }[] | undefined) {
  const call = calls?.find((c) => c.name === SUGGEST);
  const text = (value: unknown, length: number) => (typeof value === "string" ? value.trim().slice(0, length) : "");
  const title = text(call?.args.title, 200);
  return title ? { title, description: text(call?.args.description, 5_000) } : undefined;
}
