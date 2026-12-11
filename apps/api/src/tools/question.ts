// Inside Uswah: an employee asks its team a question it cannot answer itself. It waits with the other requests;
// the answer is saved as a comment on the task, which the next run reads. The question is left out of that comment:
// comments count as the team's own words, and the model wrote the question.
import { schema } from "@uswah/db";
import { z } from "zod";
import type { AgentTool } from "./types.js";

export const QUESTION_TOOL = "ask_question";
const MAX_QUESTION = 1_000;
const answered = z.strictObject({ answer: z.string().trim().min(1, "Write an answer").max(5_000) });

export const questionTool: AgentTool<string> = {
  definition: {
    name: QUESTION_TOOL,
    description: "Ask your team one question when you are missing something you need to do the task. A person answers, and you carry on afterwards.",
    parameters: { type: "object", properties: { question: { type: "string" } }, required: ["question"] },
  },
  edit: { field: "question", schema: answered },
  approver: "member",
  offer: async () => ({
    settings: {},
    instruction: "If something you need is missing and you cannot reasonably assume it, ask your team with the ask_question tool, one clear question. Do not ask what the task, its comments or your notes already answer, and never ask for passwords or keys.",
  }),
  read(calls) {
    const asked = calls.find((call) => call.name === QUESTION_TOOL)?.args.question;
    const text = typeof asked === "string" ? asked.trim().slice(0, MAX_QUESTION) : "";
    return text || undefined;
  },
  request: (question) => ({ summary: `Question: ${question.length > 150 ? `${question.slice(0, 150)}…` : question}`, payload: { question: { question } } }),
  edited: (payload, edit) => ({ question: { question: payload.question!.question, answer: (edit as z.infer<typeof answered>).answer } }),
  async approve(tx, { approval, payload, userId }) {
    const { answer } = payload.question!;
    if (!answer) return { status: 400, code: "validation_failed", message: "Write an answer, or reject the question" };
    await tx.insert(schema.taskComments).values({
      organizationId: approval.organizationId, taskId: approval.taskId, authorUserId: userId, bodyMd: `Answer to your question: ${answer}`,
    });
    return undefined;
  },
};
