// Requests that wait too long: one reminder, then they expire. As the restricted database account.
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
import { sweepApprovals } from "../src/jobs/approval-sweep.js";
import { DAY_MS } from "../src/config/approval-timing.js";
import { createAuth } from "../src/config/auth.js";
import type { Llm } from "../src/config/llm.js";
import type { Mailer } from "../src/config/mailer.js";
import { createToolRegistry } from "../src/tools/registry.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const generate = vi.fn<Llm["generate"]>(async () => ({
  text: "Done", inputTokens: 1, outputTokens: 1,
  toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "A part" }] } }],
}));
const send = vi.fn<Mailer>(async () => {});
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, mailer: send, webOrigin: "http://web.test" });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
const later = (days: number) => new Date(Date.now() + days * DAY_MS);
const sweep = (days: number) => app.locals.worker.sweep(later(days)) as Promise<void>;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

/** A person with an organization, a project and an employee who asks for approval on every task. */
async function team(name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  const org = `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name, slug: name })).body.id}`;
  const project = (await agent.post(`${org}/projects`).send({ name: "Launch", key: "LA" })).body.id;
  const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
  await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
  await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
  const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Planner", jobDescriptionId: jd.id, autonomy: "suggest" })).body.id;
  await agent.post(`${org}/employees/${employee}/submit-for-approval`);
  await agent.post(`${org}/employees/${employee}/hire`).expect(200);
  const waiting = async (taskId: string) => {
    await agent.post(`${org}/tasks/${taskId}/runs`).expect(202);
    await vi.waitFor(async () => expect((await agent.get(`${org}/tasks/${taskId}`)).body.status).toBe("waiting_approval"));
  };
  const create = async (title: string) => (await agent.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee })).body.id as string;
  const approvals = async () => (await agent.get(`${org}/projects/${project}/approvals`)).body.data as { id: string; status: string; taskId: string; expiresAt: string | null; remindedAt: string | null; createdAt: string; decisionNote: string | null }[];
  return { agent, org, project, waiting, create, approvals };
}

describe("approvals that wait too long", () => {
  it("get one reminder, then expire, and the employee is told", async () => {
    const mine = await team("alice");
    const other = await team("eve");
    const task = await mine.create("Release");
    await mine.waiting(task);
    const eveTask = await other.create("Other work");
    await other.waiting(eveTask);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    send.mockClear();

    const [waiting] = await mine.approvals();
    expect(waiting).toMatchObject({ status: "pending", remindedAt: null });
    // Shown while it waits: seven days after it was asked.
    expect(Date.parse(waiting.expiresAt!) - Date.parse(waiting.createdAt)).toBe(7 * DAY_MS);

    // Too early: nothing happens.
    await sweep(1);
    expect(send).not.toHaveBeenCalled();
    expect((await mine.approvals())[0].status).toBe("pending");

    // After two days: one reminder per person, in each organization, and only once.
    await sweep(3);
    expect(send.mock.calls.map(([message]) => message.to).sort()).toEqual(["alice@example.test", "eve@example.test"]);
    const [reminder] = send.mock.calls.find(([message]) => message.to === "alice@example.test")!;
    expect(reminder.subject).toBe("Uswah: reminder, Mira is waiting for your approval");
    expect(reminder.text).toContain("is still waiting");
    expect(reminder.text).toContain(`expires on ${new Date(waiting.expiresAt!).toISOString().slice(0, 10)} (UTC)`);
    expect(reminder.text).toContain("Task LA-1: Release");
    expect((await mine.approvals())[0].remindedAt).toBeTruthy();
    send.mockClear();
    await sweep(3);
    expect(send).not.toHaveBeenCalled();

    // A decision in time stands; the other request waits on.
    const second = await mine.create("Decided in time");
    await mine.waiting(second);
    const decided = (await mine.approvals()).find((a) => a.taskId === second)!;
    await mine.agent.post(`${mine.org}/approvals/${decided.id}/decide`).send({ decision: "reject" }).expect(200);

    // After a week: the request expires, the task goes to review, and nobody can decide it any more.
    send.mockClear();
    await sweep(8);
    const expired =(await mine.approvals()).find((a) => a.taskId === task)!;
    expect(expired).toMatchObject({ status: "expired", expiresAt: null, decisionNote: "Nobody decided in time" });
    expect((await mine.approvals()).find((a) => a.taskId === second)!.status).toBe("rejected");
    expect((await mine.agent.get(`${mine.org}/tasks/${task}`)).body.status).toBe("needs_review");
    expect((await mine.agent.post(`${mine.org}/approvals/${expired.id}/decide`).send({ decision: "approve" })).status).toBe(409);
    expect((await mine.agent.get(`${mine.org}/projects/${mine.project}/approvals?status=expired`)).body.data).toHaveLength(1);
    const feed = (await mine.agent.get(`${mine.org}/projects/${mine.project}/activity?limit=100`)).body.data as { type: string }[];
    expect(feed.map((entry) => entry.type)).toContain("approval_expired");

    // Everyone who may decide is told once, in their own organization; the rejected request is not part of it.
    expect(send.mock.calls.map(([message]) => message.to).sort()).toEqual(["alice@example.test", "eve@example.test"]);
    const [told] = send.mock.calls.find(([message]) => message.to === "alice@example.test")!;
    expect(told.subject).toBe("Uswah: a request from Mira expired");
    expect(told.text).toContain("Nothing was changed.");
    expect(told.text).toContain("Task LA-1: Release");
    expect(told.text).toContain("- Add 1 subtask");
    expect(told.text).toContain(`http://web.test/p/${mine.project}/kanban?task=${task}`);
    expect(told.text).not.toContain("Decided in time");
    send.mockClear();
    await sweep(9);
    expect(send).not.toHaveBeenCalled();

    // Each organization expired its own; nothing leaks across.
    expect((await other.approvals()).map((a) => a.status)).toEqual(["expired"]);
    await other.agent.post(`${mine.org}/approvals/${expired.id}/decide`).send({ decision: "approve" }).expect(404);
    await other.agent.get(`${mine.org}/projects/${mine.project}/approvals`).expect(404);

    // The employee's next run is told, so it can ask again if the work is still needed.
    generate.mockClear();
    await mine.agent.post(`${mine.org}/tasks/${task}/move`).send({ status: "todo" }).expect(200);
    await mine.agent.post(`${mine.org}/tasks/${task}/runs`).expect(202);
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    expect(generate.mock.calls[0][0].prompt).toContain("expired, nobody decided in time");
  });

  it("can be turned off", async () => {
    const mine = await team("quiet");
    await mine.waiting(await mine.create("Stays"));
    const registry = createToolRegistry([]);
    send.mockClear();
    await sweepApprovals(db, registry, { remindAfterMs: 0, expireAfterMs: 0 }, { send, webOrigin: "http://web.test" }, later(365));
    expect(send).not.toHaveBeenCalled();
    expect((await mine.approvals())[0]).toMatchObject({ status: "pending" });
    // Without email, requests still expire.
    await sweepApprovals(db, registry, { remindAfterMs: DAY_MS, expireAfterMs: 2 * DAY_MS }, undefined, later(3));
    expect((await mine.approvals())[0].status).toBe("expired");
  });

  it("is not emailed to people who turned the emails off", async () => {
    const mine = await team("hush");
    await mine.agent.put(`${mine.org}/me/notifications`).send({ approvalEmails: false }).expect(200);
    await mine.waiting(await mine.create("Quietly"));
    send.mockClear();
    await sweep(8);
    expect((await mine.approvals())[0].status).toBe("expired");
    expect(send).not.toHaveBeenCalled();
  });
});
