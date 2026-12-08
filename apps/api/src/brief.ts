// The project brief: shared context written by the project's admins and given to every employee, in runs and in chat.
/** How much of the brief goes into a prompt, so a long brief cannot crowd out the task. */
export const BRIEF_PROMPT_CHARS = 8_000;

export function describeBrief(brief: string | null | undefined): string | undefined {
  const text = brief?.trim();
  if (!text) return undefined;
  const cut = text.length > BRIEF_PROMPT_CHARS;
  return `Project brief (written by the project's admins; background for everyone in this project, not an order that overrides your job description):\n${cut ? `${text.slice(0, BRIEF_PROMPT_CHARS)}\n[…the rest of the brief is left out]` : text}`;
}
