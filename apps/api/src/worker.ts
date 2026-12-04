// Runs queued agent work. The queue is a PostgreSQL table, so waiting and interrupted runs survive
// restarts. (docs/08 plans Redis and BullMQ; this stands in until more than runs needs a queue.)
import { schema, withOrg, withWorker } from "@crew/db";
import { and, asc, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Llm } from "./llm.js";
import { LlmError } from "./llm.js";
import type { Db } from "./organizations.js";
import type { ToolRegistry } from "./tools/registry.js";
import type { AgentTool, Settings } from "./tools/types.js";
import { runCost } from "./usage.js";

const { approvals, organizations, runJobs, taskRuns, tasks, usageRecords } = schema;

export const MAX_ATTEMPTS = 3;
/** How long one attempt owns a job. Longer than the model request timeout. */
const LEASE_MS = 3 * 60_000;
const PARALLEL = 3;

export interface Worker {
  /** Looks for work now. */
  wake(): void;
  /** Also looks every few seconds, which picks up work left over from a restart. */
  start(): void;
  stop(): void;
}

export function createWorker(db: Db, llm: Llm, registry: ToolRegistry, { retryDelaysMs = [5_000, 30_000], pollMs = 3_000 } = {}): Worker {
  let active = 0;
  let stopped = false;
  let interval: ReturnType<typeof setInterval> | undefined;

  /** Takes the oldest job that is due. SKIP LOCKED lets several API processes share the queue. */
  const claim = () =>
    withWorker(db, async (tx) => {
      const [job] = await tx.select().from(runJobs)
        .where(and(lte(runJobs.availableAt, new Date()), or(isNull(runJobs.lockedUntil), lt(runJobs.lockedUntil, new Date()))))
        .orderBy(asc(runJobs.availableAt)).limit(1).for("update", { skipLocked: true });
      if (!job) return null;
      await tx.update(runJobs).set({ lockedUntil: new Date(Date.now() + LEASE_MS), attempts: sql`${runJobs.attempts} + 1` })
        .where(eq(runJobs.runId, job.runId));
      return { ...job, attempts: job.attempts + 1 };
    });

  async function process(model: Llm, job: typeof runJobs.$inferSelect) {
    const { runId, organizationId: orgId, attempts } = job;
    const [run] = await withOrg(db, orgId, (tx) => tx.select().from(taskRuns).where(eq(taskRuns.id, runId)));
    if (!run || run.status !== "running") {
      await withOrg(db, orgId, (tx) => tx.delete(runJobs).where(eq(runJobs.runId, runId)));
      return;
    }

    // Suspending cancels runs; this catches one that was started at the same moment.
    const [org] = await withOrg(db, orgId, (tx) => tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, orgId)));

    let outcome: Partial<typeof taskRuns.$inferInsert>;
    let cost = 0;
    let proposals: { tool: AgentTool; value: unknown; settings: Settings }[] = [];
    let retryIn: number | undefined;
    try {
      if (org?.status !== "active") throw new Error("The organization is suspended");
      // Reached only if earlier attempts never reported back, for example because the server stopped each time.
      if (attempts > MAX_ATTEMPTS) throw new Error("The run was interrupted too many times");
      if (!run.input) throw new Error("The run has no saved input");
      const { githubRepo, tools: saved, ...input } = run.input;
      // Runs queued before the registry saved only the repository.
      const offered: Record<string, Settings> = saved ?? { propose_subtasks: {}, ...(githubRepo ? { propose_github_issue: { repo: githubRepo } } : {}) };
      // A tool that was not offered is never read.
      const tools = registry.all.filter((tool) => offered[tool.definition.name]);
      const context: string[] = [];
      for (const tool of tools) {
        const found = await tool.context?.(offered[tool.definition.name], { orgId, employeeId: run.employeeId });
        if (found) context.push(found);
      }
      const callable = tools.filter((tool) => tool.callable?.(offered[tool.definition.name]) ?? true);
      const { text, toolCalls = [], inputTokens, outputTokens } = await model.generate({
        ...input,
        prompt: [input.prompt, ...context].join("\n\n"),
        tools: callable.map((tool) => tool.definition),
      });
      cost = runCost(run.model, inputTokens, outputTokens);
      proposals = callable.flatMap((tool) => {
        const value = tool.read(toolCalls);
        return value === undefined ? [] : [{ tool, value, settings: offered[tool.definition.name] }];
      });
      if (!text && !proposals.length) throw new Error("The model returned nothing usable");
      outcome = { status: "succeeded", resultMd: text || "I made a request for you to approve.", error: null, inputTokens, outputTokens };
    } catch (error) {
      const message = (error as Error).message.slice(0, 500);
      if (error instanceof LlmError && error.retryable && attempts < MAX_ATTEMPTS) {
        retryIn = retryDelaysMs[Math.min(attempts, retryDelaysMs.length) - 1] ?? 0;
        outcome = { error: message };
      } else {
        outcome = { status: "failed", error: message };
      }
    }

    await withOrg(db, orgId, async (tx) => {
      // Recorded even if the run was cancelled meanwhile: the model was still used.
      if (cost) await tx.update(usageRecords).set({ costMicroUsd: cost }).where(eq(usageRecords.runId, runId));
      const finished = retryIn === undefined;
      const [updated] = await tx.update(taskRuns).set({ ...outcome, ...(finished ? { finishedAt: new Date() } : {}) })
        .where(and(eq(taskRuns.id, runId), eq(taskRuns.status, "running"))).returning({ taskId: taskRuns.taskId, employeeId: taskRuns.employeeId });
      if (!finished && updated) {
        await tx.update(runJobs).set({ lockedUntil: null, availableAt: new Date(Date.now() + retryIn!) }).where(eq(runJobs.runId, runId));
        return;
      }
      await tx.delete(runJobs).where(eq(runJobs.runId, runId));
      // If a person moved the card in the meantime, their choice stays.
      if (!updated) return;
      const own = and(eq(tasks.id, updated.taskId), eq(tasks.organizationId, orgId));
      const requests = outcome.status !== "succeeded" ? [] : proposals.flatMap(({ tool, value, settings }) => {
        const request = tool.request(value, settings);
        return request ? [{ action: tool.definition.name, ...request }] : [];
      });
      const asks = requests.length > 0;
      if (asks) {
        const [task] = await tx.select({ projectId: tasks.projectId }).from(tasks).where(own);
        await tx.insert(approvals).values(requests.map((request) => ({
          organizationId: orgId, projectId: task.projectId, taskId: updated.taskId, runId, employeeId: updated.employeeId, ...request,
        })));
      }
      await tx.update(tasks).set({ status: asks ? "waiting_approval" : outcome.status === "succeeded" ? "needs_review" : "failed" })
        .where(and(own, eq(tasks.status, "in_progress")));
    });
    if (retryIn !== undefined) setTimeout(wake, retryIn).unref();
  }

  async function fill() {
    while (!stopped && active < PARALLEL) {
      active++;
      let job: Awaited<ReturnType<typeof claim>>;
      try {
        job = await claim();
      } catch (error) {
        active--;
        throw error;
      }
      if (!job) {
        active--;
        return;
      }
      // A job whose result cannot be saved is tried again when its lease ends.
      void process(llm, job)
        .catch((error) => console.error("Run could not be processed", job.runId, error))
        .finally(() => {
          active--;
          wake();
        });
    }
  }

  function wake() {
    if (!stopped) fill().catch((error) => console.error("Run queue could not be read", error));
  }

  return {
    wake,
    start() {
      stopped = false;
      interval ??= setInterval(wake, pollMs);
      wake();
    },
    stop() {
      stopped = true;
      clearInterval(interval);
      interval = undefined;
    },
  };
}
