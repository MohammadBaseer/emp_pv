// Runs eval cases through the real API and worker, on a throwaway in-memory database. Only the model
// is chosen by the caller, so the prompt, tools and storage are the ones the app uses.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../app.js";
import { createAuth } from "../config/auth.js";
import type { Llm } from "../config/llm.js";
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
const path = (relative: string) => fileURLToPath(new URL(`../../../../packages/db/${relative}`, import.meta.url));

export interface EvalOptions {
  onResult?: (result: Result) => void;
  pollMs?: number;
}
export type EvalRunner = (llm: Llm, cases: EvalCase[], options?: EvalOptions) => Promise<Result[]>;

export const runEvals: EvalRunner = async (llm, cases, { onResult, pollMs = 500 } = {}) => {
  const client = new PGlite({ extensions: { citext } });
  const db = drizzle(client);
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: ORIGIN });
  const app = createApp({ auth, db, llm, allowedOrigins: [ORIGIN], signupMode: "open", dailyRunLimit: cases.length });
  // Listens on this machine only, on a free port, for as long as the evals run.
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = "";

  async function call(method: "GET" | "POST", url: string, body?: object) {
    const res = await fetch(base + url, {
      method,
      headers: { origin: ORIGIN, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
    return { status: res.status, body: JSON.parse((await res.text()) || "null") };
  }

  /** Setup must work; anything else would be reported as the model's fault. */
  async function post(url: string, body: object = {}) {
    const res = await call("POST", url, body);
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
        run = (await call("GET", `${org}/tasks/${task}/runs`)).body.data[0];
        if (run.status !== "running") break;
        if (Date.now() - started > RUN_TIMEOUT_MS) break;
        await sleep(pollMs);
      }
      const requests = (await call("GET", `${org}/projects/${project}/approvals`)).body.data;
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
    server.close();
    server.closeAllConnections();
    await client.close();
  }
};
