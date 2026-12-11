// The activity feed, as a non-superuser so row-level security applies.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done", toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Draft" }] } }], inputTokens: 1, outputTokens: 1 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate } });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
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

interface Entry { id: string; type: string; actor: string | null; taskTitle: string | null; text: string | null; employeeId: string | null }

describe("activity", () => {
  it("lists what happened in one project, newest first and in pages", async () => {
    const alice = await signedIn("alice");
    const eve = await signedIn("eve");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const second = (await alice.post(`${org}/projects`).send({ name: "Q", key: "QQ" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id, autonomy: "suggest" })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    const task = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Announce", assigneeEmployeeId: employee.id })).body;
    await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Unassigned" }).expect(201);
    await alice.post(`${org}/tasks/${task.id}/runs`).expect(202);
    const feed = `${org}/projects/${project}/activity`;
    const pending = async () => (await alice.get(`${org}/projects/${project}/approvals?status=pending`)).body.data;
    await vi.waitFor(async () => expect(await pending()).toHaveLength(1));
    await alice.post(`${org}/approvals/${(await pending())[0].id}/decide`).send({ decision: "reject", note: "Not now" }).expect(200);

    const { data, next } = (await alice.get(feed).expect(200)).body as { data: Entry[]; next: string | null };
    expect(next).toBeNull();
    const types = data.map((e) => e.type);
    for (const type of ["employee_hired", "task_created", "run_started", "run_succeeded", "approval_requested", "approval_rejected", "comment"]) expect(types).toContain(type);
    expect(types.at(-1)).toBe("employee_hired");
    expect(data.find((e) => e.type === "approval_rejected")).toMatchObject({ actor: "alice", taskTitle: "Announce", employeeId: employee.id });
    expect(data.find((e) => e.type === "comment")).toMatchObject({ actor: "alice", text: "Not now" });

    // Pages join up without gaps or repeats, also where entries share a time.
    const paged: string[] = [];
    for (let before = ""; ; ) {
      const body = (await alice.get(`${feed}?limit=1${before}`).expect(200)).body;
      paged.push(...body.data.map((e: Entry) => e.id));
      if (!body.next) break;
      before = `&before=${encodeURIComponent(body.next)}`;
      expect(paged.length).toBeLessThan(50);
    }
    expect(paged).toEqual(data.map((e) => e.id));

    const mine = (await alice.get(`${feed}?employeeId=${employee.id}`).expect(200)).body.data as Entry[];
    expect(mine.map((e) => e.taskTitle)).not.toContain("Unassigned");
    expect(mine).toHaveLength(data.length - 1);
    expect((await alice.get(`${org}/projects/${second}/activity`).expect(200)).body.data).toEqual([]);

    await alice.get(`${feed}?before=yesterday`).expect(400);
    await alice.get(`${feed}?limit=500`).expect(400);
    await request(app).get(feed).expect(401);
    await eve.get(feed).expect(404);
    await eve.get(`${other}/projects/${project}/activity`).expect(404);
  });
});
