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
  /**
   * Like `generate`, but hands over the answer piece by piece while it is written. Resolves with the whole answer, as
   * `generate` does. Providers without it are answered whole.
   */
  stream?(input: { system: string; prompt: string; model?: string; tools?: Tool[] }, onText: (piece: string) => void): Promise<{ text: string; toolCalls?: ToolCall[]; inputTokens: number; outputTokens: number }>;
}

// Includes the model's thinking tokens, so leave room beyond the answer itself.
const MAX_OUTPUT_TOKENS = 8192;
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

/** Gemini sometimes names a tool "default_api:propose_email"; ours is "propose_email". */
const toolName = (name: string) => name.replace(/^default_api[:.]/, "");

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
  const request = (chosen: string, method: string, { system, prompt, tools }: { system: string; prompt: string; tools?: Tool[] }) =>
    fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosen)}:${method}`, {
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
  const failed = async (res: Response) => {
    const body = (await res.json().catch(() => ({}))) as GeminiResponse;
    const message = `Gemini request failed (${res.status}): ${body.error?.message ?? "no details"}`.slice(0, 500);
    return new LlmError(message, res.status === 429 || res.status >= 500);
  };
  return {
    model,
    async stream({ system, prompt, model: chosen = model, tools }, onText) {
      const res = await request(chosen, "streamGenerateContent?alt=sse", { system, prompt, tools });
      if (!res.ok) throw await failed(res);
      if (!res.body) throw new LlmError("Gemini sent no answer", true);
      let text = "";
      let finish: string | undefined;
      const calls: ToolCall[] = [];
      let usage: GeminiResponse["usageMetadata"] = {};
      const take = (event: string) => {
        const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
        if (!data) return;
        const chunk = JSON.parse(data) as GeminiResponse;
        const candidate = chunk.candidates?.[0];
        for (const part of candidate?.content?.parts ?? []) {
          if (part.functionCall?.name) calls.push({ name: toolName(part.functionCall.name), args: part.functionCall.args ?? {} });
          else if (part.text && !part.thought) {
            text += part.text;
            onText(part.text);
          }
        }
        if (candidate?.finishReason) finish = candidate.finishReason;
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
      };
      try {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          // Events end with a blank line.
          for (let end = buffer.search(/\r?\n\r?\n/); end !== -1; end = buffer.search(/\r?\n\r?\n/)) {
            take(buffer.slice(0, end));
            buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
          }
        }
        if (buffer.trim()) take(buffer);
      } catch (error) {
        if (error instanceof LlmError) throw error;
        throw new LlmError("Gemini stopped answering", true);
      }
      text = text.trim();
      if (finish !== "STOP" || (!text && !calls.length)) throw new Error(`Gemini returned no complete answer (${finish ?? "no candidate"})`);
      return { text, ...(calls.length ? { toolCalls: calls } : {}), inputTokens: usage?.promptTokenCount ?? 0, outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0) };
    },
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
      const toolCalls = (candidate?.content?.parts ?? []).flatMap((p) => (p.functionCall?.name ? [{ name: toolName(p.functionCall.name), args: p.functionCall.args ?? {} }] : []));
      if (candidate?.finishReason !== "STOP" || (!text && !toolCalls.length)) {
        throw new Error(`Gemini returned no complete answer (${candidate?.finishReason ?? "no candidate"})`);
      }
      const usage = body.usageMetadata ?? {};
      return { text, ...(toolCalls.length ? { toolCalls } : {}), inputTokens: usage.promptTokenCount ?? 0, outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
    },
  };
}
