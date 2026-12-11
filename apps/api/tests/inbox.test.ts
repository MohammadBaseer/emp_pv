// The bell: items for approvals waiting or expired and for runs that end, private to each person and organization,
// with no mail server involved.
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
import { DAY_MS } from "../src/config/approval-timing.js";
import { createAuth } from "../src/config/auth.js";
import type { Llm } from "../src/config/llm.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const asks = { text: "Done", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "A part" }] } }] };
const generate = vi.fn<Llm["generate"]>(async () => asks);
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate } });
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
async function addMember(orgId: string, agent: ReturnType<typeof request.agent>, role: string) {
  const id = (await agent.get("/api/v1/me")).body.id;
  await client.exec("RESET ROLE");
  await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, $3)", [orgId, id, role]);
  await client.exec("SET ROLE uswah_app");
}
type Item = { id: string; kind: string; title: string; body: string; link: string; read: boolean };
const inbox = async (agent: ReturnType<typeof request.agent>, org: string) => (await agent.get(`${org}/me/inbox`).expect(200)).body as { data: Item[]; unread: number };

describe("inbox", () => {
  it("tells the right people about approvals, finished runs and failures, and keeps each person's own", async () => {
    const alice = await signedIn("alice");
    const bob = await signedIn("bob");
    const eve = await signedIn("eve");
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const eveOrg = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    await addMember(orgId, bob, "viewer");
    const project = (await alice.post(`${org}/projects`).send({ name: "Launch", key: "LA" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Planner", jobDescriptionId: jd.id, autonomy: "suggest" })).body.id;
    await alice.post(`${org}/employees/${employee}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee}/hire`).expect(200);
    const task = async (title: string) => (await alice.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee })).body.id as string;
    expect((await inbox(alice, org))).toEqual({ data: [], unread: 0 });

    // A run that asks for approval: the owner hears of it, a viewer does not.
    const first = await task("Plan the launch");
    await alice.post(`${org}/tasks/${first}/runs`).expect(202);
    await vi.waitFor(async () => expect((await inbox(alice, org)).data).toHaveLength(1));
    const waiting = (await inbox(alice, org));
    expect(waiting.unread).toBe(1);
    expect(waiting.data[0]).toMatchObject({ kind: "approval_waiting", title: "Mira is waiting for your approval", read: false, link: `/p/${project}/approvals` });
    expect(waiting.data[0]!.body).toContain("LA-1: Plan the launch");
    expect((await inbox(bob, org)).data).toEqual([]);

    // A plain answer: the person who started it is told it is ready.
    generate.mockResolvedValueOnce({ text: "All done", inputTokens: 1, outputTokens: 1 });
    const second = await task("Write the notes");
    await alice.post(`${org}/tasks/${second}/runs`).expect(202);
    await vi.waitFor(async () => expect((await inbox(alice, org)).data.map((i) => i.kind)).toContain("run_finished"));
    const finished = (await inbox(alice, org)).data.find((i) => i.kind === "run_finished")!;
    expect(finished.title).toBe("Mira finished LA-2");
    expect(finished.link).toBe(`/p/${project}/kanban?task=${second}`);

    // A failed run says why.
    generate.mockRejectedValueOnce(new Error("The model refused"));
    const third = await task("Doomed");
    await alice.post(`${org}/tasks/${third}/runs`).expect(202);
    await vi.waitFor(async () => expect((await inbox(alice, org)).data.map((i) => i.kind)).toContain("run_failed"));
    expect((await inbox(alice, org)).data.find((i) => i.kind === "run_failed")!.body).toContain("The model refused");

    // An approval nobody decides expires: the owner hears of that too.
    await app.locals.worker.sweep(new Date(Date.now() + 8 * DAY_MS));
    await vi.waitFor(async () => expect((await inbox(alice, org)).data.map((i) => i.kind)).toContain("approval_expired"));

    // Reading: some, then all. Only the person's own items change.
    const all = await inbox(alice, org);
    expect(all.unread).toBe(all.data.length);
    await alice.post(`${org}/me/inbox/read`).send({ ids: [all.data[0]!.id] }).expect(204);
    expect((await inbox(alice, org)).unread).toBe(all.data.length - 1);
    await alice.post(`${org}/me/inbox/read`).send({ ids: ["not-an-id"] }).expect(400);
    await bob.post(`${org}/me/inbox/read`).send({ ids: all.data.map((i) => i.id) }).expect(204);
    expect((await inbox(alice, org)).unread).toBe(all.data.length - 1);
    await alice.post(`${org}/me/inbox/read`).send({}).expect(204);
    expect(await inbox(alice, org)).toMatchObject({ unread: 0 });

    // Another organization sees none of it, and cannot read this one's.
    expect((await inbox(eve, eveOrg)).data).toEqual([]);
    await eve.get(`${org}/me/inbox`).expect(404);
    await eve.post(`${org}/me/inbox/read`).send({}).expect(404);
  });
});
