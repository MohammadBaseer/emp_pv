// Search by meaning: the embedding client, and how it changes which passages and notes are chosen.
import { describe, expect, it, vi } from "vitest";
import { cosine, createGeminiEmbedder } from "../src/config/embeddings.js";
import { chooseKnowledge, closest, fuse, passages } from "../src/services/knowledge-search.service.js";
import { chooseNotes } from "../src/services/memory-search.service.js";
import { ideaVector } from "./fake-embedder.js";

const filler = (word: string, count: number) => `${word} `.repeat(count).trim();
const para = (text: string) => `${text}\n\n`;
const long = (fact: string) => para(filler("padding", 120)).repeat(8) + para(fact) + para(filler("padding", 120)).repeat(8);

describe("the embedding client", () => {
  const reply = (vectors: number[][], status = 200) => new Response(JSON.stringify(status === 200 ? { embeddings: vectors.map((values) => ({ values })) } : { error: { message: "Quota used up" } }), { status });

  it("asks for the right kind of vector and returns them at unit length", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => reply(JSON.parse(String(init?.body)).requests.map(() => [3, 4])));
    const embedder = createGeminiEmbedder({ apiKey: "secret-key", model: "m1", fetcher });
    expect(await embedder.embed(["a", "b"], "query")).toEqual([[0.6, 0.8], [0.6, 0.8]]);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toContain("/models/m1:batchEmbedContents");
    // The key travels in a header, never in the address or the body.
    expect(String(url)).not.toContain("secret-key");
    expect(String(init?.body)).not.toContain("secret-key");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    const [first] = JSON.parse(String(init?.body)).requests;
    expect(first).toMatchObject({ model: "models/m1", taskType: "RETRIEVAL_QUERY", outputDimensionality: 512, content: { parts: [{ text: "a" }] } });
    await embedder.embed(["a"], "document");
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body)).requests[0].taskType).toBe("RETRIEVAL_DOCUMENT");
  });

  it("sends at most 100 texts at a time and keeps their order", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => reply(JSON.parse(String(init?.body)).requests.map((r: { content: { parts: { text: string }[] } }) => [Number(r.content.parts[0].text), 1])));
    const embedder = createGeminiEmbedder({ apiKey: "k", fetcher });
    const texts = Array.from({ length: 250 }, (_, i) => String(i));
    const vectors = await embedder.embed(texts, "document");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(vectors).toHaveLength(250);
    expect(vectors[249][0]).toBeGreaterThan(vectors[3][0]);
  });

  it("fails clearly, without the key or the text", async () => {
    const busy = createGeminiEmbedder({ apiKey: "secret-key", fetcher: async () => reply([], 429) });
    await expect(busy.embed(["private text"], "query")).rejects.toMatchObject({ message: "Embedding request failed (429): Quota used up", retryable: true });
    const short = createGeminiEmbedder({ apiKey: "k", fetcher: async () => reply([[1]]) });
    await expect(short.embed(["a", "b"], "query")).rejects.toThrow("fewer vectors");
    const down = createGeminiEmbedder({ apiKey: "secret-key", fetcher: async () => { throw new Error("connect failed for secret-key"); } });
    await expect(down.embed(["private text"], "query")).rejects.toThrow("could not be reached");
  });

  it("measures how alike two vectors are", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });
});

describe("merging rankings", () => {
  it("puts forward what ranks high in either list", () => {
    const score = fuse([[5, 6], [7, 5]]);
    expect([...score.keys()].sort((a, b) => score.get(b)! - score.get(a)!)).toEqual([5, 7, 6]);
    // Only what clearly stands out from the rest, and never an item without a vector.
    const crowd: (number[] | undefined)[] = [[1, 0], undefined, [0.9, 0.1], ...Array.from({ length: 20 }, () => [0.1, 1])];
    expect(closest(crowd, [1, 0], 5)).toEqual([0, 2]);
    expect(closest(crowd, [1, 0], 1)).toEqual([0]);
    // Nothing stands out when all are alike, or when there is nothing to compare.
    expect(closest(Array.from({ length: 10 }, () => [1, 0]), [1, 0], 5)).toEqual([]);
    expect(closest([], [1, 0], 5)).toEqual([]);
  });
});

describe("choosing documents by meaning", () => {
  const docs = [
    { title: "Handbook", content: long("Customers can be reimbursed in full within 30 days.") },
    { title: "Hiring", content: long("Interviews have three rounds and a take-home test.") },
    { title: "Offices", content: long("The Berlin office is closed on public holidays.") },
  ];
  const meaningOf = (question: string) => ({ query: ideaVector(question), docs: docs.map((d) => passages(d.content).map((p) => ideaVector(`${d.title}\n${p}`))) });

  it("finds a passage that says it in other words", () => {
    const question = "How do I get my money back?";
    // By words alone nothing matches, so the start of each document is given and the fact is missed.
    expect(chooseKnowledge(docs, question).map((d) => d.text).join("\n")).not.toContain("reimbursed");
    const picked = chooseKnowledge(docs, question, undefined, meaningOf(question));
    expect(picked.map((d) => d.text).join("\n")).toContain("reimbursed in full");
    expect(picked.find((d) => d.title === "Handbook")?.whole).toBe(false);
  });

  it("still finds an exact match, and does not need vectors for every document", () => {
    const question = "interview rounds for hiring";
    expect(chooseKnowledge(docs, question, undefined, meaningOf(question)).map((d) => d.title)).toEqual(["Hiring"]);
    const partial = meaningOf("When are the offices closed for a holiday?");
    partial.docs[0] = undefined as unknown as number[][];
    expect(chooseKnowledge(docs, "When are the offices closed for a holiday?", undefined, partial)[0].text).toContain("Berlin office");
  });
});

describe("choosing notes by meaning", () => {
  const pad = " padding".repeat(40);
  const notes = [
    { content: `Always sign off with the team name.${pad}`, pinned: true },
    ...Array.from({ length: 24 }, (_, i) => ({ content: `Generic note ${i}.${pad}`, pinned: false })),
    { content: `Bills go out on the last Friday of the month.${pad}`, pinned: false },
  ];

  it("gives the note that means the same, and keeps the pinned ones", () => {
    const question = "When do we send invoices?";
    // Not a word in common: by words alone the newest notes are given, and the bills note is left out.
    expect(chooseNotes(notes, question).given.some((n) => n.content.startsWith("Bills go out"))).toBe(false);
    const meaning = { query: ideaVector(question), notes: notes.map((n) => ideaVector(n.content)) };
    const { given } = chooseNotes(notes, question, undefined, meaning);
    expect(given[0].pinned).toBe(true);
    expect(given.some((n) => n.content.startsWith("Bills go out"))).toBe(true);
  });
});
