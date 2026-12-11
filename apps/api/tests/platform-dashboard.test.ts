// The platform dashboard: only platform admins, and of customers' work only project names.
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
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", platformAdminEmails: ["root@example.test"] });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function person(name: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") });
  expect(res.status).toBe(200);
  return agent;
}
let root: Awaited<ReturnType<typeof person>>, owner: typeof root;
let acme: string, globex: string;
const get = async (url: string) => (await root.get(`/api/v1/admin/${url}`)).body;
const post = (by: typeof root, url: string, body: object = {}) => by.post(`/api/v1${url}`).set("origin", origin).send(body);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  [root, owner] = [await person("root"), await person("owner")];
  acme = (await post(owner, "/orgs", { name: "Acme", slug: "acme" })).body.id;
  globex = (await post(owner, "/orgs", { name: "Globex 100%", slug: "globex" })).body.id;
  await post(owner, `/orgs/${acme}/projects`, { name: "Rocket", key: "RO" });
  const old = (await post(owner, `/orgs/${globex}/projects`, { name: "Old", key: "OL" })).body.id;
  await owner.patch(`/api/v1/orgs/${globex}/projects/${old}`).set("origin", origin).send({ archived: true });
  await post(owner, `/orgs/${acme}/invitations`, { email: "mate@example.test" });
});
afterAll(async () => {
  await client.close();
});

describe("platform dashboard", () => {
  it("is hidden from everyone else", async () => {
    for (const url of ["overview", `organizations/${acme}`, "projects", "member-invitations", "settings"]) {
      expect((await owner.get(`/api/v1/admin/${url}`)).status).toBe(404);
    }
    expect((await post(owner, `/admin/organizations/${acme}/invitations/${acme}/resend`)).status).toBe(404);
  });

  it("gives an overview, filtered and paged lists, and organization details", async () => {
    expect(await get("overview")).toEqual({
      users: { total: 2, disabled: 0 }, organizations: { total: 2, suspended: 0 }, projects: { total: 2, archived: 1 }, pendingInvitations: 1,
    });
    const orgs = await get("organizations?limit=1&offset=1");
    expect(orgs.total).toBe(2);
    expect(orgs.data.map((o: { name: string }) => o.name)).toEqual(["Globex 100%"]);
    expect((await get("organizations?q=100%25")).total).toBe(1); // matched literally
    expect((await get("organizations?q=_cme")).total).toBe(0);
    expect((await get("organizations?status=suspended")).total).toBe(0);

    expect((await get("projects?state=archived")).data).toMatchObject([{ name: "Old", organization: "Globex 100%" }]);
    expect((await get("projects?q=acme")).data).toMatchObject([{ name: "Rocket" }]);
    const detail = await get(`organizations/${acme}`);
    expect(detail).toMatchObject({ name: "Acme", members: [{ role: "owner" }], projects: [{ name: "Rocket", key: "RO" }] });
    expect(detail.projects[0]).not.toHaveProperty("briefMd");
    expect((await get("member-invitations?status=pending&q=mate")).data).toMatchObject([{ email: "mate@example.test", organization: "Acme", status: "pending" }]);
    expect((await root.get("/api/v1/admin/organizations?limit=1000")).status).toBe(400);
    expect(await get("settings")).toEqual({ signupMode: "open", dailyRunLimit: 50, model: null, email: false, github: false, listedAdmins: 1 });
  });

  it("resends and revokes owner invitations only", async () => {
    const member = (await get("member-invitations?q=mate")).data[0];
    expect((await post(root, `/admin/organizations/${acme}/invitations/${member.id}/resend`)).status).toBe(404);
    const created = (await post(root, "/admin/organizations", { name: "Initech", slug: "initech", ownerEmail: "boss@example.test" })).body;
    const url = `/admin/organizations/${created.id}/invitations`;
    // Another organization's address does not reach it.
    expect((await post(root, `/admin/organizations/${acme}/invitations/${created.invitation.id}/resend`)).status).toBe(404);
    const again = (await post(root, `${url}/${created.invitation.id}/resend`)).body;
    expect(again.url).not.toBe(created.invitation.url);
    expect((await root.delete(`/api/v1${url}/${again.id}`).set("origin", origin)).status).toBe(204);
    expect((await get(`member-invitations?q=boss&status=pending`)).total).toBe(0);
    expect((await get("audit-log?action=owner_invitation.revoked")).data).toHaveLength(1);
    expect((await get("audit-log?q=nobody")).data).toHaveLength(0);
  });
});
