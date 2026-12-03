// The model provider behind agent runs. Routes depend only on `Llm`, so providers can be swapped and faked.
export interface Llm {
  model: string;
  /** `model` overrides the default for one call. */
  generate(input: { system: string; prompt: string; model?: string }): Promise<{ text: string; inputTokens: number; outputTokens: number }>;
}

// Includes the model's thinking tokens, so leave room beyond the answer itself.
const MAX_OUTPUT_TOKENS = 8192;
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { message?: string };
}

/** Errors thrown here are shown to users, so they never contain the key or the request. */
export function createGemini({ apiKey, model = DEFAULT_GEMINI_MODEL, fetcher = fetch }: { apiKey: string; model?: string; fetcher?: typeof fetch }): Llm {
  return {
    model,
    async generate({ system, prompt, model: chosen = model }) {
      const res = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosen)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
        }),
        signal: AbortSignal.timeout(120_000),
      });
      const body = (await res.json().catch(() => ({}))) as GeminiResponse;
      if (!res.ok) throw new Error(`Gemini request failed (${res.status}): ${body.error?.message ?? "no details"}`.slice(0, 500));
      const candidate = body.candidates?.[0];
      const text = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
      if (candidate?.finishReason !== "STOP" || !text) {
        throw new Error(`Gemini returned no complete answer (${candidate?.finishReason ?? "no candidate"})`);
      }
      const usage = body.usageMetadata ?? {};
      return { text, inputTokens: usage.promptTokenCount ?? 0, outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
    },
  };
}
