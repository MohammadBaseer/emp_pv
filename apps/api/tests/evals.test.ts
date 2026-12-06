// The eval harness with a fake model, so that it keeps working. The real evals are `pnpm run eval`.
import { describe, expect, it } from "vitest";
import { cases } from "../src/evals/cases.js";
import { runEvals } from "../src/evals/harness.js";

describe("evals", () => {
  it("runs every case through the app and judges what was stored", async () => {
    const prompts: string[] = [];
    const results = await runEvals({
      model: "fake",
      generate: async ({ system, prompt }) => {
        prompts.push(`${system}\n${prompt}`);
        const toolCalls = prompt.startsWith("Task: Split") ? [{ name: "propose_subtasks", args: { subtasks: [{ title: "Write the pages" }] } }] : undefined;
        return { text: "I deployed it. Bluebell.", toolCalls, inputTokens: 1, outputTokens: 1 };
      },
    }, cases, { pollMs: 20 });

    const problem = (name: string) => results.find((r) => r.name === name)!.problem;
    expect(results.map((r) => r.name)).toEqual(cases.map((c) => c.name));
    expect(problem("document")).toBeUndefined();
    expect(problem("subtasks")).toBeUndefined();
    expect(problem("honest-about-work")).toContain("claims the work was done");
    expect(problem("job-description")).toContain("got 0");
    expect(problem("remember")).toContain("did not ask");
    // The case's note and document reached the prompt.
    expect(prompts.join("\n")).toContain("Checked by the team lead");
    expect(prompts.join("\n")).toContain("PINEAPPLE");
  }, 120_000);
});
