// Runs eval cases through the real API and worker, on a throwaway in-memory database. Only the model
// is chosen by the caller, so the prompt, tools and storage are the ones the app uses.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import type { Llm } from "../src/llm.js";
import type { EvalCase, Outcome } from "./cases.js";

export interface Result {
  name: string;
  expects: string;
  /** Why it failed; undefined when it passed. */
  problem?: string;
  answer: string;
  seconds: number;
  tokens: number;
}

const ORIGIN = "http://localhost:4000";
/** Longer than three model attempts with their waits. */
const RUN_TIMEOUT_MS = 7 * 60_000;
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

export async function runEvals(llm: Llm, cases: EvalCase[], { onResult, pollMs = 500 }: { onResult?: (result: Result) => void; pollMs?: number } = {}): Promise<Result[]> {
  const client = new PGlite({ extensions: { citext } });
  const db = drizzle(client);
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE crew_app");
  const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: ORIGIN });
  const app = createApp({ auth, db, llm, allowedOrigins: [ORIGIN], signupMode: "open", dailyRunLimit: cases.length });
  const agent = request.agent(app);

  /** Setup must work; anything else would be reported as the model's fault. */
  async function post(url: string, body: object = {}) {
    const res = await agent.post(url).set("origin", ORIGIN).send(body);
    if (res.status >= 300) throw new Error(`Eval setup failed: POST ${url} returned ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  try {
    await post("/api/auth/sign-up/email", { name: "Evals", email: "evals@example.test", password: randomBytes(12).toString("hex") });
    const results: Result[] = [];
    for (const [i, test] of cases.entries()) {
      // A new organization each time, so that no case sees another's data.
      const org = `/api/v1/orgs/${(await post("/api/v1/orgs", { name: test.name, slug: `eval-${i}` })).id}`;
      const project = (await post(`${org}/projects`, { name: "Eval", key: "EV" })).id;
      const jd = await post(`${org}/projects/${project}/job-descriptions`, { title: "Assistant", contentMd: test.job ?? "# Assistant\nHelp your team. Be brief." });
      await post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
      await post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
      const employee = (await post(`${org}/projects/${project}/employees`, { name: "Sam", title: "Assistant", jobDescriptionId: jd.id })).id;
      await post(`${org}/employees/${employee}/submit-for-approval`);
      await post(`${org}/employees/${employee}/hire`);
      for (const content of test.memories ?? []) await post(`${org}/employees/${employee}/memories`, { content });
      for (const document of test.documents ?? []) await post(`${org}/projects/${project}/documents`, document);
      const task = (await post(`${org}/projects/${project}/tasks`, { title: test.task.title, descriptionMd: test.task.description, assigneeEmployeeId: employee })).id;

      const started = Date.now();
      await post(`${org}/tasks/${task}/runs`);
      let run: { status: Outcome["status"]; resultMd: string | null; error: string | null; inputTokens: number | null; outputTokens: number | null };
      for (;;) {
        run = (await agent.get(`${org}/tasks/${task}/runs`)).body.data[0];
        if (run.status !== "running") break;
        if (Date.now() - started > RUN_TIMEOUT_MS) break;
        await sleep(pollMs);
      }
      const requests = (await agent.get(`${org}/projects/${project}/approvals`)).body.data;
      const outcome: Outcome = { status: run.status, answer: run.resultMd ?? "", requests };
      const result: Result = {
        name: test.name,
        expects: test.expects,
        problem: run.status === "succeeded" ? test.check(outcome) : `the run did not succeed (${run.status}): ${run.error ?? "no details"}`,
        answer: outcome.answer,
        seconds: Math.round((Date.now() - started) / 1000),
        tokens: (run.inputTokens ?? 0) + (run.outputTokens ?? 0),
      };
      results.push(result);
      onResult?.(result);
    }
    return results;
  } finally {
    app.locals.worker?.stop();
    await client.close();
  }
}
