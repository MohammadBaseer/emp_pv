// Before a run's answer reaches a person, the employee reads it once more against its job description and the task.
// The check can only rewrite the answer: it is given no other tools, so it can never ask for an action.
import type { Llm, Tool } from "../config/llm.js";

const REPORT = "report_self_check";
const tool: Tool = {
  name: REPORT,
  description: "Report whether the draft answer meets the job description and does what the task asks.",
  parameters: {
    type: "object",
    properties: {
      passes: { type: "boolean" },
      gaps: { type: "array", items: { type: "string" }, description: "What is missing or wrong, in a few words each" },
      improved_answer: { type: "string", description: "Only when it does not pass: the complete corrected answer, in Markdown" },
    },
    required: ["passes"],
  },
};

export interface SelfCheck {
  /** The answer to keep: the draft, or the corrected one. */
  text: string;
  /** What happened, for the run's log. */
  note: string;
  inputTokens: number;
  outputTokens: number;
}

export async function selfCheck(llm: Llm, input: { system: string; prompt: string; model: string }, draft: string): Promise<SelfCheck> {
  const kept = (note: string, inputTokens = 0, outputTokens = 0): SelfCheck => ({ text: draft, note, inputTokens, outputTokens });
  try {
    const answer = await llm.generate({
      model: input.model,
      system: input.system,
      prompt: [
        input.prompt,
        `Your draft answer:\n${draft}`,
        `Before it goes to your team, check the draft against your job description (including any definition of done) and against the task. Look for parts of the task that are missing, rules of your job that are broken, and claims that nothing supports. Then call ${REPORT} once. Pass the draft unless something really needs to change.`,
      ].join("\n\n"),
      tools: [tool],
    });
    const used = [answer.inputTokens, answer.outputTokens] as const;
    const report = answer.toolCalls?.find((call) => call.name === REPORT)?.args;
    if (typeof report?.passes !== "boolean") return kept("Self-check gave no result, so the answer is unchanged", ...used);
    if (report.passes) return kept("Self-check passed: the answer matches the job description and the task", ...used);
    const gaps = (Array.isArray(report.gaps) ? report.gaps : []).filter((g): g is string => typeof g === "string").join("; ").slice(0, 500);
    const better = typeof report.improved_answer === "string" ? report.improved_answer.trim() : "";
    if (!better) return kept(`Self-check found gaps, check them yourself: ${gaps || "not described"}`, ...used);
    return { text: better, note: `Self-check improved the answer: ${gaps || "gaps not described"}`, inputTokens: used[0], outputTokens: used[1] };
  } catch {
    // The work is done already; a failed check must not lose it.
    return kept("Self-check could not be done, so the answer is unchanged");
  }
}
