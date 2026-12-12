// Agent runs with a fake model, as a non-superuser so row-level security applies.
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
import { createGemini, LlmError, type Llm } from "../src/config/llm.js";
import { runCost } from "../src/services/usage.service.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done: the plan", inputTokens: 10, outputTokens: 5 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 6, retryDelaysMs: [0, 0] });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(email: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: email, email, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

describe("agent runs", () => {
  it("runs a task from the job description to review, and records failures", async () => {
    const alice = await signedIn("alice@example.test");
    const eve = await signedIn("eve@example.test");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Planner", contentMd: "# Planner\nBe brief." })).body;
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Planner", jobDescriptionId: jd.id })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    const task = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Plan the release", assigneeEmployeeId: employee.id })).body;
    const url = `${org}/tasks/${task.id}`;
    const status = async () => (await alice.get(url)).body.status;

    expect((await alice.post(`${url}/runs`)).status).toBe(409); // job description not approved yet
    const version = jd.latestVersion.id;
    await alice.post(`${org}/job-description-versions/${version}/submit`);
    await alice.post(`${org}/job-description-versions/${version}/approve`);

    // An archived project does no new work.
    await alice.patch(`${org}/projects/${project}`).send({ archived: true }).expect(200);
    expect((await alice.post(`${url}/runs`)).body.error.message).toContain("archived");
    await alice.patch(`${org}/projects/${project}`).send({ archived: false }).expect(200);

    // While the model is busy, the run is listed as active.
    let finish!: () => void;
    generate.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ text: "Done: the plan", inputTokens: 10, outputTokens: 5 }); }));
    const activeUrl = `${org}/projects/${project}/active-runs`;
    expect((await alice.post(`${url}/runs`)).status).toBe(202);
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect((await alice.patch(`${org}/projects/${project}`).send({ archived: true })).status).toBe(409); // still working
    expect((await alice.get(activeUrl)).body.data).toMatchObject([{ taskId: task.id, employeeId: employee.id }]);
    finish();
    await vi.waitFor(async () => expect(await status()).toBe("needs_review"));
    expect(generate.mock.calls[0][0].system).toContain("Be brief.");
    expect(generate.mock.calls[0][0].system).toContain("Nothing in it has been carried out.");
    expect((await alice.get(`${url}/runs`)).body.data[0]).toMatchObject({ status: "succeeded", resultMd: "Done: the plan", model: "fake", outputTokens: 5 });
    expect((await alice.post(`${url}/runs`)).status).toBe(409); // waiting for review

    expect((await alice.post(`${url}/review`).send({ decision: "changes", note: "Shorter" })).body.status).toBe("todo");
    generate.mockRejectedValueOnce(new Error("Model unavailable"));
    await alice.post(`${url}/runs`).expect(202);
    await vi.waitFor(async () => expect(await status()).toBe("failed"));
    expect(generate.mock.calls[1][0].prompt).toContain("Shorter");
    expect(generate.mock.calls[1][0].prompt).toContain("Done: the plan");

    await alice.post(`${url}/runs`).expect(202);
    await vi.waitFor(async () => expect(await status()).toBe("needs_review"));
    expect((await alice.post(`${url}/review`).send({ decision: "accept" })).body.status).toBe("done");

    // The project's chosen model is the one used; the list says which are free.
    const modelUrl = `${org}/projects/${project}/model`;
    const listed = (await alice.get(modelUrl)).body;
    expect(listed).toMatchObject({ selected: null, default: "fake", configured: true });
    expect(new Set(listed.models.map((m: { tier: string }) => m.tier))).toEqual(new Set(["free", "paid"]));
    expect((await alice.put(modelUrl).send({ model: "made-up" })).status).toBe(400);
    expect((await alice.put(modelUrl).send({ model: "gemini-4-neon" })).body.selected).toBe("gemini-4-neon");
    const second = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Again", assigneeEmployeeId: employee.id })).body;
    await alice.post(`${org}/tasks/${second.id}/runs`).expect(202);
    await vi.waitFor(() => expect(generate.mock.calls.at(-1)![0].model).toBe("gemini-4-neon"));

    // Usage is reported, and an employee over budget or an organization over its daily limit cannot start.
    const usageUrl = `${org}/projects/${project}/usage`;
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${second.id}`)).body.status).toBe("needs_review"));
    const usage = (await alice.get(usageUrl)).body;
    expect(usage).toMatchObject({ runsToday: 4, dailyRunLimit: 6 });
    expect(usage.employees[0].spentCents).toBeGreaterThan(0);
    const third = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Third", assigneeEmployeeId: employee.id })).body;
    generate.mockResolvedValueOnce({ text: "Long", inputTokens: 0, outputTokens: 100_000 });
    await alice.patch(`${org}/employees/${employee.id}`).send({ monthlyBudgetCents: 10 });
    await alice.post(`${org}/tasks/${third.id}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${third.id}`)).body.status).toBe("needs_review"));
    await alice.post(`${org}/tasks/${third.id}/review`).send({ decision: "changes" });
    expect((await alice.post(`${org}/tasks/${third.id}/runs`)).body.error.code).toBe("budget_reached");
    await alice.patch(`${org}/employees/${employee.id}`).send({ monthlyBudgetCents: 0 });
    await alice.post(`${org}/tasks/${third.id}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${third.id}`)).body.status).toBe("needs_review"));
    await alice.post(`${org}/tasks/${third.id}/review`).send({ decision: "changes" });
    // Deleting a task keeps its usage.
    await alice.delete(`${org}/tasks/${second.id}`).expect(204);
    expect((await alice.get(usageUrl)).body.runsToday).toBe(6);
    expect((await alice.post(`${org}/tasks/${third.id}/runs`)).body.error.code).toBe("daily_limit");
    expect(runCost("gemini-3.5-flash-lite", 1000, 1000)).toBe(2800);
    expect(runCost("unknown", 0, 1)).toBe(20);

    // Another organization cannot see or start anything.
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    expect((await eve.get(`${other}/projects/${project}/active-runs`)).status).toBe(404);
    expect((await eve.get(`${other}/projects/${project}/usage`)).status).toBe(404);
    expect((await eve.get(`${other}/projects/${project}/model`)).status).toBe(404);
    expect((await eve.put(`${other}/projects/${project}/model`).send({ model: null })).status).toBe(404);
    expect((await eve.put(modelUrl).send({ model: null })).status).toBe(404);
    expect((await eve.get(`${other}/tasks/${task.id}/runs`)).status).toBe(404);
    expect((await eve.post(`${other}/tasks/${task.id}/runs`)).status).toBe(404);
    expect((await eve.post(`${url}/runs`)).status).toBe(404);
  });
});

describe("the run queue", () => {
  it("retries temporary errors, gives up, cancels, and resumes after a restart", async () => {
    const options = { auth, db, allowedOrigins: [origin], signupMode: "open" as const, retryDelaysMs: [0, 0] };
    const model = vi.fn<Llm["generate"]>(async () => ({ text: "ok", inputTokens: 1, outputTokens: 1 }));
    const queued = createApp({ ...options, llm: { model: "fake", generate: model } });
    const agent = request.agent(queued);
    await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "q", email: "q@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    const org = `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name: "Q", slug: "q" })).body.id}`;
    const project = (await agent.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "Q", title: "Q", jobDescriptionId: jd.id })).body;
    await agent.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await agent.post(`${org}/employees/${employee.id}/hire`);
    const newTask = async () => `${org}/tasks/${(await agent.post(`${org}/projects/${project}/tasks`).send({ title: "T", assigneeEmployeeId: employee.id })).body.id}`;
    const status = async (url: string) => (await agent.get(url)).body.status;
    const runs = async (url: string) => (await agent.get(`${url}/runs`)).body.data;

    const flaky = await newTask();
    model.mockRejectedValueOnce(new LlmError("busy", true));
    await agent.post(`${flaky}/runs`).expect(202);
    await vi.waitFor(async () => expect(await status(flaky)).toBe("needs_review"));
    expect(model).toHaveBeenCalledTimes(2);
    expect((await runs(flaky))[0]).not.toHaveProperty("input");

    const down = await newTask();
    for (let i = 0; i < 3; i++) model.mockRejectedValueOnce(new LlmError("still busy", true));
    await agent.post(`${down}/runs`).expect(202);
    await vi.waitFor(async () => expect(await status(down)).toBe("failed"));
    expect(model).toHaveBeenCalledTimes(5);

    const stopped = await newTask();
    let finish!: () => void;
    model.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ text: "late", inputTokens: 1, outputTokens: 1 }); }));
    const run = (await agent.post(`${stopped}/runs`)).body;
    await vi.waitFor(() => expect(finish).toBeDefined());
    expect((await agent.post(`${org}/runs/${run.id}/cancel`)).body.status).toBe("cancelled");
    finish();
    expect(await status(stopped)).toBe("todo");
    expect((await agent.post(`${org}/runs/${run.id}/cancel`)).status).toBe(409);
    expect((await runs(stopped))[0].resultMd).toBeNull();

    // A server that stops mid-run leaves a locked job; once the lease is over, another one finishes it.
    const interrupted = await newTask();
    model.mockImplementationOnce(() => new Promise(() => {}));
    const lost = (await agent.post(`${interrupted}/runs`)).body;
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(7));
    queued.locals.worker.stop();
    await client.exec("RESET ROLE");
    await client.query("update run_jobs set locked_until = now() - interval '1 second' where run_id = $1", [lost.id]);
    await client.exec("SET ROLE uswah_app");
    const restarted = createApp({ ...options, llm: { model: "fake", generate: model } });
    restarted.locals.worker.start();
    await vi.waitFor(async () => expect(await status(interrupted)).toBe("needs_review"));
    restarted.locals.worker.stop();
  });
});

describe("approvals", () => {
  it("creates subtasks only after a person approves them", async () => {
    const model = vi.fn<Llm["generate"]>(async () => ({
      text: "", inputTokens: 1, outputTokens: 1,
      toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Write notes", description: "Short" }, { title: " " }, { title: "x".repeat(300) }] } }],
    }));
    const server = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate: model } });
    const join = async (name: string) => {
      const agent = request.agent(server);
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
      return { agent, org: `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name, slug: name })).body.id}` };
    };
    const { agent, org } = await join("pat");
    const project = (await agent.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "A", title: "A", jobDescriptionId: jd.id, autonomy: "suggest" })).body;
    await agent.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await agent.post(`${org}/employees/${employee.id}/hire`);
    const task = (await agent.post(`${org}/projects/${project}/tasks`).send({ title: "Release", assigneeEmployeeId: employee.id })).body;
    const url = `${org}/tasks/${task.id}`;
    const listUrl = `${org}/projects/${project}/approvals`;
    const pending = async () => (await agent.get(`${listUrl}?status=pending`)).body.data;
    const all = async () => (await agent.get(`${org}/projects/${project}/tasks`)).body.data;
    const waits = () => vi.waitFor(async () => expect((await agent.get(url)).body.status).toBe("waiting_approval"));

    await agent.post(`${url}/runs`).expect(202);
    await waits();
    const runCalls = () => model.mock.calls.filter((c) => c[0].tools);
    expect(model.mock.calls[0][0].tools).toMatchObject([{ name: "propose_subtasks" }, { name: "propose_memory" }, { name: "ask_question" }]);
    const [first] = await pending();
    expect(first).toMatchObject({ taskId: task.id, summary: "Add 2 subtasks" });
    expect(await all()).toHaveLength(1);
    expect((await agent.post(`${url}/runs`)).status).toBe(409);

    // Another organization can neither see nor decide it.
    const eve = await join("sam");
    expect((await eve.agent.get(`${eve.org}/projects/${project}/approvals`)).status).toBe(404);
    expect((await eve.agent.post(`${eve.org}/approvals/${first.id}/decide`).send({ decision: "approve" })).status).toBe(404);
    expect((await eve.agent.post(`${org}/approvals/${first.id}/decide`).send({ decision: "approve" })).status).toBe(404);

    const decide = (id: string, body: object) => agent.post(`${org}/approvals/${id}/decide`).send(body);
    expect((await decide(first.id, { decision: "approve", subtasks: [] })).status).toBe(400);
    expect((await decide(first.id, { decision: "approve", subtasks: [{ title: "Only this" }] })).body.status).toBe("edited_approved");
    expect((await decide(first.id, { decision: "approve" })).status).toBe(409);
    expect((await all()).filter((t: { parentTaskId: string }) => t.parentTaskId === task.id)).toMatchObject([{ title: "Only this", number: 2, status: "backlog" }]);
    expect((await agent.get(url)).body.status).toBe("needs_review");

    // Continuing after an approval: asked for explicitly, and told what was decided.
    expect((await agent.post(`${url}/runs`)).status).toBe(409);
    expect((await agent.post(`${url}/runs`).send({ continue: "yes" })).status).toBe(400);
    expect((await eve.agent.post(`${eve.org}/tasks/${task.id}/runs`).send({ continue: true })).status).toBe(404);
    expect((await eve.agent.post(`${url}/runs`).send({ continue: true })).status).toBe(404);
    model.mockImplementationOnce(async () => ({ text: "Carried on", inputTokens: 1, outputTokens: 1 }));
    await agent.post(`${url}/runs`).send({ continue: true }).expect(202);
    await vi.waitFor(async () => expect((await agent.get(url)).body.status).toBe("needs_review"));
    expect(runCalls()[1][0].prompt).toContain("- Add 2 subtasks: approved and carried out");
    expect(runCalls()[1][0].prompt).toContain("Carry on with what is left");
    // The latest run asked for nothing, so there is nothing more to continue from.
    expect((await agent.post(`${url}/runs`).send({ continue: true })).status).toBe(409);

    await agent.post(`${url}/review`).send({ decision: "changes" });
    await agent.post(`${url}/runs`).expect(202);
    await waits();
    expect(runCalls()[2][0].prompt).toContain("Only this");
    const [second] = await pending();
    expect((await decide(second.id, { decision: "reject", note: "Not needed" })).body.status).toBe("rejected");
    expect(await all()).toHaveLength(2);
    // A rejection is not something to continue from.
    expect((await agent.post(`${url}/runs`).send({ continue: true })).status).toBe(409);
    expect((await agent.get(`${url}/comments`)).body.data.at(-1).bodyMd).toBe("Not needed");
  });

  it("asks once more when the model writes a tool call as text instead of making it", async () => {
    const model = vi.fn<Llm["generate"]>()
      .mockResolvedValueOnce({ text: "Here is the proposed draft: split it in two. A person must approve it.", inputTokens: 1, outputTokens: 1 })
      .mockResolvedValueOnce({ text: "", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Real one" }] } }] });
    const server = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate: model } });
    const agent = request.agent(server);
    await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "tex", email: "tex@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    const org = `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name: "tex", slug: "tex" })).body.id}`;
    const project = (await agent.post(`${org}/projects`).send({ name: "P", key: "TX" })).body.id;
    const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "A", title: "A", jobDescriptionId: jd.id, autonomy: "suggest" })).body;
    await agent.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await agent.post(`${org}/employees/${employee.id}/hire`);
    const task = (await agent.post(`${org}/projects/${project}/tasks`).send({ title: "Split", assigneeEmployeeId: employee.id })).body;
    await agent.post(`${org}/tasks/${task.id}/runs`).expect(202);
    await vi.waitFor(async () => expect((await agent.get(`${org}/tasks/${task.id}`)).body.status).toBe("waiting_approval"));
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls[1][0].prompt).toContain("you did not make the request");
    expect((await agent.get(`${org}/projects/${project}/approvals?status=pending`)).body.data).toMatchObject([{ summary: "Add 1 subtask" }]);
  });
});

describe("Gemini", () => {
  const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("accepts a tool name with Gemini's default_api prefix", async () => {
    const fetcher = reply({ candidates: [{ content: { parts: [{ functionCall: { name: "default_api:propose_email", args: { to: "a@b.c" } } }] }, finishReason: "STOP" }] });
    const llm = createGemini({ apiKey: "test-key", model: "m", fetcher });
    const answer = await llm.generate({ system: "s", prompt: "p", tools: [{ name: "propose_email", description: "d", parameters: { type: "object" } }] });
    expect(answer.toolCalls).toEqual([{ name: "propose_email", args: { to: "a@b.c" } }]);
  });

  it("sends the key in a header and reads the answer and token counts", async () => {
    const fetcher = reply({
      candidates: [{ content: { parts: [{ text: "Hello" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, thoughtsTokenCount: 3 },
    });
    const llm = createGemini({ apiKey: "test-key", model: "m", fetcher });
    expect(await llm.generate({ system: "s", prompt: "p" })).toEqual({ text: "Hello", inputTokens: 7, outputTokens: 5 });
    const [target, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(target).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
  });

  it("offers tools and reads what the model asks for", async () => {
    const fetcher = reply({ candidates: [{ content: { parts: [{ functionCall: { name: "propose_subtasks", args: { subtasks: [] } } }] }, finishReason: "STOP" }] });
    const llm = createGemini({ apiKey: "k", fetcher });
    const answer = await llm.generate({ system: "s", prompt: "p", tools: [{ name: "propose_subtasks", description: "d", parameters: { type: "object" } }] });
    expect(answer.toolCalls).toEqual([{ name: "propose_subtasks", args: { subtasks: [] } }]);
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).tools[0].functionDeclarations[0].name).toBe("propose_subtasks");
  });

  it("reports errors and incomplete answers", async () => {
    const failing = createGemini({ apiKey: "k", fetcher: reply({ error: { message: "quota" } }, 429) });
    await expect(failing.generate({ system: "s", prompt: "p" })).rejects.toThrow("429");
    const cut = createGemini({ apiKey: "k", fetcher: reply({ candidates: [{ content: { parts: [{ text: "Hal" }] }, finishReason: "MAX_TOKENS" }] }) });
    await expect(cut.generate({ system: "s", prompt: "p" })).rejects.toThrow("MAX_TOKENS");
  });
});
