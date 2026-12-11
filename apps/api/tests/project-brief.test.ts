// The project brief: saved by admins, read by every employee in chat, never across organizations.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { describeBrief, BRIEF_PROMPT_CHARS } from "../src/services/brief.service.js";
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

describe("project brief", () => {
  it("is cut when long, and left out when empty", () => {
    expect(describeBrief("  ")).toBeUndefined();
    expect(describeBrief(null)).toBeUndefined();
    const long = describeBrief("x".repeat(BRIEF_PROMPT_CHARS + 500))!;
    expect(long).toContain("the rest of the brief is left out");
    expect(long.length).toBeLessThan(BRIEF_PROMPT_CHARS + 400);
  });

  it("is saved by admins, read by employees in chat, and invisible to other organizations", async () => {
    const alice = await signedIn("alice");
    const eve = await signedIn("eve");
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    expect((await alice.get(`${org}/projects`)).body.data[0].brief).toBeNull();

    // Saving, reading back, and clearing.
    const patch = `${org}/projects/${project}`;
    expect((await alice.patch(patch).send({ brief: "# Plan\nShip the beta in March." }).expect(200)).body.brief).toBe("# Plan\nShip the beta in March.");
    expect((await alice.get(`${org}/projects`)).body.data[0].brief).toContain("beta in March");
    await alice.patch(patch).send({ brief: "x".repeat(20_001) }).expect(400);
    await alice.patch(patch).send({}).expect(400);

    // A member reads the brief but cannot change it.
    const bob = await signedIn("bob");
    const bobId = (await bob.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')", [orgId, bobId]);
    await client.exec("SET ROLE uswah_app");
    expect((await bob.get(`${org}/projects`)).body.data[0].brief).toContain("beta in March");
    await bob.patch(patch).send({ brief: "Mine now" }).expect(403);

    // An employee reads it as shared context.
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    await alice.post(`${org}/employees/${employee.id}/chat`).send({ message: "What is the plan?" }).expect(201);
    expect(generate.mock.calls.at(-1)![0].prompt).toContain("Ship the beta in March.");

    // Clearing the brief removes it from the prompt.
    await alice.patch(patch).send({ brief: "" }).expect(200);
    expect((await alice.get(`${org}/projects`)).body.data[0].brief).toBeNull();
    await alice.post(`${org}/employees/${employee.id}/chat`).send({ message: "And now?" }).expect(201);
    expect(generate.mock.calls.at(-1)![0].prompt).not.toContain("Project brief");

    // Another organization can neither read nor write it, by its own path or this one.
    expect((await eve.get(`${other}/projects`)).body.data[0]?.brief ?? null).toBeNull();
    await eve.patch(`${org}/projects/${project}`).send({ brief: "Hijacked" }).expect(404);
    await eve.patch(`${other}/projects/${project}`).send({ brief: "Hijacked" }).expect(404);
  });
});
