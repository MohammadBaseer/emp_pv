// The email about a waiting approval, as the restricted database account.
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
import { emailApprovers } from "../src/services/approval-email.service.js";
import { createAuth } from "../src/config/auth.js";
import type { Llm } from "../src/config/llm.js";
import type { Mailer } from "../src/config/mailer.js";
import { createToolRegistry } from "../src/tools/registry.js";
import type { AgentTool } from "../src/tools/types.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const generate = vi.fn<Llm["generate"]>(async () => ({
  text: "Done", inputTokens: 1, outputTokens: 1,
  toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Secret plan" }] } }],
}));
const send = vi.fn<Mailer>(async () => {});
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, mailer: send, webOrigin: "http://web.test" });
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

async function signedIn(name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}

describe("approval email", () => {
  it("goes to those who can decide, in that organization only", async () => {
    const owner = await signedIn("owner");
    for (const name of ["admin", "member", "viewer", "gone", "eve"]) await signedIn(name);
    const orgId = (await owner.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    await client.exec("RESET ROLE");
    for (const [name, role] of [["admin", "admin"], ["member", "member"], ["viewer", "viewer"], ["gone", "admin"]]) {
      await client.query("insert into memberships (organization_id, user_id, role) select $1, id, $2 from users where email = $3", [orgId, role, `${name}@example.test`]);
    }
    await client.query("update users set disabled_at = now() where email = 'gone@example.test'");
    await client.exec("SET ROLE uswah_app");

    const project = (await owner.post(`${org}/projects`).send({ name: "Launch", key: "LA" })).body.id;
    const jd = (await owner.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await owner.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await owner.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await owner.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Planner", jobDescriptionId: jd.id, autonomy: "suggest" })).body.id;
    await owner.post(`${org}/employees/${employee}/submit-for-approval`);
    await owner.post(`${org}/employees/${employee}/hire`).expect(200);
    const run = async (title: string) => {
      const task = (await owner.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee })).body.id;
      return (await owner.post(`${org}/tasks/${task}/runs`).expect(202)).body.id;
    };
    const recipients = () => send.mock.calls.map(([message]) => message.to).sort();

    // A mail server that fails for one person changes nothing for the run or the others.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error("refused"));
    const runId = await run("Release");
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    log.mockRestore();
    expect(recipients()).toEqual(["admin@example.test", "member@example.test", "owner@example.test"]);
    const [message] = send.mock.calls[0];
    expect(message.subject).toBe("Uswah: Mira is waiting for your approval");
    expect(message.text).toContain("Task LA-1: Release");
    expect(message.text).toContain("- Add 1 subtask");
    expect(message.text).toContain(`http://web.test/p/${project}/approvals`);
    expect(message.text).not.toContain("Secret plan");

    // What only an admin or owner decides is not sent to members.
    const registry = createToolRegistry([{ definition: { name: "propose_subtasks" }, approver: "admin" } as AgentTool]);
    send.mockClear();
    await emailApprovers(db, registry, { send, webOrigin: "http://web.test" }, orgId, runId);
    expect(recipients()).toEqual(["admin@example.test", "owner@example.test"]);

    // Each person turns their own emails off, and only their own.
    const choice = `${org}/me/notifications`;
    const member = request.agent(app);
    const joined = await signedIn("quiet");
    expect((await owner.get(choice).expect(200)).body).toEqual({ approvalEmails: true, emailSetUp: true, canDecide: true });
    await owner.put(choice).send({ approvalEmails: "no" }).expect(400);
    await owner.put(choice).send({ approvalEmails: false, userId: "x" }).expect(400);
    // Not a member, so neither readable nor changeable.
    await joined.get(choice).expect(404);
    await joined.put(choice).send({ approvalEmails: false }).expect(404);
    await member.get(choice).expect(401);
    await owner.put(choice).send({ approvalEmails: false }).expect(200);
    expect((await owner.get(choice)).body.approvalEmails).toBe(false);
    send.mockClear();
    await emailApprovers(db, registry, { send, webOrigin: "http://web.test" }, orgId, runId);
    expect(recipients()).toEqual(["admin@example.test"]);

    // Nothing is found from another organization.
    const eve = await signedIn("eve2");
    const other = (await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id;
    send.mockClear();
    await emailApprovers(db, registry, { send, webOrigin: "http://web.test" }, other, runId);
    expect(send).not.toHaveBeenCalled();

    // Nothing waits when the request was saved without asking.
    await owner.patch(`${org}/employees/${employee}`).send({ autonomy: "ask_before_external" }).expect(200);
    await run("Quiet");
    await vi.waitFor(async () => expect((await owner.get(`${org}/projects/${project}/tasks`)).body.data.map((t: { title: string }) => t.title)).toContain("Secret plan"));
    expect(send).not.toHaveBeenCalled();
  });
});
