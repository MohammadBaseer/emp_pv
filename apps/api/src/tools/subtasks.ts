// Inside Uswah: an employee asks for a task to be split into subtasks.
import { schema } from "@uswah/db";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { ToolCall } from "../config/llm.js";
import type { AgentTool } from "./types.js";

const { aiEmployees, projects, taskComments, tasks } = schema;

export const MAX_SUBTASKS = 10;
const NAME = "propose_subtasks";

// A manager may hand a subtask to one of their direct reports. The name is turned into an id when the request is made.
const subtask = z.strictObject({
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(5_000).optional(),
  assigneeEmployeeId: z.uuid().optional(), assigneeName: z.string().trim().max(100).optional(),
});
const subtaskList = z.array(subtask).min(1).max(MAX_SUBTASKS);
type Subtask = z.infer<typeof subtask>;

/** Unusable entries are dropped and long text is cut. */
function read(calls: ToolCall[]): Subtask[] | undefined {
  const text = (value: unknown, length: number) => (typeof value === "string" ? value.trim().slice(0, length) : "");
  const list = calls
    .filter((call) => call.name === NAME)
    .flatMap((call) => (Array.isArray(call.args.subtasks) ? (call.args.subtasks as unknown[]) : []))
    .flatMap((entry) => {
      const { title, description, assignee } = (entry ?? {}) as Record<string, unknown>;
      const named = text(title, 200);
      return named ? [{ title: named, description: text(description, 5_000) || undefined, assigneeName: text(assignee, 100) || undefined }] : [];
    })
    .slice(0, MAX_SUBTASKS);
  return list.length ? list : undefined;
}

interface Report { id: string; name: string; title: string }
type Tx = Parameters<NonNullable<AgentTool["offer"]>>[0];
/** Active colleagues in the project who report to this employee. */
async function reports(tx: Tx, orgId: string, employeeId: string): Promise<Report[]> {
  const [me] = await tx.select({ projectId: aiEmployees.projectId }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
  if (!me) return [];
  const rows = await tx.select({ id: aiEmployees.id, name: aiEmployees.name, title: aiEmployees.title }).from(aiEmployees)
    .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, me.projectId), eq(aiEmployees.status, "active"),
      or(eq(aiEmployees.managerId, employeeId), eq(aiEmployees.parentId, employeeId))));
  return rows.slice(0, 20);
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
            properties: { title: { type: "string" }, description: { type: "string" }, assignee: { type: "string", description: "Only if you manage a team: the name of one of your direct reports who should do this subtask." } },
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
  async offer(tx, { orgId, employeeId }) {
    const team = await reports(tx, orgId, employeeId);
    const base = "You may only ask for subtasks with the propose_subtasks tool; a person decides whether they are created.";
    if (!team.length) return { settings: {} as Record<string, string>, instruction: base };
    return {
      settings: { team: JSON.stringify(team) },
      instruction: `${base} You manage a team, so you may hand a subtask to one of your direct reports by naming them in "assignee" (only these: ${team.map((m) => `${m.name}, ${m.title}`).join("; ")}). They start only after a person approves and starts them; you cannot hand work to anyone else.`,
    };
  },
  async prepare(list, settings) {
    const team: Report[] = settings.team ? JSON.parse(settings.team) : [];
    const resolved: Subtask[] = [];
    for (const item of list) {
      const { assigneeName, ...rest } = item;
      if (!assigneeName) { resolved.push(rest); continue; }
      const member = team.find((m) => m.name.toLowerCase() === assigneeName.toLowerCase());
      if (!member) return { problem: `"${assigneeName}" is not one of your direct reports${team.length ? `. Your team: ${team.map((m) => m.name).join(", ")}` : ", and you have no team"}. Ask again, with a name from your team or without an assignee.` };
      resolved.push({ ...rest, assigneeEmployeeId: member.id, assigneeName: member.name });
    }
    return { value: resolved };
  },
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
    // A hand-over only counts if the colleague still works here and still reports to the delegating employee.
    const team = await reports(tx, approval.organizationId, approval.employeeId);
    const [manager] = await tx.select({ name: aiEmployees.name }).from(aiEmployees).where(and(eq(aiEmployees.id, approval.employeeId), eq(aiEmployees.organizationId, approval.organizationId)));
    const assignee = (s: Subtask) => team.find((m) => m.id === s.assigneeEmployeeId);
    const created = await tx.insert(tasks).values(list.map((s, i) => ({
      organizationId: approval.organizationId, projectId: approval.projectId, parentTaskId: approval.taskId, number: next - list.length + i,
      title: s.title, descriptionMd: s.description ?? null, createdByUserId: userId, sortOrder: (last?.sortOrder ?? 0) + 1 + i,
      ...(assignee(s) ? { assigneeEmployeeId: assignee(s)!.id, status: "todo" as const } : {}),
    }))).returning({ id: tasks.id, number: tasks.number });
    // The hand-over is visible on the new task, written by the manager.
    const notes = list.flatMap((s, i) => assignee(s) ? [{
      organizationId: approval.organizationId, taskId: created.find((t) => t.number === next - list.length + i)!.id, authorEmployeeId: approval.employeeId,
      bodyMd: `${manager?.name ?? "Your manager"} handed this to ${assignee(s)!.name}.${s.description ? `

${s.description}` : ""}`,
    }] : []);
    if (notes.length) await tx.insert(taskComments).values(notes);
    return undefined;
  },
};
