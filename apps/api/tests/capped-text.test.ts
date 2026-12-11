import { describe, expect, it } from "vitest";
import { cappedText } from "../src/utils/capped-text.js";

describe("reading a download", () => {
  it("stops at the limit, even when the file never ends", async () => {
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new TextEncoder().encode("a".repeat(1_000))),
      cancel: () => void (cancelled = true),
    });
    expect(await cappedText(new Response(endless), 2_500)).toHaveLength(2_500);
    expect(cancelled).toBe(true);
  });
  it("keeps a short file whole, with its letters", async () => {
    expect(await cappedText(new Response("سلام"), 100)).toBe("سلام");
  });
});
