// Runs the API against PGlite as a non-superuser, so row-level security applies as in production.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin] });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: email, email, password: randomBytes(12).toString("hex") });
  expect(res.status).toBe(200);
  return agent;
}

let alice: Awaited<ReturnType<typeof signedIn>>;
let bob: Awaited<ReturnType<typeof signedIn>>;
let orgId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  // Also checks that the documented role script is valid.
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE crew_app");
  alice = await signedIn("alice@example.test");
  bob = await signedIn("bob@example.test");
});

afterAll(async () => {
  await client.close();
});

describe("organizations and projects", () => {
  it("requires a session", async () => {
    expect((await request(app).get("/api/v1/me")).status).toBe(401);
    expect((await request(app).post("/api/v1/orgs").send({ name: "X", slug: "x" })).status).toBe(401);
  });

  it("creates an organization owned by its creator", async () => {
    const res = await alice.post("/api/v1/orgs").set("origin", origin).send({ name: "Acme", slug: "acme" });
    expect(res.status).toBe(201);
    orgId = res.body.id;
    expect((await alice.get("/api/v1/me")).body.organizations).toEqual([{ id: orgId, name: "Acme", slug: "acme", role: "owner" }]);
    expect((await bob.get("/api/v1/me")).body.organizations).toEqual([]);
  });

  it("creates and lists projects", async () => {
    const res = await alice.post(`/api/v1/orgs/${orgId}/projects`).set("origin", origin).send({ name: "Northstar", key: "ns" });
    expect(res.status).toBe(201);
    expect(res.body.key).toBe("NS");
    expect((await alice.get(`/api/v1/orgs/${orgId}/projects`)).body.data).toHaveLength(1);
  });

  it("hides an organization from non-members", async () => {
    expect((await bob.get(`/api/v1/orgs/${orgId}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/orgs/${orgId}/projects`)).status).toBe(404);
    expect((await bob.post(`/api/v1/orgs/${orgId}/projects`).send({ name: "Intruder", key: "IN" })).status).toBe(404);
    expect((await alice.get("/api/v1/orgs/not-a-uuid")).status).toBe(404);
  });

  it("lets a viewer read but not create", async () => {
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) select $1, id, 'viewer' from users where email = 'bob@example.test'", [orgId]);
    await client.exec("SET ROLE crew_app");
    expect((await bob.get(`/api/v1/orgs/${orgId}/projects`)).status).toBe(200);
    expect((await bob.post(`/api/v1/orgs/${orgId}/projects`).send({ name: "Nope", key: "NO" })).status).toBe(403);
  });

  it("validates input, reports duplicates, and rejects foreign origins", async () => {
    expect((await alice.post("/api/v1/orgs").send({ name: "", slug: "Bad Slug" })).status).toBe(400);
    expect((await alice.post("/api/v1/orgs").send({ name: "Other", slug: "ACME" })).status).toBe(409);
    expect((await alice.post(`/api/v1/orgs/${orgId}/projects`).send({ name: "Again", key: "NS" })).status).toBe(409);
    expect((await alice.post("/api/v1/orgs").set("origin", "https://elsewhere.example").send({ name: "E", slug: "e" })).status).toBe(403);
  });
});
