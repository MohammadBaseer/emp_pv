// Chat, as a non-superuser so row-level security applies.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Hello there", inputTokens: 1000, outputTokens: 1000 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 3 });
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

describe("chat", () => {
  it("is private to one person, remembers what was said and counts like a run", async () => {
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
    const chat = `${org}/employees/${employee.id}/chat`;
    await alice.post(chat).send({ message: "Too early" }).expect(409);
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    await alice.post(`${org}/employees/${employee.id}/memories`).send({ content: "Write in simple English" }).expect(201);
    await alice.post(`${org}/projects/${project}/documents`).send({ title: "Facts", content: "We ship on Fridays." }).expect(201);

    await alice.post(chat).send({ message: "  " }).expect(400);
    await alice.post(chat).send({ message: "x".repeat(4_001) }).expect(400);
    await alice.post(chat).send({ message: "x", sender: "employee" }).expect(400);
    const first = (await alice.post(chat).send({ message: "Hi Mira" }).expect(201)).body.data;
    expect(first.map((m: { sender: string; content: string }) => [m.sender, m.content])).toEqual([["user", "Hi Mira"], ["employee", "Hello there"]]);
    await alice.post(chat).send({ message: "When do we ship?" }).expect(201);
    const asked = generate.mock.calls[1][0];
    expect(asked.prompt).toContain("Write in simple English");
    expect(asked.prompt).toContain("We ship on Fridays.");
    expect(asked.prompt).toContain("Teammate: Hi Mira\n\nYou: Hello there");
    expect(asked.prompt).toContain("Newest message from your teammate:\nWhen do we ship?");
    // The only tool is the suggestion, which creates nothing.
    expect(asked.tools?.map((t) => t.name)).toEqual(["suggest_task"]);
    expect((await alice.get(chat).expect(200)).body.data).toHaveLength(4);
    expect((await alice.get(`${org}/projects/${project}/usage`)).body.employees[0]).toMatchObject({ runs: 2 });

    // A failed answer saves nothing, but still counts towards the day.
    generate.mockRejectedValueOnce(new Error("The model is busy"));
    expect((await alice.post(chat).send({ message: "Again" }).expect(502)).body.error.message).toBe("The model is busy");
    expect((await alice.get(chat)).body.data).toHaveLength(4);
    await alice.post(chat).send({ message: "One more" }).expect(429);

    // Another organization can neither reach it through their own path nor through this one.
    for (const base of [org, other]) {
      await eve.get(`${base}/employees/${employee.id}/chat`).expect(404);
      await eve.post(`${base}/employees/${employee.id}/chat`).send({ message: "Hi" }).expect(404);
      await eve.delete(`${base}/employees/${employee.id}/chat`).expect(404);
    }
    // A colleague in the same organization sees only their own chat, and cannot clear this one.
    const bob = await signedIn("bob");
    const bobId = (await bob.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'owner')", [orgId, bobId]);
    await client.exec("SET ROLE uswah_app");
    expect((await bob.get(chat).expect(200)).body.data).toEqual([]);
    await bob.delete(chat).expect(204);
    expect((await alice.get(chat)).body.data).toHaveLength(4);
    await alice.delete(chat).expect(204);
    expect((await alice.get(chat)).body.data).toEqual([]);
  });
});
