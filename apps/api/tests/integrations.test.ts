// Integration Tools: the catalog view, per-employee access (off, read, write), and that another organization sees nothing.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { schema, withOrg } from "@uswah/db";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import { allowedCapabilities, approverFor, catalog, providerInfo } from "../src/integrations/catalog.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", dailyRunLimit: 100 });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

describe("the catalog", () => {
  it("gives read to everyone with access, and writes only at level write; destructive ones go to an admin", () => {
    const read = allowedCapabilities("gmail", "read").map((c) => c.id);
    expect(read).toContain("gmail.read");
    expect(read).not.toContain("gmail.send");
    expect(allowedCapabilities("gmail", "write").map((c) => c.id)).toContain("gmail.send");
    expect(allowedCapabilities("drive", "write").map((c) => c.id)).toContain("drive.delete");
    expect(allowedCapabilities("drive", "write", ["drive.delete"]).map((c) => c.id)).not.toContain("drive.delete");
    expect(allowedCapabilities("gmail", undefined)).toEqual([]);
    const destructive = providerInfo("github")!.capabilities.find((c) => c.id === "code.merge")!;
    expect(approverFor(destructive)).toBe("admin");
    expect(approverFor(providerInfo("github")!.capabilities.find((c) => c.id === "code.write")!)).toBe("member");
  });

  it("has unique capability ids per service and lists every provider once", () => {
    expect(new Set(catalog.map((p) => p.id)).size).toBe(catalog.length);
    for (const p of catalog) expect(new Set(p.capabilities.map((c) => c.id)).size).toBe(p.capabilities.length);
  });
});

describe("integration routes", () => {
  it("lists services, sets and removes access, and keeps other organizations out", async () => {
    const password = randomBytes(12).toString("hex");
    const alice = request.agent(app);
    await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: "alice@example.test", password }).expect(200);
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id as string;
    const org = `/api/v1/orgs/${orgId}`;
    const projectId = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id as string;
    const jd = (await alice.post(`${org}/projects/${projectId}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employeeId = (await alice.post(`${org}/projects/${projectId}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body.id as string;
    const base = `${org}/projects/${projectId}/integrations`;

    // Nothing is connected yet: every service is listed, none has a connection, and access cannot be given.
    const first = (await alice.get(base).expect(200)).body;
    expect(first.providers.map((p: { id: string }) => p.id)).toEqual(catalog.map((p) => p.id));
    expect(first.providers.every((p: { connection: unknown }) => p.connection === null)).toBe(true);
    expect(JSON.stringify(first)).not.toMatch(/credential/i);
    await alice.put(`${base}/gmail/access/${employeeId}`).send({ level: "read" }).expect(409);

    await withOrg(db, orgId, (tx) => tx.insert(schema.integrations).values({ projectId, provider: "gmail", organizationId: orgId, accountLabel: "team@example.test", credentialEncrypted: "sealed", scopes: ["gmail"] }));

    // Access is set, shown, changed and removed; unknown limits, levels and services are refused.
    await alice.put(`${base}/gmail/access/${employeeId}`).send({ level: "read", scope: { gmailQuery: "label:support" } }).expect(200);
    await alice.put(`${base}/gmail/access/${employeeId}`).send({ level: "write" }).expect(200);
    const listed = (await alice.get(base).expect(200)).body;
    expect(listed.access).toEqual([{ employeeId, provider: "gmail", level: "write", scope: { gmailQuery: "label:support" } }]);
    expect(listed.providers.find((p: { id: string }) => p.id === "gmail").connection).toMatchObject({ accountLabel: "team@example.test", status: "connected" });
    await alice.put(`${base}/gmail/access/${employeeId}`).send({ level: "read", scope: { nope: 1 } }).expect(400);
    await alice.put(`${base}/gmail/access/${employeeId}`).send({ level: "admin" }).expect(400);
    await alice.put(`${base}/nothing/access/${employeeId}`).send({ level: "read" }).expect(404);
    // GitHub, Slack, Linear and Notion set access through their own routes, which check more.
    for (const other of ["github", "slack", "linear", "notion"]) await alice.put(`${base}/${other}/access/${employeeId}`).send({ level: "write" }).expect(400);
    await alice.delete(`${base}/gmail/access/${employeeId}`).expect(204);
    expect((await alice.get(base)).body.access).toEqual([]);

    // Someone from another organization cannot see or change any of it.
    const bob = request.agent(app);
    await bob.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "bob", email: "bob@example.test", password }).expect(200);
    await bob.post("/api/v1/orgs").send({ name: "B", slug: "b" });
    expect([403, 404]).toContain((await bob.get(base)).status);
    expect([403, 404]).toContain((await bob.put(`${base}/gmail/access/${employeeId}`).send({ level: "write" })).status);
  });
});
