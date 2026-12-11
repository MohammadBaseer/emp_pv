// Disabled accounts and suspended organizations, as a non-superuser so row-level security applies.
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
let finish: (() => void) | undefined;
const generate = vi.fn<Llm["generate"]>(() => new Promise((resolve) => { finish = () => resolve({ text: "Late", inputTokens: 1, outputTokens: 1 }); }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", platformAdminEmails: ["root@example.test"], llm: { model: "fake", generate } });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function person(name: string) {
  const agent = request.agent(app);
  const email = `${name}@example.test`;
  const password = randomBytes(12).toString("hex");
  const res = await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email, password });
  expect(res.status).toBe(200);
  const signIn = () => request(app).post("/api/auth/sign-in/email").set("origin", origin).send({ email, password });
  return { agent, id: res.body.user.id as string, email, signIn };
}
type Person = Awaited<ReturnType<typeof person>>;
const post = (by: Person, url: string, body: object = {}) => by.agent.post(`/api/v1${url}`).set("origin", origin).send(body);

let root: Person, owner: Person, other: Person;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  [root, owner, other] = [await person("root"), await person("owner"), await person("other")];
});
afterAll(async () => {
  await client.close();
});

describe("disabled accounts", () => {
  it("are signed out, cannot sign in, and can be enabled again", async () => {
    expect((await post(owner, `/admin/users/${other.id}/disable`)).status).toBe(404); // not a platform admin
    expect((await owner.agent.get("/api/v1/admin/users")).status).toBe(404);
    expect((await post(root, `/admin/users/${root.id}/disable`)).status).toBe(409);

    expect((await post(root, `/admin/users/${other.id}/disable`, { reason: "Abuse" })).status).toBe(200);
    expect((await other.agent.get("/api/v1/me")).status).toBe(401);
    const refused = await other.signIn();
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("ACCOUNT_DISABLED");
    expect(refused.headers["set-cookie"]).toBeUndefined();
    const found = (await root.agent.get("/api/v1/admin/users?q=other")).body.data;
    expect(found).toMatchObject([{ email: other.email, disabledReason: "Abuse" }]);

    expect((await post(root, `/admin/users/${other.id}/enable`)).status).toBe(200);
    expect((await other.signIn()).status).toBe(200);
  });
});

describe("suspended organizations", () => {
  it("can be read but not changed, stop their runs, and come back", async () => {
    const orgId = (await post(owner, "/orgs", { name: "Acme", slug: "acme" })).body.id;
    const org = `/orgs/${orgId}`;
    const project = (await post(owner, `${org}/projects`, { name: "P", key: "PP" })).body.id;
    const jd = (await post(owner, `${org}/projects/${project}/job-descriptions`, { title: "Planner", contentMd: "# Planner" })).body;
    await post(owner, `${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await post(owner, `${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await post(owner, `${org}/projects/${project}/employees`, { name: "Mira", title: "Planner", jobDescriptionId: jd.id })).body;
    await post(owner, `${org}/employees/${employee.id}/submit-for-approval`);
    await post(owner, `${org}/employees/${employee.id}/hire`);
    const task = (await post(owner, `${org}/projects/${project}/tasks`, { title: "Plan", assigneeEmployeeId: employee.id })).body;
    expect((await post(owner, `${org}/tasks/${task.id}/runs`)).status).toBe(202);
    await vi.waitFor(() => expect(finish).toBeDefined());

    expect((await post(owner, `/admin/organizations/${orgId}/suspend`)).status).toBe(404);
    expect((await post(root, `/admin/organizations/${orgId}/suspend`, { reason: "Unpaid" })).body.status).toBe("suspended");
    finish!();
    expect((await owner.agent.get(`/api/v1${org}/tasks/${task.id}`)).body.status).toBe("todo");
    expect((await owner.agent.get(`/api/v1${org}/tasks/${task.id}/runs`)).body.data[0].status).toBe("cancelled");
    expect((await owner.agent.get("/api/v1/me")).body.organizations[0].status).toBe("suspended");
    expect((await post(owner, `${org}/tasks/${task.id}/runs`)).body.error.code).toBe("organization_suspended");
    expect((await post(owner, `${org}/projects`, { name: "Q", key: "QQ" })).status).toBe(403);
    // Outsiders still learn nothing: a stranger gets 404, not the suspension.
    const stranger = await person("stranger");
    expect((await post(stranger, `${org}/projects`, { name: "Q", key: "QQ" })).status).toBe(404);

    expect((await post(root, `/admin/organizations/${orgId}/reactivate`)).body.status).toBe("active");
    expect((await post(owner, `${org}/projects`, { name: "Q", key: "QQ" })).status).toBe(201);
    const log = (await root.agent.get(`/api/v1/admin/audit-log?organizationId=${orgId}`)).body.data;
    expect(log.map((e: { action: string }) => e.action)).toEqual(["organization.reactivated", "organization.suspended"]);
  });
});
