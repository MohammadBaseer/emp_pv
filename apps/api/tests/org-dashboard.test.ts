// An organization's overview, name and history, as a non-superuser so row-level security applies.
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
import { createAuth } from "../src/config/auth.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open" });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function person(name: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") });
  expect(res.status).toBe(200);
  return agent;
}
let owner: Awaited<ReturnType<typeof person>>, viewer: typeof owner, outsider: typeof owner;
let org: string;
const send = (by: typeof owner, method: "post" | "patch", url: string, body: object) => by[method](url).set("origin", origin).send(body);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  [owner, viewer, outsider] = [await person("owner"), await person("viewer"), await person("outsider")];
  org = `/api/v1/orgs/${(await send(owner, "post", "/api/v1/orgs", { name: "Acme", slug: "acme" })).body.id}`;
  const link = (await send(owner, "post", `${org}/invitations`, { email: "viewer@example.test", role: "viewer" })).body.url as string;
  await send(viewer, "post", `/api/v1/invitations/${link.split("/").pop()}/accept`, {});
});
afterAll(async () => {
  await client.close();
});

describe("organization dashboard", () => {
  it("counts the organization's own work only", async () => {
    const project = (await send(owner, "post", `${org}/projects`, { name: "Rocket", key: "RO" })).body.id;
    await send(owner, "post", `${org}/projects/${project}/tasks`, { title: "Plan" });
    const other = `/api/v1/orgs/${(await send(outsider, "post", "/api/v1/orgs", { name: "Other", slug: "other" })).body.id}`;
    await send(outsider, "post", `${other}/projects`, { name: "Secret", key: "SE" });

    expect((await viewer.get(`${org}/overview`)).body).toEqual({
      members: 2, projects: { active: 1, archived: 0 }, employees: { active: 0, paused: 0 }, openTasks: 1, pendingApprovals: 0,
      runs: { today: 0, dailyLimit: 50, month: 0 }, spentThisMonthCents: 0,
    });
    expect((await outsider.get(`${org}/overview`)).status).toBe(404);
    expect((await outsider.get(`${org}/audit-log`)).status).toBe(404);
    expect((await send(outsider, "patch", org, { name: "Mine" })).status).toBe(404);
    expect((await outsider.get(`${other}/audit-log`)).body.data).toEqual([]);
  });

  it("lets admins rename it and read its history", async () => {
    expect((await send(viewer, "patch", org, { name: "Nope" })).status).toBe(403);
    expect((await viewer.get(`${org}/audit-log`)).status).toBe(403);
    expect((await send(owner, "patch", org, { name: "" })).status).toBe(400);
    expect((await send(owner, "patch", org, { slug: "new" })).status).toBe(400);
    expect((await send(owner, "patch", org, { name: "Acme Labs" })).body.name).toBe("Acme Labs");
    expect((await owner.get(org)).body).toMatchObject({ name: "Acme Labs", slug: "acme" });
    const log = (await owner.get(`${org}/audit-log`)).body.data;
    expect(log[0]).toMatchObject({ action: "organization.renamed", actorEmail: "owner@example.test", details: { from: "Acme", to: "Acme Labs" } });
    expect(log.map((e: { action: string }) => e.action)).toContain("member.joined");
  });
});
