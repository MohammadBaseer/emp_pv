// A manager hands subtasks to their own reports: only real reports, only after a person approves, the hand-over is
// written on the new task, and the colleague reports back on the parent task.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done", inputTokens: 1, outputTokens: 1 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 100 });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
const ask = (subtasks: object[]) => ({ text: "I split it", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "propose_subtasks", args: { subtasks } }] });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

describe("delegation", () => {
  it("hands subtasks to direct reports after approval and shows the messages", async () => {
    const alice = request.agent(app);
    await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: "alice@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "Launch", key: "LA" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const hire = async (name: string, extra: object = {}) => {
      const id = (await alice.post(`${org}/projects/${project}/employees`).send({ name, title: "Staff", jobDescriptionId: jd.id, autonomy: "suggest", ...extra })).body.id as string;
      await alice.post(`${org}/employees/${id}/submit-for-approval`);
      await alice.post(`${org}/employees/${id}/hire`).expect(200);
      return id;
    };
    const mira = await hire("Mira");
    const dev = await hire("Dev", { managerId: mira });
    const outsider = await hire("Zed");

    const parent = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Ship the launch", assigneeEmployeeId: mira })).body.id as string;

    // The manager is told who is on the team; the outsider is not on it.
    await alice.post(`${org}/tasks/${parent}/runs`).expect(202);
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    const first = generate.mock.calls[0]![0];
    expect(first.system).toContain("Dev, Staff");
    expect(first.system).not.toContain("Zed");
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${parent}/runs`)).body.data[0].status).toBe("succeeded"));

    // A name that is not a direct report is sent back to the model, and the run fails with that reason.
    generate.mockResolvedValue(ask([{ title: "Do it", assignee: "Zed" }]));
    await alice.post(`${org}/tasks/${parent}/move`).send({ status: "todo" });
    await alice.post(`${org}/tasks/${parent}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${parent}/runs`)).body.data[1].status).toBe("failed"));
    expect((await alice.get(`${org}/tasks/${parent}/runs`)).body.data[1].error).toContain("not one of your direct reports");

    // A real report: a request waits, nothing is created yet.
    generate.mockResolvedValue(ask([{ title: "Write the announcement", description: "Short and friendly", assignee: "dev" }, { title: "Check the dates" }]));
    await alice.post(`${org}/tasks/${parent}/move`).send({ status: "todo" });
    await alice.post(`${org}/tasks/${parent}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/projects/${project}/approvals`)).body.data.some((a: { status: string }) => a.status === "pending")).toBe(true));
    const pending = (await alice.get(`${org}/projects/${project}/approvals`)).body.data.find((a: { status: string }) => a.status === "pending");
    expect(pending.payload.subtasks[0]).toMatchObject({ title: "Write the announcement", assigneeName: "Dev", assigneeEmployeeId: dev });
    expect((await alice.get(`${org}/projects/${project}/tasks`)).body.data).toHaveLength(1);

    await alice.post(`${org}/approvals/${pending.id}/decide`).send({ decision: "approve" }).expect(200);
    const tasks = (await alice.get(`${org}/projects/${project}/tasks`)).body.data as { id: string; title: string; assigneeEmployeeId: string | null; status: string; parentTaskId: string }[];
    const handed = tasks.find((t) => t.title === "Write the announcement")!;
    expect(handed).toMatchObject({ assigneeEmployeeId: dev, status: "todo", parentTaskId: parent });
    expect(tasks.find((t) => t.title === "Check the dates")!.assigneeEmployeeId).toBeNull();

    // The hand-over is a visible message from the manager on the new task.
    const note = (await alice.get(`${org}/tasks/${handed.id}/comments`)).body.data[0];
    expect(note).toMatchObject({ authorEmployeeId: mira, authorUserId: null });
    expect(note.bodyMd).toContain("Mira handed this to Dev");
    expect(note.bodyMd).toContain("Short and friendly");

    // Dev does it (started by a person); the result is reported on the parent task.
    generate.mockResolvedValue({ text: "Here is the announcement", inputTokens: 1, outputTokens: 1 });
    await alice.post(`${org}/tasks/${handed.id}/runs`).expect(202);
    await vi.waitFor(async () => {
      const comments = (await alice.get(`${org}/tasks/${parent}/comments`)).body.data as { authorEmployeeId: string | null; bodyMd: string }[];
      expect(comments.find((c) => c.authorEmployeeId === dev)?.bodyMd).toContain("Here is the announcement");
    });

    // Another organization sees none of it.
    const eve = request.agent(app);
    await eve.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "eve", email: "eve@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" });
    expect((await eve.get(`${org}/tasks/${handed.id}/comments`)).status).toBe(404);
    void outsider;
  });
});
