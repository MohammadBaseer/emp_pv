// Agent runs: an AI employee answers a task by following its approved job description. No tools yet.
import { schema, withOrg } from "@crew/db";
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import type { Llm } from "./llm.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { MICRO_PER_CENT, runCost, runsToday, spentThisMonth } from "./usage.js";

const { aiEmployees, jobDescriptionVersions: versions, projects, taskComments, taskRuns, tasks, usageRecords } = schema;

/** A run still "running" after this long was lost, for example by a server restart. */
const STALE_MS = 5 * 60_000;
const review = z.strictObject({ decision: z.enum(["accept", "changes"]), note: z.string().trim().max(10_000).optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response) => sendError(res, 404, "not_found", "Task not found");
const conflict = (res: Response, message: string) => () => sendError(res, 409, "conflict", message);

export function runRoutes(db: Db, llm: Llm | undefined, dailyRunLimit: number) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

  const ownTask = (orgId: string, id: string) => and(eq(tasks.id, id), eq(tasks.organizationId, orgId));
  const find = async (tx: Tx, orgId: string, id: string) => (await tx.select().from(tasks).where(ownTask(orgId, id)))[0];

  /** Calls the model outside any transaction, then records the outcome. */
  async function execute(model: Llm, orgId: string, runId: string, taskId: string, input: { system: string; prompt: string; model: string }) {
    let outcome: Partial<typeof taskRuns.$inferInsert>;
    let cost = 0;
    try {
      const { text, inputTokens, outputTokens } = await model.generate(input);
      outcome = { status: "succeeded", resultMd: text, inputTokens, outputTokens };
      cost = runCost(input.model, inputTokens, outputTokens);
    } catch (error) {
      outcome = { status: "failed", error: (error as Error).message.slice(0, 500) };
    }
    await withOrg(db, orgId, async (tx) => {
      await tx.update(usageRecords).set({ costMicroUsd: cost }).where(eq(usageRecords.runId, runId));
      const [finished] = await tx.update(taskRuns).set({ ...outcome, finishedAt: new Date() })
        .where(and(eq(taskRuns.id, runId), eq(taskRuns.status, "running"))).returning({ id: taskRuns.id });
      if (!finished) return;
      // If a person moved the card in the meantime, their choice stays.
      await tx.update(tasks).set({ status: outcome.status === "succeeded" ? "needs_review" : "failed" })
        .where(and(ownTask(orgId, taskId), eq(tasks.status, "in_progress")));
    });
  }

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
            .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "running"), gte(taskRuns.startedAt, new Date(Date.now() - STALE_MS))));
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
            ? tx.select().from(taskRuns).where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.taskId, taskId))).orderBy(asc(taskRuns.startedAt))
            : null)
      : null;
    if (!data) return notFound(res);
    res.json({ data });
  });

  router.post("/orgs/:orgId/tasks/:taskId/runs", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    if (!isId(taskId)) return notFound(res);
    if (!llm) return sendError(res, 503, "llm_not_configured", "No AI model is configured. Set GEMINI_API_KEY for the API.");
    await withOrg(db, orgId, async (tx) => {
      // One start at a time per organization, so concurrent requests cannot slip past a limit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
      // The row lock stops two requests from starting two runs.
      const [task] = await tx.select().from(tasks).where(ownTask(orgId, taskId)).for("update");
      if (!task) return () => notFound(res);
      if (task.status === "done" || task.status === "needs_review") return conflict(res, "Review or reopen the task first");
      const [employee] = task.assigneeEmployeeId
        ? await tx.select().from(aiEmployees).where(and(eq(aiEmployees.id, task.assigneeEmployeeId), eq(aiEmployees.organizationId, orgId)))
        : [];
      if (!employee || employee.status !== "active") return conflict(res, "Assign the task to an active employee");
      const [job] = employee.jobDescriptionId
        ? await tx.select().from(versions).where(and(eq(versions.jobDescriptionId, employee.jobDescriptionId), eq(versions.status, "approved")))
        : [];
      if (!job) return conflict(res, `${employee.name} needs an approved job description first`);

      await tx.update(taskRuns).set({ status: "failed", error: "The run was interrupted", finishedAt: new Date() })
        .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "running"), lt(taskRuns.startedAt, new Date(Date.now() - STALE_MS))));
      const [running] = await tx.select({ id: taskRuns.id }).from(taskRuns).where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "running")));
      if (running) return conflict(res, "A run is already in progress");

      if ((await runsToday(tx, orgId)) >= dailyRunLimit) {
        return () => sendError(res, 429, "daily_limit", `The daily limit of ${dailyRunLimit} runs is used up. It resets at midnight UTC.`);
      }
      // No budget, or 0, means no limit.
      if (employee.monthlyBudgetCents) {
        // A running run has no cost yet, so a budgeted employee works on one task at a time.
        const [busy] = await tx.select({ id: taskRuns.id }).from(taskRuns)
          .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.employeeId, employee.id), eq(taskRuns.status, "running"), gte(taskRuns.startedAt, new Date(Date.now() - STALE_MS))));
        if (busy) return conflict(res, `${employee.name} is already working on a task`);
        if ((await spentThisMonth(tx, orgId, employee.id)) >= employee.monthlyBudgetCents * MICRO_PER_CENT) {
          return () => sendError(res, 429, "budget_reached", `${employee.name} has used this month's budget`);
        }
      }

      const [previous] = await tx.select().from(taskRuns)
        .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.status, "succeeded"))).orderBy(desc(taskRuns.startedAt)).limit(1);
      const comments = await tx.select().from(taskComments).where(eq(taskComments.taskId, taskId)).orderBy(asc(taskComments.createdAt));
      const [project] = await tx.select({ model: projects.llmModel }).from(projects).where(eq(projects.id, task.projectId));
      const input = {
        model: project?.model ?? llm.model,
        system: [
          `You are ${employee.name}, ${employee.title}. Follow your job description.`,
          "You have no tools: you cannot send messages, browse, run code or change anything. Never claim that you did.",
          "Answer with the finished work in Markdown. Say clearly what you could not do or had to assume.",
          job.contentMd,
        ].join("\n\n"),
        prompt: [
          `Task: ${task.title}`,
          task.descriptionMd,
          previous?.resultMd && `Your previous answer:\n${previous.resultMd}`,
          comments.length && `Comments from your team, oldest first:\n${comments.map((c) => `- ${c.bodyMd}`).join("\n")}`,
        ].filter(Boolean).join("\n\n"),
      };
      const [run] = await tx.insert(taskRuns)
        .values({ organizationId: orgId, taskId, employeeId: employee.id, model: input.model, startedBy: res.locals.user.id })
        .returning();
      await tx.insert(usageRecords).values({ runId: run.id, organizationId: orgId, projectId: task.projectId, employeeId: employee.id });
      await tx.update(tasks).set({ status: "in_progress", completedAt: null }).where(ownTask(orgId, taskId));
      return () => {
        res.status(202).json(run);
        execute(llm, orgId, run.id, taskId, input).catch((error) => console.error("Run could not be saved", run.id, error));
      };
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
