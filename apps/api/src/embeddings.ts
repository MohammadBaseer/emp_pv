// Turns text into vectors, so that search can find text that means the same in other words ("money back"
// and "refund"). Search depends only on `Embedder`, so the provider can be swapped and faked in tests.
import { LlmError } from "./llm.js";

export interface Embedder {
  /** Vectors of different models are never compared; a new model means they are made again. */
  model: string;
  /** One vector per text, in the same order. `query` is the question, `document` is what is searched. */
  embed(texts: string[], kind: "query" | "document"): Promise<number[][]>;
}

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001";
/** Smaller than the model's own size: enough to tell passages apart, and four times less to store. */
const DIMENSIONS = 512;
/** What one request may carry. */
const BATCH = 100;

interface EmbedResponse {
  embeddings?: { values?: number[] }[];
  error?: { message?: string };
}

/** Unit length, so that the dot product of two vectors is their cosine. Rounded, to keep what is stored small. */
function unit(values: number[]): number[] {
  const length = Math.sqrt(values.reduce((total, v) => total + v * v, 0)) || 1;
  return values.map((v) => Math.round((v / length) * 1e4) / 1e4);
}

/** Errors thrown here are shown in logs only, and never contain the key or the text. */
export function createGeminiEmbedder({ apiKey, model = DEFAULT_EMBEDDING_MODEL, fetcher = fetch }: { apiKey: string; model?: string; fetcher?: typeof fetch }): Embedder {
  return {
    model,
    async embed(texts, kind) {
      const out: number[][] = [];
      for (let from = 0; from < texts.length; from += BATCH) {
        const batch = texts.slice(from, from + BATCH);
        const res: Response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            requests: batch.map((text) => ({
              model: `models/${model}`,
              content: { parts: [{ text }] },
              taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
              outputDimensionality: DIMENSIONS,
            })),
          }),
          signal: AbortSignal.timeout(15_000),
        }).catch(() => {
          throw new LlmError("The embedding service could not be reached or took too long", true);
        });
        const body = (await res.json().catch(() => ({}))) as EmbedResponse;
        if (!res.ok) throw new LlmError(`Embedding request failed (${res.status}): ${body.error?.message ?? "no details"}`.slice(0, 300), res.status === 429 || res.status >= 500);
        const vectors = (body.embeddings ?? []).map((e) => e.values ?? []);
        if (vectors.length !== batch.length || vectors.some((v) => !v.length)) throw new LlmError("The embedding service returned fewer vectors than texts");
        out.push(...vectors.map(unit));
      }
      return out;
    },
  };
}

/** How alike two vectors are, from -1 to 1. */
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
