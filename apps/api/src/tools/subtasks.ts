// Inside Uswah: an employee asks for a task to be split into subtasks.
import { schema } from "@uswah/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { ToolCall } from "../llm.js";
import type { AgentTool } from "./types.js";

const { projects, tasks } = schema;

export const MAX_SUBTASKS = 10;
const NAME = "propose_subtasks";

const subtask = z.strictObject({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(5_000).optional() });
const subtaskList = z.array(subtask).min(1).max(MAX_SUBTASKS);
type Subtask = z.infer<typeof subtask>;

/** Unusable entries are dropped and long text is cut. */
function read(calls: ToolCall[]): Subtask[] | undefined {
  const text = (value: unknown, length: number) => (typeof value === "string" ? value.trim().slice(0, length) : "");
  const list = calls
    .filter((call) => call.name === NAME)
    .flatMap((call) => (Array.isArray(call.args.subtasks) ? (call.args.subtasks as unknown[]) : []))
    .flatMap((entry) => {
      const { title, description } = (entry ?? {}) as Record<string, unknown>;
      const named = text(title, 200);
      return named ? [{ title: named, description: text(description, 5_000) || undefined }] : [];
    })
    .slice(0, MAX_SUBTASKS);
  return list.length ? list : undefined;
}

export const subtasksTool: AgentTool<Subtask[]> = {
  definition: {
    name: NAME,
    description: `Ask your team to add up to ${MAX_SUBTASKS} subtasks to this task. A person decides; nothing is created until they approve. Use it only when the work should be split into separate steps.`,
    parameters: {
      type: "object",
      properties: {
        subtasks: {
          type: "array",
          items: {
            type: "object",
            properties: { title: { type: "string" }, description: { type: "string" } },
            required: ["title"],
          },
        },
      },
      required: ["subtasks"],
    },
  },
  edit: { field: "subtasks", schema: subtaskList },
  approver: "member",
  unasked: "always",
  offer: async () => ({ settings: {}, instruction: "You may only ask for subtasks with the propose_subtasks tool; a person decides whether they are created." }),
  read,
  request: (list) => ({ summary: `Add ${list.length} subtask${list.length === 1 ? "" : "s"}`, payload: { subtasks: list } }),
  edited: (_payload, edit) => ({ subtasks: edit as Subtask[] }),
  async approve(tx, { approval, payload, userId }) {
    const list = payload.subtasks!;
    // Updating the counter also locks the project row until commit.
    const [{ next }] = await tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + ${list.length}` })
      .where(and(eq(projects.id, approval.projectId), eq(projects.organizationId, approval.organizationId))).returning({ next: projects.nextTaskNumber });
    const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
      .where(and(eq(tasks.projectId, approval.projectId), eq(tasks.organizationId, approval.organizationId), eq(tasks.status, "backlog")))
      .orderBy(desc(tasks.sortOrder)).limit(1);
    await tx.insert(tasks).values(list.map((s, i) => ({
      organizationId: approval.organizationId, projectId: approval.projectId, parentTaskId: approval.taskId, number: next - list.length + i,
      title: s.title, descriptionMd: s.description ?? null, createdByUserId: userId, sortOrder: (last?.sortOrder ?? 0) + 1 + i,
    })));
    return undefined;
  },
};
