// Roles, removal and project changes, as a non-superuser so row-level security applies.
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
  const res = await agent.post("/api/auth/sign-up/email").set("origin", origin)
    .send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") });
  expect(res.status).toBe(200);
  return { agent, id: res.body.user.id as string, email: `${name}@example.test` };
}
type Person = Awaited<ReturnType<typeof person>>;

/** Invites `who` and has them accept, as in the app. */
async function join(by: Person, who: Person, role: string) {
  const { url } = (await by.agent.post(`/api/v1/orgs/${orgId}/invitations`).set("origin", origin).send({ email: who.email, role })).body;
  const token = (url as string).split("/").pop();
  expect((await who.agent.post(`/api/v1/invitations/${token}/accept`).set("origin", origin).send({})).status).toBe(200);
}

let owner: Person, admin: Person, worker: Person, outsider: Person;
let orgId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  [owner, admin, worker, outsider] = [await person("owner"), await person("admin"), await person("worker"), await person("outsider")];
  orgId = (await owner.agent.post("/api/v1/orgs").set("origin", origin).send({ name: "Acme", slug: "acme" })).body.id;
  await join(owner, admin, "admin");
  await join(owner, worker, "member");
});
afterAll(async () => {
  await client.close();
});

const member = (who: Person, org = orgId) => `/api/v1/orgs/${org}/members/${who.id}`;
const setRole = (by: Person, who: Person, role: string) => by.agent.patch(member(who)).set("origin", origin).send({ role });
const remove = (by: Person, who: Person) => by.agent.delete(member(who)).set("origin", origin);
const roles = async () =>
  Object.fromEntries((await owner.agent.get(`/api/v1/orgs/${orgId}/members`)).body.data.map((m: { name: string; role: string }) => [m.name, m.role]));

describe("members", () => {
  it("hides them from other organizations", async () => {
    const other = (await outsider.agent.post("/api/v1/orgs").set("origin", origin).send({ name: "Other", slug: "other" })).body.id;
    expect((await setRole(outsider, worker, "viewer")).status).toBe(404);
    expect((await remove(outsider, worker)).status).toBe(404);
    // Their own organization cannot be used to reach someone else's member.
    expect((await outsider.agent.patch(member(worker, other)).set("origin", origin).send({ role: "viewer" })).status).toBe(404);
    expect((await outsider.agent.delete(member(worker, other)).set("origin", origin)).status).toBe(404);
  });

  it("lets admins manage others but only owners decide about owners", async () => {
    expect((await setRole(worker, admin, "viewer")).status).toBe(403);
    expect((await remove(worker, admin)).status).toBe(403);
    expect((await setRole(admin, worker, "viewer")).status).toBe(200);
    expect((await setRole(admin, worker, "owner")).status).toBe(403);
    expect((await setRole(admin, owner, "member")).status).toBe(403);
    expect((await remove(admin, owner)).status).toBe(403);
    expect((await setRole(admin, worker, "boss")).status).toBe(400);
    expect(await roles()).toEqual({ owner: "owner", admin: "admin", worker: "viewer" });
  });

  it("always keeps an owner", async () => {
    expect((await setRole(owner, owner, "admin")).body.error.code).toBe("last_owner");
    expect((await remove(owner, owner)).status).toBe(409);
    expect((await setRole(owner, admin, "owner")).status).toBe(200);
    expect((await setRole(owner, owner, "admin")).status).toBe(200);
    expect((await setRole(admin, owner, "owner")).status).toBe(200);
    expect((await setRole(owner, admin, "admin")).status).toBe(200);
  });

  it("removes access at once, withdraws their links, and records it", async () => {
    const invited = (await admin.agent.post(`/api/v1/orgs/${orgId}/invitations`).set("origin", origin).send({ email: "later@example.test" })).body;
    expect((await remove(owner, admin)).status).toBe(204);
    expect((await admin.agent.get(`/api/v1/orgs/${orgId}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/invitations/${(invited.url as string).split("/").pop()}`)).status).toBe(410);
    expect((await remove(worker, worker)).status).toBe(204); // anyone may leave
    expect(await roles()).toEqual({ owner: "owner" });

    await client.exec("RESET ROLE");
    const { rows } = await client.query<{ action: string }>("select action from audit_log where organization_id = $1", [orgId]);
    await client.exec("SET ROLE uswah_app");
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["member.joined", "member.role_changed", "member.removed", "member.left"]));
    // Entries cannot be changed or deleted by the application.
    await client.query("select set_config('app.org_id', $1, false)", [orgId]);
    expect((await client.query("delete from audit_log")).affectedRows).toBe(0);
    await client.query("select set_config('app.org_id', '', false)");
  });
});

describe("projects", () => {
  it("are renamed, archived and restored by admins only, within their organization", async () => {
    const list = `/api/v1/orgs/${orgId}/projects`;
    const project = (await owner.agent.post(list).set("origin", origin).send({ name: "Launch", key: "LA" })).body;
    const url = `${list}/${project.id}`;
    const patch = (by: Person, body: object, to = url) => by.agent.patch(to).set("origin", origin).send(body);

    expect((await patch(outsider, { name: "Mine" })).status).toBe(404);
    const other = (await outsider.agent.get("/api/v1/me")).body.organizations[0].id;
    expect((await patch(outsider, { name: "Mine" }, `/api/v1/orgs/${other}/projects/${project.id}`)).status).toBe(404);
    await join(owner, worker, "member");
    expect((await patch(worker, { name: "Mine" })).status).toBe(403);

    expect((await patch(owner, {})).status).toBe(400);
    expect((await patch(owner, { key: "ZZ" })).status).toBe(400);
    expect((await patch(owner, { name: "Relaunch" })).body.name).toBe("Relaunch");
    expect((await patch(owner, { archived: true })).body.archivedAt).toBeTruthy();
    expect((await owner.agent.get(list)).body.data[0].archivedAt).toBeTruthy();
    expect((await patch(owner, { archived: false })).body.archivedAt).toBeNull();
  });
});
