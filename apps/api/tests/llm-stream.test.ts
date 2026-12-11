// Streaming answers from Gemini: pieces arrive as they are written, the whole answer and its cost are the same as without streaming.
import { describe, expect, it } from "vitest";
import { createGemini, LlmError } from "../src/config/llm.js";

const encoder = new TextEncoder();
/** A fake Gemini that sends `events` as server-sent events, cut into `size`-byte chunks so events can be split in the middle. */
function sse(events: object[], size = 17, status = 200): typeof fetch {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join("");
  return (async () => {
    const bytes = encoder.encode(text);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.slice(i, i + size));
        controller.close();
      },
    });
    return new Response(status === 200 ? body : JSON.stringify({ error: { message: "quota" } }), { status });
  }) as typeof fetch;
}
const part = (text: string, extra: object = {}) => ({ candidates: [{ content: { parts: [{ text }] }, ...extra }] });

describe("Gemini streaming", () => {
  it("hands over each piece and returns the whole answer with its usage", async () => {
    const llm = createGemini({
      apiKey: "k",
      fetcher: sse([
        part("Hel"),
        { candidates: [{ content: { parts: [{ text: "thinking about it", thought: true }, { text: "lo " }] } }] },
        { ...part("there", { finishReason: "STOP" }), usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, thoughtsTokenCount: 2 } },
      ]),
    });
    const pieces: string[] = [];
    const answer = await llm.stream!({ system: "s", prompt: "p" }, (p) => pieces.push(p));
    expect(pieces).toEqual(["Hel", "lo ", "there"]);
    expect(answer).toEqual({ text: "Hello there", inputTokens: 10, outputTokens: 5 });
  });

  it("asks for the streaming endpoint with the key in a header, not in the address", async () => {
    let called = "";
    let headers: unknown;
    const inner = sse([part("ok", { finishReason: "STOP" })]);
    const llm = createGemini({ apiKey: "secret-key", fetcher: ((url: string, init?: RequestInit) => { called = url; headers = init?.headers; return inner(url, init); }) as typeof fetch });
    await llm.stream!({ system: "s", prompt: "p" }, () => {});
    expect(called).toContain(":streamGenerateContent?alt=sse");
    expect(called).not.toContain("secret-key");
    expect((headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
  });

  it("reports busy servers as retryable, and an unfinished answer as an error without the key", async () => {
    const busy = createGemini({ apiKey: "secret-key", fetcher: sse([], 17, 503) });
    await expect(busy.stream!({ system: "s", prompt: "p" }, () => {})).rejects.toMatchObject({ retryable: true });
    await expect(busy.stream!({ system: "s", prompt: "p" }, () => {})).rejects.toBeInstanceOf(LlmError);

    const cut = createGemini({ apiKey: "secret-key", fetcher: sse([part("half an ans")]) });
    const error = await cut.stream!({ system: "s", prompt: "p" }, () => {}).catch((e: Error) => e);
    expect((error as Error).message).toContain("no complete answer");
    expect((error as Error).message).not.toContain("secret-key");

    const unreachable = createGemini({ apiKey: "k", fetcher: (async () => { throw new Error("offline"); }) as typeof fetch });
    await expect(unreachable.stream!({ system: "s", prompt: "p" }, () => {})).rejects.toMatchObject({ retryable: true });
  });

  it("returns tool calls without text", async () => {
    const llm = createGemini({ apiKey: "k", fetcher: sse([{ candidates: [{ content: { parts: [{ functionCall: { name: "propose_subtasks", args: { subtasks: [] } } }] }, finishReason: "STOP" }] }]) });
    const answer = await llm.stream!({ system: "s", prompt: "p" }, () => {});
    expect(answer.toolCalls).toEqual([{ name: "propose_subtasks", args: { subtasks: [] } }]);
  });
});
