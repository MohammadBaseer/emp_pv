// Agent runs: an AI employee answers a task by following its approved job description. Its tools only ask a person (approvals.ts).
import { attachmentContext } from "./services/attachments.service.js";
import { schema, withOrg } from "@uswah/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import type { Llm } from "./config/llm.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import type { Embedder } from "./config/embeddings.js";
import { chooseKnowledge, describeKnowledge, PROMPT_BUDGET_CHARS } from "./services/knowledge-search.service.js";
import { describeBrief } from "./services/brief.service.js";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "./services/memory-search.service.js";
import { createSearch } from "./services/semantic-index.service.js";
import type { ToolRegistry } from "./tools/registry.js";
import { MICRO_PER_CENT, runsToday, spentThisMonth } from "./services/usage.service.js";
import type { Worker } from "./jobs/worker.js";

const { aiEmployees, approvals, jobDescriptionVersions: versions, projects, runJobs, taskComments, taskRuns, tasks, usageRecords, memories, knowledgeDocuments, feedbackItems } = schema;

const review = z.strictObject({ decision: z.enum(["accept", "changes"]), note: z.string().trim().max(10_000).optional() });

/** The saved prompt stays on the server; which files were read does not. */
const visible = (run: typeof taskRuns.$inferSelect) => ({ ...run, input: undefined, filesRead: run.input?.reads ?? [], documents: run.input?.documents ?? [], notes: run.input?.notes ?? null, meaning: run.input?.meaning ?? false });
/** `continue`: carry on with a task whose request was approved, without sending it back for changes first. */
const start = z.strictObject({ continue: z.boolean().optional() });
const APPROVED = ["approved", "edited_approved"];

/** What people decided, so that a later run builds on it and does not ask again. */
function outcome(request: typeof schema.approvals.$inferSelect) {
  const asked = (request.editedPayload ?? request.payload).question;
  if (asked) return asked.answer ? `- You asked: "${asked.question}". The answer: ${asked.answer}` : `- You asked: "${asked.question}". Nobody answered it; carry on with what you can and say what you assumed`;
  const { issue, pull, memories: notes } = request.editedPayload ?? request.payload;
  const title = (issue ?? pull)?.title ?? notes?.map((n) => n.content).join("; ");
  const what = title ? `${request.summary} "${title}"` : request.summary;
  if (request.status === "expired") return `- ${what}: expired, nobody decided in time. Ask again only if the work is still needed`;
  if (!APPROVED.includes(request.status)) return `- ${what}: rejected`;
  // Outside work leaves a link; without one it may not have happened.
  if ((issue || pull) && !request.resultUrl) return `- ${what}: approved, but it is not confirmed that it happened`;
  if (request.payload.automatic) return `- ${what}: saved`;
  return `- ${what}: approved and carried out${request.resultUrl ? ` (${request.resultUrl})` : ""}${pull ? "; not merged yet, so the branch is unchanged" : ""}`;
}

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response) => sendError(res, 404, "not_found", "Task not found");
const conflict = (res: Response, message: string) => () => sendError(res, 409, "conflict", message);

/** Why a run could not be started. The route shows it; other callers (a schedule, another employee) decide what to do. */
export interface StartProblem { status: number; code: string; message: string }
export type Started = { run: typeof taskRuns.$inferSelect } | { problem: StartProblem };
type RunTx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];
const fail = (status: number, code: string, message: string): { problem: StartProblem } => ({ problem: { status, code, message } });

/**
 * Starts a run of a task inside an open transaction: every check a person's "Start" passes (project open, employee active
 * with an approved job description, limits, budget) and the prompt, saved so the run can be repeated. `userId` is who
 * asked, or null when a rule did.
 */
export function createRunStarter({ registry, llm, dailyRunLimit, embedder }: { registry: ToolRegistry; llm: Llm; dailyRunLimit: number; embedder?: Embedder }) {
  const ownTask = (orgId: string, id: string) => and(eq(tasks.id, id), eq(tasks.organizationId, orgId));
  return async function startRun(tx: RunTx, orgId: string, taskId: string, options: { continue?: boolean }, userId: string | null): Promise<Started> {
      // One start at a time per organization, so concurrent requests cannot slip past a limit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
      // The row lock stops two requests from starting two runs.
      const [task] = await tx.select().from(tasks).where(ownTask(orgId, taskId)).for("update");
      if (!task) return fail(404, "not_found", "Task not found");
      const [project] = await tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd }).from(projects).where(eq(projects.id, task.projectId));
      if (project?.archivedAt) return fail(409, "conflict", "This project is archived. Restore it first.");
      if (project?.stoppedAt) return fail(409, "conflict", "The kill switch is on: no AI employee works in this project until an owner or admin turns it off");
      if (task.status === "done" || (task.status === "needs_review" && !options.continue)) return fail(409, "conflict", "Review or reopen the task first");
      if (options.continue) {
        const [latest] = await tx.select({ id: taskRuns.id }).from(taskRuns)
          .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.organizationId, orgId))).orderBy(desc(taskRuns.startedAt)).limit(1);
        const asked = latest ? await tx.select({ status: approvals.status }).from(approvals).where(and(eq(approvals.runId, latest.id), eq(approvals.organizationId, orgId))) : [];
        if (!asked.some((a) => APPROVED.includes(a.status))) return fail(409, "conflict", "There is no newly approved request to continue from");
      }
      const [employee] = task.assigneeEmployeeId
        ? await tx.select().from(aiEmployees).where(and(eq(aiEmployees.id, task.assigneeEmployeeId), eq(aiEmployees.organizationId, orgId)))
        : [];
      if (!employee || employee.status !== "active") return fail(409, "conflict", "Assign the task to an active employee");
      const [job] = employee.jobDescriptionId
        ? await tx.select().from(versions).where(and(eq(versions.jobDescriptionId, employee.jobDescriptionId), eq(versions.status, "approved")))
        : [];
      if (!job) return fail(409, "conflict", `${employee.name} needs an approved job description first`);

      const [running] = await tx.select({ id: taskRuns.id }).from(taskRuns).where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "running")));
      if (running) return fail(409, "conflict", "A run is already in progress");
      const [pending] = await tx.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")));
      if (pending) return fail(409, "conflict", "Approve or reject the pending request first");

      if ((await runsToday(tx, orgId)) >= dailyRunLimit) {
        return fail(429, "daily_limit", `The daily limit of ${dailyRunLimit} runs is used up. It resets at midnight UTC.`);
      }
      // No budget, or 0, means no limit.
      if (employee.monthlyBudgetCents) {
        // A running run has no cost yet, so a budgeted employee works on one task at a time.
        const [busy] = await tx.select({ id: taskRuns.id }).from(taskRuns)
          .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.employeeId, employee.id), eq(taskRuns.status, "running")));
        if (busy) return fail(409, "conflict", `${employee.name} is already working on a task`);
        if ((await spentThisMonth(tx, orgId, employee.id)) >= employee.monthlyBudgetCents * MICRO_PER_CENT) {
          return fail(429, "budget_reached", `${employee.name} has used this month's budget`);
        }
      }

      const [previous] = await tx.select().from(taskRuns)
        .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "succeeded"))).orderBy(desc(taskRuns.startedAt)).limit(1);
      const comments = await tx.select().from(taskComments).where(eq(taskComments.taskId, taskId)).orderBy(asc(taskComments.createdAt));
      const subtasks = await tx.select({ title: tasks.title }).from(tasks).where(eq(tasks.parentTaskId, taskId)).orderBy(asc(tasks.number));
      const decided = await tx.select().from(approvals)
        .where(and(eq(approvals.taskId, taskId), eq(approvals.organizationId, orgId))).orderBy(asc(approvals.createdAt));
      const allNotes = await tx.select({ id: memories.id, content: memories.content, pinned: memories.pinned }).from(memories)
        .where(and(eq(memories.employeeId, employee.id), eq(memories.organizationId, orgId)))
        .orderBy(desc(memories.pinned), desc(memories.createdAt));
      const documents = await tx.select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title, content: knowledgeDocuments.content }).from(knowledgeDocuments)
        .where(and(eq(knowledgeDocuments.projectId, task.projectId), eq(knowledgeDocuments.organizationId, orgId)))
        .orderBy(asc(knowledgeDocuments.createdAt));
      const asked = [task.title, task.descriptionMd, ...comments.map((c) => c.bodyMd)].join("\n");
      // By words, and by meaning too when there are more documents or notes than fit.
      const search = createSearch(tx, embedder, orgId, task.projectId, asked);
      const picked = chooseKnowledge(documents, asked, PROMPT_BUDGET_CHARS, await search.documents(documents));
      const given = describeKnowledge(picked);
      const notes = chooseNotes(allNotes, asked, NOTES_BUDGET_CHARS, await search.notes(allNotes));
      // What people wrote for this run. A tool may rely on it; it never includes what a model or a web page produced,
      // so comments written by employees are left out.
      // A task made from feedback has an outsider's words as its title and description, so those do not count either.
      // Nor do a subtask's: an employee wrote them (only employees make subtasks), perhaps from something it read.
      const [fromFeedback] = await tx.select({ id: feedbackItems.id }).from(feedbackItems)
        .where(and(eq(feedbackItems.taskId, taskId), eq(feedbackItems.organizationId, orgId))).limit(1);
      const notOurs = !!fromFeedback || !!task.parentTaskId;
      const byPeople = [...(notOurs ? [] : [task.title, task.descriptionMd]), ...comments.filter((c) => !c.authorEmployeeId).map((c) => c.bodyMd)].join("\n");
      const trusted = [byPeople, job.contentMd, ...notes.given.map((n) => n.content), ...picked.map((d) => d.text)].join("\n");
      const offers: { name: string; settings: Record<string, string>; instruction: string }[] = [];
      for (const tool of registry.all) {
        const offer = await tool.offer(tx, { orgId, employeeId: employee.id }, trusted);
        if (offer) offers.push({ name: tool.definition.name, ...offer });
      }
      const attached = await attachmentContext(tx, orgId, taskId);
      const input = {
        tools: Object.fromEntries(offers.map((o) => [o.name, o.settings])),
        ...(attached ? { attachments: attached.names } : {}),
        ...(given.titles.length ? { documents: given.titles } : {}),
        ...(notes.left ? { notes: { given: notes.given.length, total: allNotes.length } } : {}),
        ...(search.used ? { meaning: true } : {}),
        ...(notOurs ? { outside: true } : {}),
        model: project?.model ?? llm.model,
        system: [
          `You are ${employee.name}, ${employee.title}. Follow your job description.`,
          "You cannot send messages, run code or change anything yourself, and you cannot browse the web except as a tool below says. Never claim that you did.",
          ...offers.map((o) => o.instruction),
          ...(employee.autonomy !== "suggest" && offers.some((o) => registry.get(o.name)?.unasked)
            ? ["Subtasks and notes you ask for are usually saved without waiting for a person, so do not write that they wait for approval."]
            : []),
          "Your answer is a written draft for your team to review, in Markdown. Nothing in it has been carried out.",
          "Never write that something was implemented, deployed, sent, tested or completed. Write what you propose and what a person still has to do.",
          "Say clearly what you could not do or had to assume.",
          ...given.system,
          job.contentMd,
        ].join("\n\n"),
        prompt: [
          `Task: ${task.title}`,
          task.descriptionMd,
          attached?.block,
          describeBrief(project?.brief),
          describeNotes(notes, "What you remember (notes from your team; follow them where they apply to this task):"),
          given.block,
          previous?.resultMd && `Your previous answer:\n${previous.resultMd}`,
          subtasks.length && `Subtasks that already exist:\n${subtasks.map((s) => `- ${s.title}`).join("\n")}`,
          decided.length && `Requests already decided for this task (do not ask for the same thing again):\n${decided.map(outcome).join("\n")}`,
          options.continue && "Your request was approved or your question was answered. Carry on with what is left of the task. If nothing is left, say so.",
          comments.length && `Comments from your team, oldest first:\n${comments.map((c) => `- ${c.bodyMd}`).join("\n")}`,
        ].filter(Boolean).join("\n\n"),
      };
      const [run] = await tx.insert(taskRuns)
        .values({ organizationId: orgId, taskId, employeeId: employee.id, model: input.model, input, startedBy: userId })
        .returning();
      await tx.insert(runJobs).values({ runId: run.id, organizationId: orgId });
      await tx.insert(usageRecords).values({ runId: run.id, organizationId: orgId, projectId: task.projectId, employeeId: employee.id });
      await tx.update(tasks).set({ status: "in_progress", completedAt: null }).where(ownTask(orgId, taskId));
      return { run };

  };
}

export function runRoutes(db: Db, registry: ToolRegistry, llm: Llm | undefined, dailyRunLimit: number, worker?: Worker, embedder?: Embedder) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

  const ownTask = (orgId: string, id: string) => and(eq(tasks.id, id), eq(tasks.organizationId, orgId));
  const find = async (tx: Tx, orgId: string, id: string) => (await tx.select().from(tasks).where(ownTask(orgId, id)))[0];

  // What is being worked on right now; the web app polls this.
  router.get("/orgs/:orgId/projects/:projectId/active-runs", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
          if (!project) return null;
          return tx
            .select({ id: taskRuns.id, taskId: taskRuns.taskId, employeeId: taskRuns.employeeId, startedAt: taskRuns.startedAt })
            .from(taskRuns)
            .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
            .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "running")));
        })
      : null;
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json({ data });
  });

  router.get("/orgs/:orgId/tasks/:taskId/runs", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const data = isId(taskId)
      ? await withOrg(db, orgId, async (tx) =>
          (await find(tx, orgId, taskId))
            ? (await tx.select().from(taskRuns).where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.taskId, taskId))).orderBy(asc(taskRuns.startedAt))).map(visible)
            : null)
      : null;
    if (!data) return notFound(res);
    res.json({ data });
  });

  router.post("/orgs/:orgId/tasks/:taskId/runs", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const options = parse(res, start, req.body ?? {});
    if (!options) return;
    if (!isId(taskId)) return notFound(res);
    if (!llm) return sendError(res, 503, "llm_not_configured", "No AI model is configured. Set GEMINI_API_KEY for the API.");
    const startRun = createRunStarter({ registry, llm, dailyRunLimit, embedder });
    await withOrg(db, orgId, async (tx) => {
      const started = await startRun(tx, orgId, taskId, options, res.locals.user.id);
      return () => {
        if ("problem" in started) return sendError(res, started.problem.status, started.problem.code, started.problem.message);
        res.status(202).json(visible(started.run));
        worker?.wake();
      };
    }).then((respond) => respond());
  });

  // Stops a waiting or working run. An answer that arrives afterwards is thrown away.
  router.post("/orgs/:orgId/runs/:runId/cancel", requireRole(db, "member"), async (req, res) => {
    const { orgId, runId } = req.params as { orgId: string; runId: string };
    if (!isId(runId)) return sendError(res, 404, "not_found", "Run not found");
    await withOrg(db, orgId, async (tx) => {
      const own = and(eq(taskRuns.id, runId), eq(taskRuns.organizationId, orgId));
      const [run] = await tx.select().from(taskRuns).where(own).for("update");
      if (!run) return () => sendError(res, 404, "not_found", "Run not found");
      if (run.status !== "running") return conflict(res, "The run has already ended");
      const [cancelled] = await tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() }).where(own).returning();
      await tx.delete(runJobs).where(eq(runJobs.runId, runId));
      await tx.update(tasks).set({ status: "todo" }).where(and(ownTask(orgId, run.taskId), eq(tasks.status, "in_progress")));
      return () => res.json(visible(cancelled));
    }).then((respond) => respond());
  });

  // Accepting finishes the task; asking for changes puts it back with the note as a comment.
  router.post("/orgs/:orgId/tasks/:taskId/review", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, review, req.body);
    if (!input) return;
    if (!isId(taskId)) return notFound(res);
    await withOrg(db, orgId, async (tx) => {
      const [task] = await tx.select().from(tasks).where(ownTask(orgId, taskId)).for("update");
      if (!task) return () => notFound(res);
      if (task.status !== "needs_review") return conflict(res, "The task is not waiting for review");
      if (input.note) await tx.insert(taskComments).values({ organizationId: orgId, taskId, authorUserId: res.locals.user.id, bodyMd: input.note });
      const accepted = input.decision === "accept";
      const [updated] = await tx.update(tasks).set({ status: accepted ? "done" : "todo", completedAt: accepted ? new Date() : null })
        .where(ownTask(orgId, taskId)).returning();
      return () => res.json(updated);
    }).then((respond) => respond());
  });

  return router;
}
