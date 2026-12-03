// Runs queued agent work. The queue is a PostgreSQL table, so waiting and interrupted runs survive
// restarts. (docs/08 plans Redis and BullMQ; this stands in until more than runs needs a queue.)
import { schema, withOrg, withWorker } from "@crew/db";
import { and, asc, eq, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Llm } from "./llm.js";
import { LlmError } from "./llm.js";
import type { Db } from "./organizations.js";
import { runCost } from "./usage.js";

const { runJobs, taskRuns, tasks, usageRecords } = schema;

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

export function createWorker(db: Db, llm: Llm, { retryDelaysMs = [5_000, 30_000], pollMs = 3_000 } = {}): Worker {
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

    let outcome: Partial<typeof taskRuns.$inferInsert>;
    let cost = 0;
    let retryIn: number | undefined;
    try {
      // Reached only if earlier attempts never reported back, for example because the server stopped each time.
      if (attempts > MAX_ATTEMPTS) throw new Error("The run was interrupted too many times");
      if (!run.input) throw new Error("The run has no saved input");
      const { text, inputTokens, outputTokens } = await model.generate(run.input);
      outcome = { status: "succeeded", resultMd: text, error: null, inputTokens, outputTokens };
      cost = runCost(run.model, inputTokens, outputTokens);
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
        .where(and(eq(taskRuns.id, runId), eq(taskRuns.status, "running"))).returning({ taskId: taskRuns.taskId });
      if (!finished && updated) {
        await tx.update(runJobs).set({ lockedUntil: null, availableAt: new Date(Date.now() + retryIn!) }).where(eq(runJobs.runId, runId));
        return;
      }
      await tx.delete(runJobs).where(eq(runJobs.runId, runId));
      // If a person moved the card in the meantime, their choice stays.
      if (updated) {
        await tx.update(tasks).set({ status: outcome.status === "succeeded" ? "needs_review" : "failed" })
          .where(and(eq(tasks.id, updated.taskId), eq(tasks.organizationId, orgId), eq(tasks.status, "in_progress")));
      }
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
