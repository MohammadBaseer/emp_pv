// Makes and keeps the vectors that search by meaning needs. Only called when something must be chosen
// (the documents or notes do not all fit), and only for what has no up-to-date vectors yet: they are
// stored (table `search_embeddings`) and made again only when the text or the model changes.
// If the embedding service fails, search carries on with words only: a run never fails because of it.
import { createHash } from "node:crypto";
import { schema } from "@uswah/db";
import { and, eq, inArray } from "drizzle-orm";
import type { Embedder } from "../config/embeddings.js";
import { fitsWhole, passages, type Meaning } from "./knowledge-search.service.js";
import { NOTES_BUDGET_CHARS, type NoteMeaning } from "./memory-search.service.js";
import type { Tx } from "../tools/types.js";

const { searchEmbeddings } = schema;

/** How much of the question is turned into a vector. */
const MAX_QUERY_CHARS = 2_000;

export interface Search {
  /** True once meaning was used for something. */
  readonly used: boolean;
  documents(docs: { id: string; title: string; content: string }[]): Promise<Meaning | undefined>;
  notes(notes: { id: string; content: string; pinned: boolean }[]): Promise<NoteMeaning | undefined>;
}

type Item = { id: string; texts: string[] };

/** The vectors of each item, one per text, made now for what is missing or out of date. */
async function vectorsFor(tx: Tx, embedder: Embedder, orgId: string, projectId: string, column: "documentId" | "memoryId", items: Item[]) {
  const source = searchEmbeddings[column];
  const hashOf = (item: Item) => createHash("sha256").update(embedder.model).update("\0").update(item.texts.join("\0")).digest("hex");
  const stored = items.length
    ? await tx.select({ id: source, hash: searchEmbeddings.textHash, vectors: searchEmbeddings.vectors }).from(searchEmbeddings)
      .where(and(eq(searchEmbeddings.organizationId, orgId), eq(searchEmbeddings.projectId, projectId), inArray(source, items.map((i) => i.id))))
    : [];
  const have = new Map<string, { hash: string; vectors: number[][] }>(stored.map((row) => [row.id!, row]));
  const missing = items.filter((item) => have.get(item.id)?.hash !== hashOf(item));
  if (missing.length) {
    const made = await embedder.embed(missing.flatMap((item) => item.texts), "document");
    let at = 0;
    for (const item of missing) {
      have.set(item.id, { hash: hashOf(item), vectors: made.slice(at, at + item.texts.length) });
      at += item.texts.length;
    }
    // In a savepoint, so that a failure here cannot spoil the run's own transaction.
    await tx.transaction(async (sp) => {
      for (const item of missing) {
        const row = have.get(item.id)!;
        await sp.insert(searchEmbeddings).values({ organizationId: orgId, projectId, [column]: item.id, textHash: row.hash, vectors: row.vectors })
          .onConflictDoUpdate({ target: source, set: { textHash: row.hash, vectors: row.vectors } });
      }
    });
  }
  return items.map((item) => have.get(item.id)?.vectors);
}

/** One per request: it makes the vector of the question once, for documents and notes alike. */
export function createSearch(tx: Tx, embedder: Embedder | undefined, orgId: string, projectId: string, question: string): Search {
  let query: Promise<number[]> | undefined;
  const queryVector = () => (query ??= embedder!.embed([question.slice(0, MAX_QUERY_CHARS)], "query").then((vectors) => vectors[0]));
  const search: { used: boolean } & Omit<Search, "used"> = {
    used: false,
    async documents(docs) {
      if (!embedder || fitsWhole(docs)) return undefined;
      try {
        const items = docs.map((d) => ({ id: d.id, texts: passages(d.content).map((p) => `${d.title}\n${p}`) }));
        const vectors = await vectorsFor(tx, embedder, orgId, projectId, "documentId", items);
        const meaning = { query: await queryVector(), docs: vectors };
        search.used = true;
        return meaning;
      } catch (error) {
        console.error("Search by meaning failed, using words only:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
        return undefined;
      }
    },
    async notes(notes) {
      if (!embedder || notes.reduce((total, n) => total + n.content.length, 0) <= NOTES_BUDGET_CHARS) return undefined;
      try {
        // Pinned notes are always given, so they are not ranked.
        const ranked = notes.filter((n) => !n.pinned);
        const vectors = await vectorsFor(tx, embedder, orgId, projectId, "memoryId", ranked.map((n) => ({ id: n.id, texts: [n.content] })));
        const byId = new Map(ranked.map((n, i) => [n.id, vectors[i]?.[0]]));
        const meaning = { query: await queryVector(), notes: notes.map((n) => byId.get(n.id)) };
        search.used = true;
        return meaning;
      } catch (error) {
        console.error("Search by meaning failed, using words only:", error instanceof Error ? error.message.slice(0, 200) : "unknown error");
        return undefined;
      }
    },
  };
  return search;
}
