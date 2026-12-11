// Evals started from /admin, as the restricted database account.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import type { EvalRunner, Result } from "../src/evals/harness.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });

let finish!: (error?: Error) => void;
const passed = (name: string): Result => ({ name, expects: "x", answer: "ok", seconds: 1, tokens: 2 });
// Reports the first case, then waits for the test to end the run.
const runner = vi.fn<EvalRunner>((_llm, chosen, options) => new Promise((resolve, reject) => {
  options?.onResult?.(passed(chosen[0]!.name));
  finish = (error) => (error ? reject(error) : resolve(chosen.map((c) => passed(c.name))));
}));
const llm = { model: "fake", generate: async () => ({ text: "ok", inputTokens: 1, outputTokens: 1 }) };
const app = createApp({ auth, db, allowedOrigins: [origin], platformAdminEmails: ["root@platform.test"], llm, evalRunner: runner });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

async function account(email: string) {
  const password = randomBytes(12).toString("hex");
  await auth.api.signUpEmail({ body: { name: email, email, password } });
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-in/email").set("origin", origin).send({ email, password }).expect(200);
  return agent;
}

describe("evals from the admin page", () => {
  it("lets only a super admin start them, one at a time, and keeps the results", async () => {
    const root = await account("root@platform.test");
    const helper = await account("helper@platform.test");
    const customer = await account("owner@customer.test");
    await customer.post("/api/v1/orgs").send({ name: "Customer", slug: "customer" }).expect(201);
    const url = "/api/v1/admin/evals";
    const body = { cases: ["memory", "document"] };

    // Owning an organization gives no access, and the table is closed outside a platform admin request.
    await customer.get(url).expect(404);
    await customer.post(url).send(body).expect(404);
    await root.post("/api/v1/admin/platform-admins").send({ email: "helper@platform.test", role: "admin" }).expect(201);
    expect((await helper.get(url).expect(200)).body).toMatchObject({ available: true, model: "fake", runs: [] });
    await helper.post(url).send(body).expect(403);
    await root.post(url).send({ cases: [] }).expect(400);
    await root.post(url).send({ cases: ["made-up"] }).expect(400);
    expect(runner).not.toHaveBeenCalled();

    const started = (await root.post(url).send(body).expect(202)).body;
    await root.post(url).send(body).expect(409);
    const latest = async () => (await helper.get(url)).body.runs[0];
    await vi.waitFor(async () => expect(await latest()).toMatchObject({ id: started.id, status: "running", cases: body.cases, results: [{ name: "memory" }] }));
    expect((await client.query("select * from eval_runs")).rows).toEqual([]);
    finish();
    await vi.waitFor(async () => expect(await latest()).toMatchObject({ status: "finished", results: [{ name: "memory" }, { name: "document" }] }));

    await root.post(url).send({ cases: ["memory"] }).expect(202);
    finish(new Error("Eval setup failed"));
    await vi.waitFor(async () => expect(await latest()).toMatchObject({ status: "failed", error: "Eval setup failed" }));

    const log = (await root.get("/api/v1/admin/audit-log")).body.data;
    expect(log.filter((e: { action: string }) => e.action === "evals.started")).toHaveLength(2);
  });
});
