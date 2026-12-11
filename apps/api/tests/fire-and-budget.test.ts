// Firing hands open tasks to a colleague in one step and stops running work; chat with a fired employee is closed but
// readable. A budget that is used up tells owners and admins once, and raising it lets work start again.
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
// 1,000,000 tokens each way is far more than a cent of the default model.
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done", inputTokens: 5_000_000, outputTokens: 5_000_000 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "gemini-2.5-flash", generate }, dailyRunLimit: 100 });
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

async function setup() {
  const alice = request.agent(app);
  await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: `alice${randomBytes(3).toString("hex")}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: randomBytes(4).toString("hex") })).body.id}`;
  const project = (await alice.post(`${org}/projects`).send({ name: "Launch", key: "LA" })).body.id;
  const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
  await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
  await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
  const hire = async (name: string, extra: object = {}) => {
    const id = (await alice.post(`${org}/projects/${project}/employees`).send({ name, title: "Staff", jobDescriptionId: jd.id, ...extra })).body.id as string;
    await alice.post(`${org}/employees/${id}/submit-for-approval`);
    await alice.post(`${org}/employees/${id}/hire`).expect(200);
    return id;
  };
  return { alice, org, project, hire };
}

describe("firing", () => {
  it("gives open tasks to a colleague in one step, stops running work and closes the chat", async () => {
    const { alice, org, project, hire } = await setup();
    const mira = await hire("Mira");
    const dev = await hire("Dev");
    const open = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Open one", assigneeEmployeeId: mira })).body.id as string;
    const done = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Finished", assigneeEmployeeId: mira })).body.id as string;
    await alice.post(`${org}/tasks/${done}/move`).send({ status: "done" });
    await alice.post(`${org}/employees/${mira}/chat`).send({ message: "Hello" }).expect(201);

    // A running run is cancelled; its task goes with the rest.
    let release!: () => void;
    generate.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ text: "late", inputTokens: 1, outputTokens: 1 }); }));
    await alice.post(`${org}/tasks/${open}/runs`).expect(202);
    await vi.waitFor(() => expect(generate.mock.calls.length).toBeGreaterThan(1));

    // Not a colleague who is leaving, not a stranger, not a fired one.
    expect((await alice.post(`${org}/employees/${mira}/fire`).send({ reassignTo: mira })).status).toBe(400);
    expect((await alice.post(`${org}/employees/${mira}/fire`).send({ reassignTo: crypto.randomUUID() })).status).toBe(400);
    expect((await alice.post(`${org}/employees/${mira}/fire`).send({ reassignTo: dev, extra: 1 })).status).toBe(400);

    await alice.post(`${org}/employees/${mira}/fire`).send({ reassignTo: dev }).expect(200);
    release();
    const tasks = (await alice.get(`${org}/projects/${project}/tasks`)).body.data as { id: string; assigneeEmployeeId: string | null; status: string }[];
    expect(tasks.find((t) => t.id === open)).toMatchObject({ assigneeEmployeeId: dev, status: "todo" });
    expect(tasks.find((t) => t.id === done)!.assigneeEmployeeId).toBe(mira);
    expect((await alice.get(`${org}/tasks/${open}/runs`)).body.data[0].status).toBe("cancelled");

    // Chat is closed, the history can still be read.
    expect((await alice.post(`${org}/employees/${mira}/chat`).send({ message: "Still there?" })).status).toBe(409);
    expect((await alice.get(`${org}/employees/${mira}/chat`)).body.data.length).toBeGreaterThan(0);

    // Without a colleague, open tasks become unassigned.
    const other = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Another", assigneeEmployeeId: dev })).body.id as string;
    await alice.post(`${org}/employees/${dev}/fire`).send({}).expect(200);
    expect((await alice.get(`${org}/tasks/${other}`)).body.assigneeEmployeeId).toBeNull();

    // Another organization cannot fire or reassign.
    const eve = request.agent(app);
    await eve.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "eve", email: `eve${randomBytes(3).toString("hex")}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    await eve.post("/api/v1/orgs").send({ name: "E", slug: randomBytes(4).toString("hex") });
    expect((await eve.post(`${org}/employees/${mira}/fire`).send({})).status).toBe(404);
  });
});

describe("budget", () => {
  it("tells owners and admins once, refuses new runs, and starts again when the budget is raised", async () => {
    generate.mockReset();
    generate.mockResolvedValue({ text: "Done", inputTokens: 5_000_000, outputTokens: 5_000_000 });
    const { alice, org, project, hire } = await setup();
    const mira = await hire("Mira", { monthlyBudgetCents: 1 });
    const task = async (title: string) => (await alice.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: mira })).body.id as string;
    const first = await task("First");
    await alice.post(`${org}/tasks/${first}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${first}/runs`)).body.data[0].status).toBe("succeeded"));

    const items = async () => ((await alice.get(`${org}/me/inbox`)).body.data as { kind: string; title: string }[]).filter((i) => i.kind === "budget_reached");
    await vi.waitFor(async () => expect(await items()).toHaveLength(1));
    expect((await items())[0]!.title).toBe("Mira used this month's budget");

    // Refused with the reason; the notice is not repeated.
    const second = await task("Second");
    const refused = await alice.post(`${org}/tasks/${second}/runs`);
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe("budget_reached");
    expect(await items()).toHaveLength(1);

    // Raising the budget lets work start again.
    await alice.patch(`${org}/employees/${mira}`).send({ monthlyBudgetCents: 100_000 }).expect(200);
    await alice.post(`${org}/tasks/${second}/runs`).expect(202);
  });
});
