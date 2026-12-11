// Agent runs: an AI employee answers a task by following its approved job description. Its tools only ask a person (approvals.controller.ts).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { type Llm } from "../config/llm.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type Embedder } from "../config/embeddings.js";
import { type ToolRegistry } from "../tools/registry.js";
import { type Worker } from "../jobs/worker.js";
import { find, findProject, selectActiveRuns, selectRuns, lockRun, markRunCancelled, deleteRunJob, returnTaskToTodo, lockTask, insertComment, saveReview } from "../models/runs.model.js";
import { createRunStarter } from "../services/runs.service.js";

const { taskRuns } = schema;

const review = z.strictObject({ decision: z.enum(["accept", "changes"]), note: z.string().trim().max(10_000).optional() });

/** The saved prompt stays on the server; which files were read does not. */
const visible = (run: typeof taskRuns.$inferSelect) => ({ ...run, input: undefined, filesRead: run.input?.reads ?? [], documents: run.input?.documents ?? [], notes: run.input?.notes ?? null, meaning: run.input?.meaning ?? false });

/** `continue`: carry on with a task whose request was approved, without sending it back for changes first. */
const start = z.strictObject({ continue: z.boolean().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response) => sendError(res, 404, "not_found", "Task not found");

const conflict = (res: Response, message: string) => () => sendError(res, 409, "conflict", message);

export function runController(db: Db, registry: ToolRegistry, llm: Llm | undefined, dailyRunLimit: number, worker?: Worker, embedder?: Embedder) {
  const listActiveRuns = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await findProject(tx, orgId, projectId);
          if (!project) return null;
          return selectActiveRuns(tx, orgId, projectId);
        })
      : null;
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json({ data });
  };

  const listRuns = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const data = isId(taskId)
      ? await withOrg(db, orgId, async (tx) =>
          (await find(tx, orgId, taskId))
            ? (await selectRuns(tx, orgId, taskId)).map(visible)
            : null)
      : null;
    if (!data) return notFound(res);
    res.json({ data });
  };

  const startTaskRun = async (req: Request, res: Response) => {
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
  };

  const cancelRun = async (req: Request, res: Response) => {
    const { orgId, runId } = req.params as { orgId: string; runId: string };
    if (!isId(runId)) return sendError(res, 404, "not_found", "Run not found");
    await withOrg(db, orgId, async (tx) => {
      const own = and(eq(taskRuns.id, runId), eq(taskRuns.organizationId, orgId));
      const [run] = await lockRun(tx, own);
      if (!run) return () => sendError(res, 404, "not_found", "Run not found");
      if (run.status !== "running") return conflict(res, "The run has already ended");
      const [cancelled] = await markRunCancelled(tx, own);
      await deleteRunJob(tx, orgId, runId);
      await returnTaskToTodo(tx, orgId, run.taskId);
      return () => res.json(visible(cancelled));
    }).then((respond) => respond());
  };

  const reviewTask = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, review, req.body);
    if (!input) return;
    if (!isId(taskId)) return notFound(res);
    await withOrg(db, orgId, async (tx) => {
      const [task] = await lockTask(tx, orgId, taskId);
      if (!task) return () => notFound(res);
      if (task.status !== "needs_review") return conflict(res, "The task is not waiting for review");
      if (input.note) await insertComment(tx, orgId, taskId, res.locals.user.id, input.note);
      const accepted = input.decision === "accept";
      const [updated] = await saveReview(tx, orgId, taskId, accepted);
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  return { listActiveRuns, listRuns, startTaskRun, cancelRun, reviewTask };
}
