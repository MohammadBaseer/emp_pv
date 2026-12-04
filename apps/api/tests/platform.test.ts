// Platform admins and the audit log, as the restricted database account.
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
const app = createApp({ auth, db, allowedOrigins: [origin], platformAdminEmails: ["root@platform.test"] });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE crew_app");
});
afterAll(async () => {
  await client.close();
});

async function account(email: string) {
  const password = randomBytes(12).toString("hex");
  await auth.api.signUpEmail({ body: { name: email, email, password } });
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-in/email").set("origin", origin).send({ email, password }).expect(200);
  return agent;
}

describe("platform administration", () => {
  it("lets super admins manage platform admins and records every action in a log nobody can change", async () => {
    const root = await account("root@platform.test");
    const helper = await account("helper@platform.test");
    const customer = await account("owner@customer.test");
    // Owning an organization gives no platform rights.
    await customer.post("/api/v1/orgs").send({ name: "Customer", slug: "customer" }).expect(201);
    const hidden = async (who: typeof root) => {
      for (const attempt of [
        who.get("/api/v1/admin/audit-log"), who.get("/api/v1/admin/platform-admins"), who.get("/api/v1/admin/organizations"),
        who.post("/api/v1/admin/platform-admins").send({ email: "owner@customer.test", role: "super_admin" }),
        who.delete("/api/v1/admin/platform-admins/00000000-0000-0000-0000-000000000000"), who.delete("/api/v1/admin/github-app"),
      ]) {
        expect((await attempt).status).toBe(404);
      }
    };
    await hidden(customer);
    await hidden(helper);
    expect((await request(app).get("/api/v1/admin/audit-log")).status).toBe(401);

    const add = (email: string, role?: string) => root.post("/api/v1/admin/platform-admins").send({ email, role });
    expect((await add("nobody@platform.test")).status).toBe(404);
    expect((await add("root@platform.test", "admin")).status).toBe(409);
    expect((await add("helper@platform.test", "owner")).status).toBe(400);
    const added = (await add("helper@platform.test")).body;
    expect(added).toMatchObject({ email: "helper@platform.test", role: "admin" });
    expect((await helper.get("/api/v1/me")).body).toMatchObject({ isPlatformAdmin: true, platformRole: "admin" });
    expect((await root.get("/api/v1/admin/platform-admins")).body).toMatchObject({ data: [{ email: "helper@platform.test", listed: false }], listed: ["root@platform.test"] });

    // A platform admin runs the platform but does not manage admins.
    const made = await helper.post("/api/v1/admin/organizations").send({ name: "New Co", slug: "new-co", ownerEmail: "boss@new.test" });
    expect(made.status).toBe(201);
    expect((await helper.post("/api/v1/admin/platform-admins").send({ email: "owner@customer.test" })).status).toBe(403);
    expect((await helper.delete("/api/v1/admin/github-app")).status).toBe(403);
    // And does not become able to read the customer's work.
    expect((await helper.get(`/api/v1/orgs/${made.body.id}/projects`)).status).toBe(404);

    await root.delete(`/api/v1/admin/platform-admins/${added.userId}`).expect(204);
    await root.delete(`/api/v1/admin/platform-admins/${added.userId}`).expect(404);
    await hidden(helper);

    const entries = (await root.get("/api/v1/admin/audit-log")).body.data;
    expect(entries.map((e: { action: string }) => e.action)).toEqual(["platform_admin.removed", "organization.created", "platform_admin.granted"]);
    expect(entries[1]).toMatchObject({ actorEmail: "helper@platform.test", organizationId: made.body.id, details: { name: "New Co" } });
    expect((await root.get("/api/v1/admin/audit-log").query({ organizationId: made.body.id })).body.data).toHaveLength(1);
    expect((await root.get("/api/v1/admin/audit-log").query({ before: entries[0].createdAt, limit: 1 })).body.data[0].action).toBe("organization.created");

    // Append-only in the database itself, even for the API's own account with the admin setting on.
    await client.exec("select set_config('app.platform_admin', 'on', false)");
    expect((await client.query("update admin_audit_log set action = 'x'")).affectedRows).toBe(0);
    expect((await client.query("delete from admin_audit_log")).affectedRows).toBe(0);
    expect((await client.query("select 1 from admin_audit_log")).rows).toHaveLength(3);
    await client.exec("select set_config('app.platform_admin', '', false)");
    // Without the setting there is nothing to read.
    expect((await client.query("select 1 from admin_audit_log")).rows).toHaveLength(0);
  }, 60_000);
});
