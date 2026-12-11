// Evals from /admin: any platform admin reads the results; only a super admin starts a run, because it
// uses the server's model quota. The cases use made-up data on their own in-memory database.
import { schema, withPlatformAdmin } from "@uswah/db";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { cases } from "./evals/cases.js";
import type { EvalRunner, Result } from "./evals/harness.js";
import { sendError } from "./utils/http.js";
import type { Llm } from "./config/llm.js";
import { parse } from "./utils/validate.js";
import { type Db } from "./utils/db.js";
import { record, type Platform, type PlatformRole } from "./services/platform.service.js";

const { evalRuns } = schema;

const names = cases.map((c) => c.name);
const start = z.strictObject({ cases: z.array(z.enum(names as [string, ...string[]])).min(1).max(names.length) });

export function evalRoutes(db: Db, platform: Platform, llm: Llm | undefined, runner: EvalRunner | undefined) {
  const router = Router();
  /** The run this server is working on. One at a time, since they share the quota. */
  let active: string | undefined;
  let starting = false;

  const only = (needed: PlatformRole): RequestHandler => async (_req, res, next) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    if (needed === "super_admin" && role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    next();
  };

  const save = (id: string, values: Partial<typeof evalRuns.$inferInsert>) =>
    withPlatformAdmin(db, (tx) => tx.update(evalRuns).set(values).where(eq(evalRuns.id, id)));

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

  router.get("/admin/evals", only("admin"), async (_req, res) => {
    const runs = await withPlatformAdmin(db, async (tx) => {
      // A run this server is not working on was cut off by a restart.
      await tx.update(evalRuns).set({ status: "failed", error: "The server stopped before the run ended", finishedAt: new Date() })
        .where(and(eq(evalRuns.status, "running"), active ? notInArray(evalRuns.id, [active]) : undefined));
      return tx.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(20);
    });
    res.json({ available: !!(llm && runner), model: llm?.model ?? null, cases: cases.map(({ name, expects }) => ({ name, expects })), runs });
  });

  router.post("/admin/evals", only("super_admin"), async (req, res) => {
    const input = parse(res, start, req.body);
    if (!input) return;
    if (!llm || !runner) return sendError(res, 503, "llm_not_configured", "No AI model is configured. Set GEMINI_API_KEY for the API.");
    if (active || starting) return sendError(res, 409, "conflict", "Evals are already running");
    starting = true;
    try {
      const chosen = cases.filter((c) => input.cases.includes(c.name));
      const run = await withPlatformAdmin(db, async (tx) => {
        const [row] = await tx.insert(evalRuns).values({ startedBy: res.locals.user.id, model: llm.model, cases: chosen.map((c) => c.name) }).returning();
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
  });

  return router;
}
