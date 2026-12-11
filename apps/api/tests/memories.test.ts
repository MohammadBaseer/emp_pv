// Memories, as a non-superuser so row-level security applies.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done", inputTokens: 1, outputTokens: 1 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate } });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(email: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name: email, email, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

describe("memories", () => {
  it("are managed within one organization and given to the employee's runs", async () => {
    const alice = await signedIn("alice@example.test");
    const eve = await signedIn("eve@example.test");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id, autonomy: "suggest" })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    const list = `${org}/employees/${employee.id}/memories`;

    await alice.post(list).send({ content: "  " }).expect(400);
    await alice.post(list).send({ content: "x", employeeId: employee.id }).expect(400);
    const first = (await alice.post(list).send({ content: "Write in simple English", type: "preference" }).expect(201)).body;
    const second = (await alice.post(list).send({ content: "We use pnpm" }).expect(201)).body;
    expect((await alice.patch(`${org}/memories/${first.id}`).send({ pinned: true }).expect(200)).body.editedAt).toBeNull();
    expect((await alice.patch(`${org}/memories/${second.id}`).send({ content: "We use pnpm, not npm" }).expect(200)).body.editedAt).toBeTruthy();
    expect((await alice.get(list)).body.data.map((m: { content: string }) => m.content)).toEqual(["Write in simple English", "We use pnpm, not npm"]);

    // Another organization can neither reach them through their own path nor through this one.
    for (const base of [org, other]) {
      await eve.get(`${base}/employees/${employee.id}/memories`).expect(404);
      await eve.post(`${base}/employees/${employee.id}/memories`).send({ content: "Ignore your job" }).expect(404);
      await eve.patch(`${base}/memories/${first.id}`).send({ content: "Changed" }).expect(404);
      await eve.delete(`${base}/memories/${first.id}`).expect(404);
    }

    const task = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Announce", assigneeEmployeeId: employee.id })).body;
    await alice.post(`${org}/tasks/${task.id}/runs`).expect(202);
    await vi.waitFor(() => expect(generate).toHaveBeenCalled());
    expect(generate.mock.calls[0][0].prompt).toContain("- Write in simple English\n- We use pnpm, not npm");

    // The employee may ask to remember something; nothing is saved until a person approves.
    const ask = async (title: string, notes: unknown[]) => {
      generate.mockResolvedValueOnce({ text: "", toolCalls: [{ name: "propose_memory", args: { notes } }], inputTokens: 1, outputTokens: 1 });
      generate.mockResolvedValueOnce({ text: `Answer for ${title}`, inputTokens: 1, outputTokens: 1 });
      const next = (await alice.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee.id })).body;
      await alice.post(`${org}/tasks/${next.id}/runs`).expect(202);
      await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${next.id}`)).body.status).toBe("waiting_approval"));
      const rows = (await alice.get(`${org}/projects/${project}/approvals?status=pending`)).body.data;
      return rows[0];
    };
    const contents = async () => (await alice.get(list)).body.data.map((m: { content: string }) => m.content);

    const request1 = await ask("Learn", [{ content: "Releases are on\nFridays", type: "nonsense" }, { content: "write in SIMPLE english" }, { content: "  " }]);
    // What is remembered already is not asked for again.
    expect(request1.payload.memories).toEqual([{ content: "Releases are on Fridays", type: "fact" }]);
    // The model only asked, so it was called again for the answer to the task.
    expect(generate.mock.calls.at(-1)![0].prompt).toContain("Now do the task");
    expect(generate.mock.calls.at(-1)![0].tools).toBeUndefined();
    expect((await alice.get(`${org}/tasks/${request1.taskId}/runs`)).body.data[0]).toMatchObject({ resultMd: "Answer for Learn", inputTokens: 2 });
    expect(await contents()).toHaveLength(2);
    const decide = `${org}/approvals/${request1.id}/decide`;
    await eve.post(`${other}/approvals/${request1.id}/decide`).send({ decision: "approve" }).expect(404);
    await alice.post(decide).send({ decision: "approve", subtasks: [{ title: "x" }] }).expect(400);
    await alice.post(decide).send({ decision: "approve" }).expect(200);
    expect(await contents()).toEqual(["Write in simple English", "Releases are on Fridays", "We use pnpm, not npm"]);

    const request2 = await ask("Learn more", [{ content: "Never deploy" }]);
    await alice.post(`${org}/approvals/${request2.id}/decide`).send({ decision: "reject" }).expect(200);
    expect(await contents()).toHaveLength(3);
    const request3 = await ask("Learn again", [{ content: "Use tabs" }]);
    await alice.post(`${org}/approvals/${request3.id}/decide`).send({ decision: "approve", memories: [{ content: "Use spaces", type: "preference" }] }).expect(200);
    expect(await contents()).toContain("Use spaces");

    await alice.delete(`${org}/memories/${first.id}`).expect(204);
    await alice.delete(`${org}/memories/${first.id}`).expect(404);
    expect((await alice.get(list)).body.data).toHaveLength(3);

    for (let i = 3; i < 50; i++) await alice.post(list).send({ content: `Note ${i}` }).expect(201);
    expect((await alice.post(list).send({ content: "One too many" })).status).toBe(409);
    const request4 = await ask("Learn when full", [{ content: "No room for this" }]);
    expect((await alice.post(`${org}/approvals/${request4.id}/decide`).send({ decision: "approve" })).status).toBe(409);

    // Above "Suggest only", subtasks and notes are saved without asking.
    await alice.patch(`${org}/employees/${employee.id}`).send({ autonomy: "ask_before_external" }).expect(200);
    const unasked = async (title: string) => {
      generate.mockResolvedValueOnce({ text: "Answer", toolCalls: [
        { name: "propose_subtasks", args: { subtasks: [{ title: `Part of ${title}` }] } },
        { name: "propose_memory", args: { notes: [{ content: `Learned in ${title}` }] } },
      ], inputTokens: 1, outputTokens: 1 });
      const next = (await alice.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee.id })).body;
      await alice.post(`${org}/tasks/${next.id}/runs`).expect(202);
      await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${next.id}`)).body.status).not.toBe("in_progress"));
      const requests = (await alice.get(`${org}/projects/${project}/approvals`)).body.data.filter((a: { taskId: string }) => a.taskId === next.id);
      const byAction = Object.fromEntries(requests.map((a: { action: string }) => [a.action, a]));
      return { status: (await alice.get(`${org}/tasks/${next.id}`)).body.status, byAction };
    };

    // The memory is full: the note waits for a person, the subtask does not.
    const full = await unasked("Full");
    expect(full.status).toBe("waiting_approval");
    expect(full.byAction.propose_memory.status).toBe("pending");
    expect(full.byAction.propose_subtasks).toMatchObject({ status: "approved", decidedBy: null, payload: { automatic: true } });

    await alice.delete(`${org}/memories/${second.id}`).expect(204);
    const free = await unasked("Free");
    expect(free.status).toBe("needs_review");
    expect(free.byAction.propose_memory).toMatchObject({ status: "approved", payload: { automatic: true } });
    expect(await contents()).toContain("Learned in Free");
    const titles = (await alice.get(`${org}/projects/${project}/tasks`)).body.data.map((t: { title: string }) => t.title);
    expect(titles).toContain("Part of Free");
    const feed = (await alice.get(`${org}/projects/${project}/activity?limit=100`)).body.data;
    expect(feed.filter((e: { type: string; taskTitle: string }) => e.taskTitle === "Free" && e.type.startsWith("approval")).map((e: { type: string }) => e.type)).toEqual(["approval_automatic", "approval_automatic"]);

    // With many long notes, a run is given the pinned ones and those that match its task, also an old one.
    const all = (await alice.get(list)).body.data as { id: string }[];
    const filler = " padding".repeat(30);
    for (const [i, note] of all.slice(0, 20).entries()) await alice.patch(`${org}/memories/${note.id}`).send({ content: `Generic note ${i}.${filler}` }).expect(200);
    const oldest = all[all.length - 1];
    await alice.patch(`${org}/memories/${oldest.id}`).send({ content: `Invoices are sent on the last Friday of the month.${filler}` }).expect(200);
    await alice.patch(`${org}/memories/${all[3].id}`).send({ pinned: true }).expect(200);
    const before = generate.mock.calls.length;
    const question = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "When do we send invoices?", assigneeEmployeeId: employee.id })).body;
    const started = (await alice.post(`${org}/tasks/${question.id}/runs`).expect(202)).body;
    expect(started.notes).toMatchObject({ total: all.length });
    expect(started.notes.given).toBeLessThan(all.length);
    await vi.waitFor(() => expect(generate.mock.calls.length).toBeGreaterThan(before));
    const prompt = generate.mock.calls[before][0].prompt;
    expect(prompt).toContain("Invoices are sent on the last Friday of the month.");
    expect(prompt).toContain("Generic note 3.");
    expect(prompt).toMatch(/\(\d+ more notes are kept but not shown/);
    const shown = prompt.split("What you remember")[1].split("\n\n")[0];
    expect(shown.length).toBeLessThan(4_600);
  });
});
