// What happens when a worker stops in the middle of a run, comes back late, or many runs wait at once.
// The model is fake; the queue, the database and row-level security are real.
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
import type { Llm } from "../src/config/llm.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
type Answer = Awaited<ReturnType<Llm["generate"]>>;
const done: Answer = { text: "Done", inputTokens: 1, outputTokens: 1 };
const asks: Answer = { text: "Split it", toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "First step" }] } }], inputTokens: 1, outputTokens: 1 };
const model = vi.fn<Llm["generate"]>(async () => done);
const start = () => createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", dailyRunLimit: 200, retryDelaysMs: [0, 0], llm: { model: "fake", generate: model } });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

/** Looks past row-level security, as an operator would. */
async function asOwner<T>(query: string, values: unknown[] = []): Promise<T[]> {
  await client.exec("RESET ROLE");
  const { rows } = await client.query(query, values);
  await client.exec("SET ROLE uswah_app");
  return rows as T[];
}
/** The lease of a job ends now, as it would a few minutes after its worker died. */
const expireLease = (runId: string) => asOwner("update run_jobs set locked_until = now() - interval '1 second' where run_id = $1", [runId]);

async function workspace(app: ReturnType<typeof start>, name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  const org = `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name, slug: name })).body.id}`;
  const project = (await agent.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
  const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
  await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
  await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
  const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "Q", title: "Q", jobDescriptionId: jd.id })).body;
  await agent.post(`${org}/employees/${employee.id}/submit-for-approval`);
  await agent.post(`${org}/employees/${employee.id}/hire`);
  const newTask = async () => (await agent.post(`${org}/projects/${project}/tasks`).send({ title: "T", assigneeEmployeeId: employee.id })).body.id as string;
  const status = async (id: string) => (await agent.get(`${org}/tasks/${id}`)).body.status as string;
  return { agent, org, newTask, status };
}

describe("a worker that stops mid-run", () => {
  it("is replaced, and if it answers later after all, nothing is done twice", async () => {
    const first = start();
    const { agent, org, newTask, status } = await workspace(first, "late");
    const task = await newTask();
    let answerLate!: (answer: Answer) => void;
    model.mockImplementationOnce(() => new Promise((resolve) => (answerLate = resolve)));
    const run = (await agent.post(`${org}/tasks/${task}/runs`).expect(202)).body;
    await vi.waitFor(() => expect(answerLate).toBeDefined());
    first.locals.worker.stop();
    await expireLease(run.id);

    model.mockImplementationOnce(async () => asks);
    const second = start();
    second.locals.worker.start();
    await vi.waitFor(async () => expect(await status(task)).toBe("needs_review"));
    second.locals.worker.stop();

    // The first worker was only slow. Its answer arrives now and is thrown away.
    answerLate(asks);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await asOwner("select 1 from approvals where run_id = $1", [run.id])).toHaveLength(1);
    expect(await asOwner("select 1 from tasks where parent_task_id = $1", [task])).toHaveLength(1);
    expect(await asOwner("select 1 from run_jobs where run_id = $1", [run.id])).toHaveLength(0);
  }, 60_000);

  it("gives a run up after three interrupted attempts instead of trying for ever", async () => {
    let app = start();
    const { agent, org, newTask, status } = await workspace(app, "crash");
    const task = await newTask();
    model.mockClear();
    model.mockImplementation(() => new Promise(() => {}));
    const run = (await agent.post(`${org}/tasks/${task}/runs`).expect(202)).body;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(attempt));
      app.locals.worker.stop();
      await expireLease(run.id);
      app = start();
      app.locals.worker.start();
    }
    await vi.waitFor(async () => expect(await status(task)).toBe("failed"));
    app.locals.worker.stop();
    expect(model).toHaveBeenCalledTimes(3);
    const [saved] = await asOwner<{ status: string; error: string }>("select status, error from task_runs where id = $1", [run.id]);
    expect(saved).toMatchObject({ status: "failed", error: "The run was interrupted too many times" });
    model.mockImplementation(async () => done);
  }, 60_000);
});

describe("many runs at once", () => {
  it("are each done exactly once by two workers sharing the queue", async () => {
    const one = start();
    const { agent, org, newTask, status } = await workspace(one, "busy");
    const tasks: string[] = [];
    for (let i = 0; i < 30; i++) tasks.push(await newTask());
    model.mockClear();
    model.mockImplementation(async () => done);
    const two = start();
    two.locals.worker.start();
    one.locals.worker.start();
    const started = await Promise.all(tasks.map((id) => agent.post(`${org}/tasks/${id}/runs`)));
    expect(started.map((r) => r.status)).toEqual(tasks.map(() => 202));
    await vi.waitFor(async () => expect(await Promise.all(tasks.map(status))).toEqual(tasks.map(() => "needs_review")), { timeout: 60_000, interval: 500 });
    one.locals.worker.stop();
    two.locals.worker.stop();
    expect(model).toHaveBeenCalledTimes(30);
    expect(await asOwner("select 1 from run_jobs")).toHaveLength(0);
  }, 120_000);
});
