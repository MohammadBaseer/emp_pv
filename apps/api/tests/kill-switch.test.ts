// The kill switch of a project, as the restricted database account.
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
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate } });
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

async function signedIn(email: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: email, email, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}

describe("kill switch", () => {
  it("cancels working runs, blocks new work in that project only, and can be turned off", async () => {
    const alice = await signedIn("alice@example.test");
    const eve = await signedIn("eve@example.test");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const jobs = async (projectId: string) => {
      const jd = (await alice.post(`${org}/projects/${projectId}/job-descriptions`).send({ title: "Planner", contentMd: "# Planner" })).body;
      await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
      await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
      const employee = (await alice.post(`${org}/projects/${projectId}/employees`).send({ name: "Mira", title: "Planner", jobDescriptionId: jd.id })).body.id;
      await alice.post(`${org}/employees/${employee}/submit-for-approval`);
      await alice.post(`${org}/employees/${employee}/hire`).expect(200);
      const task = (await alice.post(`${org}/projects/${projectId}/tasks`).send({ title: "Plan", assigneeEmployeeId: employee })).body.id;
      return { employee, task: `${org}/tasks/${task}` };
    };
    const one = (await alice.post(`${org}/projects`).send({ name: "One", key: "ONE" })).body.id;
    const two = (await alice.post(`${org}/projects`).send({ name: "Two", key: "TWO" })).body.id;
    const first = await jobs(one);
    const second = await jobs(two);
    const url = `${org}/projects/${one}/kill-switch`;

    // The model is still busy when the switch is used.
    let finish!: () => void;
    generate.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ text: "Too late", inputTokens: 1, outputTokens: 1 }); }));
    await alice.post(`${first.task}/runs`).expect(202);
    await vi.waitFor(() => expect(finish).toBeDefined());

    // Another organization cannot use it, here or under its own address.
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    await eve.post(url).send({ paused: true }).expect(404);
    await eve.post(`${other}/projects/${one}/kill-switch`).send({ paused: true }).expect(404);
    await alice.post(url).send({}).expect(400);

    expect((await alice.post(url).send({ paused: true }).expect(200)).body.stoppedAt).toBeTruthy();
    finish();
    expect((await alice.get(`${first.task}/runs`)).body.data[0]).toMatchObject({ status: "cancelled", resultMd: null });
    expect((await alice.get(first.task)).body.status).toBe("todo");

    const asked = generate.mock.calls.length;
    expect((await alice.post(`${first.task}/runs`).expect(409)).body.error.message).toContain("kill switch");
    expect((await alice.post(`${org}/employees/${first.employee}/chat`).send({ message: "Hi" }).expect(409)).body.error.message).toContain("kill switch");
    expect(generate.mock.calls.length).toBe(asked);
    // The other project keeps working.
    await alice.post(`${second.task}/runs`).expect(202);

    // Only owners and admins may use it.
    await client.exec("RESET ROLE");
    await client.query("update memberships set role = 'member' where user_id = (select id from users where email = 'alice@example.test')");
    await client.exec("SET ROLE uswah_app");
    await alice.post(url).send({ paused: false }).expect(403);
    await client.exec("RESET ROLE");
    await client.query("update memberships set role = 'owner' where user_id = (select id from users where email = 'alice@example.test')");
    await client.exec("SET ROLE uswah_app");

    expect((await alice.post(url).send({ paused: false }).expect(200)).body.stoppedAt).toBeNull();
    await alice.post(`${first.task}/runs`).expect(202);
    const log = (await alice.get(`${org}/audit-log`).expect(200)).body.data.map((e: { action: string }) => e.action);
    expect(log).toEqual(expect.arrayContaining(["project.stopped", "project.resumed"]));
  });
});
