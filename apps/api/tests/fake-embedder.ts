// A pretend embedding model for tests: each vector counts the words of a few ideas, so that "money back"
// and "reimbursed" land in the same place without sharing a word.
import type { Embedder } from "../src/config/embeddings.js";

const IDEAS = [
  ["refund", "reimburs", "money back", "repay"],
  ["invoice", "bill"],
  ["holiday", "vacation", "time off"],
  ["deadline", "due date"],
];

export function ideaVector(text: string): number[] {
  const lower = text.toLowerCase();
  // A little in the last place, so that no vector is empty.
  const v = [...IDEAS.map((words) => words.reduce((n, w) => n + lower.split(w).length - 1, 0)), 0.05];
  const length = Math.sqrt(v.reduce((total, x) => total + x * x, 0));
  return v.map((x) => x / length);
}

export function fakeEmbedder() {
  const calls: { kind: "query" | "document"; count: number }[] = [];
  const state = { failing: false };
  const embedder: Embedder = {
    model: "fake-embedding",
    async embed(texts, kind) {
      if (state.failing) throw new Error("The embedding service is busy");
      calls.push({ kind, count: texts.length });
      return texts.map(ideaVector);
    },
  };
  return { embedder, calls, state };
}
