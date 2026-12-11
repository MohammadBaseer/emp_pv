// Evals from /admin: any platform admin reads the results; only a super admin starts a run, because it
// uses the server's model quota. The cases use made-up data on their own in-memory database.
import { schema, withPlatformAdmin } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { cases } from "../evals/cases.js";
import { type EvalRunner, type Result } from "../evals/harness.js";
import { sendError } from "../utils/http.js";
import { type Llm } from "../config/llm.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { record } from "../services/platform.service.js";
import { updateEvalRun, failInterruptedRuns, selectRecentRuns, insertEvalRun } from "../models/evals.model.js";

const names = cases.map((c) => c.name);

const start = z.strictObject({ cases: z.array(z.enum(names as [string, ...string[]])).min(1).max(names.length) });

export function evalController(db: Db, llm: Llm | undefined, runner: EvalRunner | undefined) {
  /** The run this server is working on. One at a time, since they share the quota. */
  let active: string | undefined;

  let starting = false;

  const save = (id: string, values: Partial<typeof schema.evalRuns.$inferInsert>) =>
    withPlatformAdmin(db, (tx) => updateEvalRun(tx, id, values));

  async function work(id: string, model: Llm, run: EvalRunner, chosen: typeof cases) {
    const results: Result[] = [];
    // Saved one after another, so that the page can show progress.
    let saved: Promise<unknown> = Promise.resolve();
    try {
      const all = await run(model, chosen, {
        onResult: (result) => {
          results.push(result);
          const soFar = [...results];
          saved = saved.then(() => save(id, { results: soFar }));
        },
      });
      await saved;
      await save(id, { status: "finished", results: all, finishedAt: new Date() });
    } catch (error) {
      await saved.catch(() => {});
      await save(id, { status: "failed", error: (error as Error).message.slice(0, 500), finishedAt: new Date() });
    }
  }

  const listEvalRuns = async (_req: Request, res: Response) => {
    const runs = await withPlatformAdmin(db, async (tx) => {
      // A run this server is not working on was cut off by a restart.
      await failInterruptedRuns(tx, active);
      return selectRecentRuns(tx);
    });
    res.json({ available: !!(llm && runner), model: llm?.model ?? null, cases: cases.map(({ name, expects }) => ({ name, expects })), runs });
  };

  const startEvalRun = async (req: Request, res: Response) => {
    const input = parse(res, start, req.body);
    if (!input) return;
    if (!llm || !runner) return sendError(res, 503, "llm_not_configured", "No AI model is configured. Set GEMINI_API_KEY for the API.");
    if (active || starting) return sendError(res, 409, "conflict", "Evals are already running");
    starting = true;
    try {
      const chosen = cases.filter((c) => input.cases.includes(c.name));
      const run = await withPlatformAdmin(db, async (tx) => {
        const [row] = await insertEvalRun(tx, res.locals.user.id, llm.model, chosen.map((c) => c.name));
        await record(tx, res.locals.user, { action: "evals.started", targetType: "eval_run", targetId: row!.id, details: { model: llm.model, cases: String(chosen.length) } });
        return row!;
      });
      active = run.id;
      void work(run.id, llm, runner, chosen)
        .catch((error) => console.error("Eval results could not be saved", run.id, error))
        .finally(() => { active = undefined; });
      res.status(202).json(run);
    } finally {
      starting = false;
    }
  };

  return { listEvalRuns, startEvalRun };
}
