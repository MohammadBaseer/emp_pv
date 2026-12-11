import { type Tx } from "../tools/types.js";
import { selectSizes } from "../models/knowledge.model.js";

/** A run is given at most `PROMPT_BUDGET_CHARS` of them (knowledge-search.service.ts): all, while they fit, else the best matches. */
export const MAX_DOCUMENTS = 50;

export const MAX_DOCUMENT_CHARS = 20_000;

export const MAX_PROJECT_CHARS = 200_000;

/** Why `content` does not fit next to the project's other documents, if it does not. */
export async function tooMuch(tx: Tx, orgId: string, projectId: string, content: string, replacing?: string) {
  const others = await selectSizes(tx, orgId, projectId, replacing);
  if (!replacing && others.length >= MAX_DOCUMENTS) return `A project can have ${MAX_DOCUMENTS} documents. Delete one first.`;
  const used = others.reduce((total, d) => total + d.chars, 0);
  if (used + content.length > MAX_PROJECT_CHARS) {
    return `The documents of a project can hold ${MAX_PROJECT_CHARS} characters together; ${MAX_PROJECT_CHARS - used} are free.`;
  }
  return undefined;
}
