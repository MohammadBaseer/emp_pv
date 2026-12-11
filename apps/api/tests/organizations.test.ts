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
import { createAuth } from "../src/config/auth.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open" });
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
  await client.exec("SET ROLE uswah_app");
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
    expect((await alice.get("/api/v1/me")).body.organizations).toEqual([{ id: orgId, name: "Acme", slug: "acme", role: "owner", status: "active" }]);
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
    await client.exec("SET ROLE uswah_app");
    expect((await bob.get(`/api/v1/orgs/${orgId}/projects`)).status).toBe(200);
    expect((await bob.post(`/api/v1/orgs/${orgId}/projects`).send({ name: "Nope", key: "NO" })).status).toBe(403);
  });

  it("runs the employee lifecycle and enforces its rules", async () => {
    const projectId = (await alice.get(`/api/v1/orgs/${orgId}/projects`)).body.data[0].id;
    const list = `/api/v1/orgs/${orgId}/projects/${projectId}/employees`;
    const url = (id: string, action = "") => `/api/v1/orgs/${orgId}/employees/${id}${action && `/${action}`}`;

    const lead = (await alice.post(list).send({ name: "Nadia", title: "Manager" })).body;
    expect(lead.status).toBe("draft");
    const dev = (await alice.post(list).send({ name: "Theo", title: "Engineer", managerId: lead.id })).body;
    const sub = (await alice.post(list).send({ name: "Ada", title: "Helper", kind: "subagent", parentId: dev.id })).body;
    expect(sub.parentId).toBe(dev.id);

    expect((await alice.post(url(dev.id, "hire"))).status).toBe(409);
    expect((await alice.post(url(dev.id, "submit-for-approval"))).body.status).toBe("pending_approval");
    expect((await alice.post(url(dev.id, "hire"))).body.status).toBe("active");
    expect((await alice.post(url(dev.id, "pause"))).body.status).toBe("paused");
    expect((await alice.post(url(dev.id, "resume"))).body.status).toBe("active");

    expect((await alice.patch(url(lead.id)).send({ managerId: dev.id })).status).toBe(400); // loop
    expect((await alice.patch(url(dev.id)).send({ status: "fired" })).status).toBe(400); // not editable
    expect((await alice.patch(url(dev.id)).send({ title: "Lead engineer" })).body.title).toBe("Lead engineer");

    expect((await alice.post(url(dev.id, "fire"))).body.status).toBe("fired");
    expect((await alice.get(url(sub.id))).body.status).toBe("fired");
    expect((await alice.post(url(sub.id, "rehire"))).status).toBe(409);
    expect((await alice.get(`${list}?status=fired`)).body.data).toHaveLength(2);

    // Bob is a viewer here: reading works, changing does not.
    expect((await bob.get(list)).status).toBe(200);
    expect((await bob.post(list).send({ name: "X", title: "Y" })).status).toBe(403);
    expect((await bob.post(url(dev.id, "rehire"))).status).toBe(403);
  });

  it("keeps employees inside their organization", async () => {
    const projectId = (await alice.get(`/api/v1/orgs/${orgId}/projects`)).body.data[0].id;
    const employee = (await alice.get(`/api/v1/orgs/${orgId}/projects/${projectId}/employees`)).body.data[0];
    const other = (await bob.post("/api/v1/orgs").send({ name: "Bobco", slug: "bobco" })).body.id;
    // Bob's own organization cannot be used to reach Alice's project or employee.
    expect((await bob.get(`/api/v1/orgs/${other}/employees/${employee.id}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/orgs/${other}/projects/${projectId}/employees`)).status).toBe(404);
    expect((await bob.post(`/api/v1/orgs/${other}/projects/${projectId}/employees`).send({ name: "X", title: "Y" })).status).toBe(404);
  });

  it("versions job descriptions and requires an admin to approve them", async () => {
    const projectId = (await alice.get(`/api/v1/orgs/${orgId}/projects`)).body.data[0].id;
    const list = `/api/v1/orgs/${orgId}/projects/${projectId}/job-descriptions`;
    const created = await alice.post(list).send({ title: "Engineer", contentMd: "# Engineer" });
    expect(created.status).toBe(201);
    const url = `/api/v1/orgs/${orgId}/job-descriptions/${created.body.id}`;
    const decide = (id: string, action: string) => `/api/v1/orgs/${orgId}/job-description-versions/${id}/${action}`;
    const first = created.body.latestVersion;
    expect(first).toMatchObject({ version: 1, status: "draft" });
    expect(created.body.currentVersion).toBeNull();

    // Saving while a draft is open edits it instead of adding a version.
    expect((await alice.post(`${url}/versions`).send({ contentMd: "v1 edited" })).body).toMatchObject({ id: first.id, version: 1 });
    expect((await alice.post(decide(first.id, "approve"))).status).toBe(409);
    expect((await alice.post(decide(first.id, "submit"))).body.status).toBe("pending_approval");
    expect((await alice.post(`${url}/versions`).send({ contentMd: "too late" })).status).toBe(409);
    expect((await bob.post(decide(first.id, "approve"))).status).toBe(403);
    expect((await alice.post(decide(first.id, "reject"))).body.status).toBe("draft");
    await alice.post(decide(first.id, "submit"));
    const approved = (await alice.post(decide(first.id, "approve"))).body;
    expect(approved.status).toBe("approved");
    expect(approved.approvedBy).toBeTruthy();

    const second = (await alice.post(`${url}/versions`).send({ contentMd: "v2" })).body;
    expect(second).toMatchObject({ version: 2, status: "draft" });
    expect((await alice.get(url)).body.currentVersion.version).toBe(1);
    await alice.post(`${url}/versions`).send({ contentMd: "# Senior engineer\n\nv2" });
    await alice.post(decide(second.id, "submit"));
    await alice.post(decide(second.id, "approve"));
    expect((await alice.get(url)).body.title).toBe("Senior engineer");
    expect((await alice.get(`${url}/versions`)).body.data.map((v: { status: string }) => v.status)).toEqual(["approved", "superseded"]);
    expect((await alice.get(list)).body.data[0].currentVersion.contentMd).toContain("v2");

    const employee = await alice.post(`/api/v1/orgs/${orgId}/projects/${projectId}/employees`)
      .send({ name: "Mira", title: "Engineer", jobDescriptionId: created.body.id });
    expect(employee.body.jobDescriptionId).toBe(created.body.id);

    // Viewers read only; another organization sees nothing.
    expect((await bob.get(url)).status).toBe(200);
    expect((await bob.post(`${url}/versions`).send({ contentMd: "x" })).status).toBe(403);
    const other = (await bob.post("/api/v1/orgs").send({ name: "Third", slug: "third" })).body.id;
    expect((await bob.get(`/api/v1/orgs/${other}/job-descriptions/${created.body.id}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/orgs/${other}/projects/${projectId}/job-descriptions`)).status).toBe(404);
    expect((await bob.post(`/api/v1/orgs/${other}/job-description-versions/${second.id}/submit`)).status).toBe(404);
    const otherProject = (await bob.post(`/api/v1/orgs/${other}/projects`).send({ name: "P", key: "PP" })).body.id;
    expect((await bob.post(`/api/v1/orgs/${other}/projects/${otherProject}/employees`)
      .send({ name: "X", title: "Y", jobDescriptionId: created.body.id })).status).toBe(400);
  });

  it("manages tasks: numbering, assignment, board order and comments", async () => {
    const projectId = (await alice.get(`/api/v1/orgs/${orgId}/projects`)).body.data[0].id;
    const list = `/api/v1/orgs/${orgId}/projects/${projectId}/tasks`;
    const url = (id: string, action = "") => `/api/v1/orgs/${orgId}/tasks/${id}${action && `/${action}`}`;
    const employees = `/api/v1/orgs/${orgId}/projects/${projectId}/employees`;
    const worker = (await alice.post(employees).send({ name: "Kai", title: "Engineer" })).body;

    const one = (await alice.post(list).send({ title: "One", assigneeEmployeeId: worker.id })).body;
    const two = (await alice.post(list).send({ title: "Two" })).body;
    const three = (await alice.post(list).send({ title: "Three" })).body;
    expect([one.number, two.number, three.number]).toEqual([1, 2, 3]);
    expect(one.status).toBe("backlog");

    const titles = async () => (await alice.get(`${list}?status=todo`)).body.data.map((t: { title: string }) => t.title);
    await alice.post(url(one.id, "move")).send({ status: "todo" });
    await alice.post(url(two.id, "move")).send({ status: "todo" });
    await alice.post(url(three.id, "move")).send({ status: "todo", beforeId: two.id });
    expect(await titles()).toEqual(["One", "Three", "Two"]);
    await alice.post(url(two.id, "move")).send({ status: "todo", beforeId: one.id });
    expect(await titles()).toEqual(["Two", "One", "Three"]);
    expect((await alice.post(url(one.id, "move")).send({ status: "failed" })).status).toBe(400); // set by runs only
    expect((await alice.post(url(one.id, "move")).send({ status: "todo", beforeId: one.id })).status).toBe(400);

    expect((await alice.post(url(two.id, "move")).send({ status: "done" })).body.completedAt).toBeTruthy();
    expect((await alice.post(url(two.id, "move")).send({ status: "todo" })).body.completedAt).toBeNull();
    expect((await alice.patch(url(one.id)).send({ status: "done" })).status).toBe(400);
    expect((await alice.patch(url(one.id)).send({ priority: "high", labels: ["api"] })).body).toMatchObject({ priority: "high", labels: ["api"] });

    // One assignee at a time, and it has to belong here.
    const me = (await alice.get("/api/v1/me")).body.id;
    expect((await alice.patch(url(one.id)).send({ assigneeUserId: me })).status).toBe(400);
    expect((await alice.patch(url(one.id)).send({ assigneeEmployeeId: null, assigneeUserId: me })).status).toBe(200);
    expect((await alice.patch(url(one.id)).send({ assigneeUserId: null, assigneeEmployeeId: worker.id })).status).toBe(200);

    await alice.post(`/api/v1/orgs/${orgId}/employees/${worker.id}/submit-for-approval`);
    await alice.post(`/api/v1/orgs/${orgId}/employees/${worker.id}/hire`);
    await alice.post(`/api/v1/orgs/${orgId}/employees/${worker.id}/fire`);
    expect((await alice.get(url(one.id))).body.assigneeEmployeeId).toBeNull();
    expect((await alice.patch(url(one.id)).send({ assigneeEmployeeId: worker.id })).status).toBe(400);

    expect((await alice.post(url(one.id, "comments")).send({ bodyMd: "Looks good" })).status).toBe(201);
    expect((await alice.get(url(one.id, "comments"))).body.data).toHaveLength(1);

    // Viewers read only; another organization sees nothing.
    expect((await bob.get(list)).status).toBe(200);
    expect((await bob.post(list).send({ title: "No" })).status).toBe(403);
    expect((await bob.delete(url(one.id))).status).toBe(403);
    const other = (await bob.post("/api/v1/orgs").send({ name: "Fourth", slug: "fourth" })).body.id;
    expect((await bob.get(`/api/v1/orgs/${other}/tasks/${one.id}`)).status).toBe(404);
    expect((await bob.get(`/api/v1/orgs/${other}/projects/${projectId}/tasks`)).status).toBe(404);
    expect((await bob.get(`/api/v1/orgs/${other}/tasks/${one.id}/comments`)).status).toBe(404);

    expect((await alice.delete(url(three.id))).status).toBe(204);
    expect((await alice.post(list).send({ title: "Four" })).body.number).toBe(4);
  });

  it("validates input, reports duplicates, and rejects foreign origins", async () => {
    expect((await alice.post("/api/v1/orgs").send({ name: "", slug: "Bad Slug" })).status).toBe(400);
    expect((await alice.post("/api/v1/orgs").send({ name: "Other", slug: "ACME" })).status).toBe(409);
    expect((await alice.post(`/api/v1/orgs/${orgId}/projects`).send({ name: "Again", key: "NS" })).status).toBe(409);
    expect((await alice.post("/api/v1/orgs").set("origin", "https://elsewhere.example").send({ name: "E", slug: "e" })).status).toBe(403);
  });
});
