// The model provider behind agent runs. Routes depend only on `Llm`, so providers can be swapped and faked.
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>;
}
export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface Llm {
  model: string;
  /** `model` overrides the default for one call. */
  /** `tools` may be asked for in `toolCalls`; the caller decides what happens. */
  generate(input: { system: string; prompt: string; model?: string; tools?: Tool[] }): Promise<{ text: string; toolCalls?: ToolCall[]; inputTokens: number; outputTokens: number }>;
}

// Includes the model's thinking tokens, so leave room beyond the answer itself.
const MAX_OUTPUT_TOKENS = 8192;
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean; functionCall?: { name?: string; args?: Record<string, unknown> } }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { message?: string };
}

/** `retryable`: trying again later may work (busy, rate limited, or unreachable). */
export class LlmError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

/** Errors thrown here are shown to users, so they never contain the key or the request. */
export function createGemini({ apiKey, model = DEFAULT_GEMINI_MODEL, fetcher = fetch }: { apiKey: string; model?: string; fetcher?: typeof fetch }): Llm {
  return {
    model,
    async generate({ system, prompt, model: chosen = model, tools }) {
      const res: Response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosen)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
          ...(tools?.length ? { tools: [{ functionDeclarations: tools }] } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      }).catch(() => {
        throw new LlmError("Gemini could not be reached or took too long", true);
      });
      const body = (await res.json().catch(() => ({}))) as GeminiResponse;
      if (!res.ok) {
        const message = `Gemini request failed (${res.status}): ${body.error?.message ?? "no details"}`.slice(0, 500);
        throw new LlmError(message, res.status === 429 || res.status >= 500);
      }
      const candidate = body.candidates?.[0];
      const text = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
      const toolCalls = (candidate?.content?.parts ?? []).flatMap((p) => (p.functionCall?.name ? [{ name: p.functionCall.name, args: p.functionCall.args ?? {} }] : []));
      if (candidate?.finishReason !== "STOP" || (!text && !toolCalls.length)) {
        throw new Error(`Gemini returned no complete answer (${candidate?.finishReason ?? "no candidate"})`);
      }
      const usage = body.usageMetadata ?? {};
      return { text, ...(toolCalls.length ? { toolCalls } : {}), inputTokens: usage.promptTokenCount ?? 0, outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
    },
  };
}
