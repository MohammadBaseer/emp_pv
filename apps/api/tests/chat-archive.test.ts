// Archiving a chat: the conversation is kept and readable, but the employee no longer sees it.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Hello there", inputTokens: 1, outputTokens: 1 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 50 });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}
async function addMember(orgId: string, agent: ReturnType<typeof request.agent>, role: string) {
  const id = (await agent.get("/api/v1/me")).body.id;
  await client.exec("RESET ROLE");
  await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, $3)", [orgId, id, role]);
  await client.exec("SET ROLE uswah_app");
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

describe("chat archive", () => {
  it("keeps an archived conversation apart, starts afresh, and stays private", async () => {
    const alice = await signedIn("alice");
    const eve = await signedIn("eve");
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    const chat = `${org}/employees/${employee.id}/chat`;

    // Nothing to archive yet.
    expect((await alice.post(`${chat}/archive`).expect(200)).body).toEqual({ archived: 0 });
    expect((await alice.get(`${chat}/archive`).expect(200)).body.data).toEqual([]);

    await alice.post(chat).send({ message: "First topic" }).expect(201);
    expect((await alice.post(`${chat}/archive`).expect(200)).body).toEqual({ archived: 2 });
    expect((await alice.get(chat)).body.data).toEqual([]);
    await alice.post(chat).send({ message: "Second topic" }).expect(201);
    // The employee is not shown the archived conversation.
    expect(generate.mock.calls.at(-1)![0].prompt).not.toContain("First topic");
    await alice.post(`${chat}/archive`).expect(200);

    // Newest archive first, each conversation whole and in order.
    const archived = (await alice.get(`${chat}/archive`).expect(200)).body.data as { archivedAt: string; messages: { sender: string; content: string }[] }[];
    expect(archived.map((a) => a.messages.map((m) => m.content))).toEqual([["Second topic", "Hello there"], ["First topic", "Hello there"]]);
    expect(archived[0]!.messages.map((m) => m.sender)).toEqual(["user", "employee"]);

    // Clearing the chat does not touch the archive.
    await alice.post(chat).send({ message: "Third topic" }).expect(201);
    await alice.delete(chat).expect(204);
    expect((await alice.get(`${chat}/archive`)).body.data).toHaveLength(2);

    // A colleague has their own empty archive; a viewer may read but not archive; another organization sees nothing.
    const bob = await signedIn("bob");
    await addMember(orgId, bob, "viewer");
    expect((await bob.get(`${chat}/archive`).expect(200)).body.data).toEqual([]);
    await bob.post(`${chat}/archive`).expect(403);
    await bob.delete(`${chat}/archive`).expect(403);
    for (const base of [org, other]) {
      await eve.get(`${base}/employees/${employee.id}/chat/archive`).expect(404);
      await eve.post(`${base}/employees/${employee.id}/chat/archive`).expect(404);
      await eve.delete(`${base}/employees/${employee.id}/chat/archive`).expect(404);
    }
    expect((await alice.get(`${chat}/archive`)).body.data).toHaveLength(2);

    // Deleting the archive is for the person's own conversations only.
    await alice.delete(`${chat}/archive`).expect(204);
    expect((await alice.get(`${chat}/archive`)).body.data).toEqual([]);
    await alice.get(`${org}/employees/not-an-id/chat/archive`).expect(404);
  });
});
