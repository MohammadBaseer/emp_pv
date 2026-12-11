// Search by meaning through runs and chat, as the restricted database account.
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
import { fakeEmbedder } from "./fake-embedder.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Done", inputTokens: 1, outputTokens: 1 }));
const fake = fakeEmbedder();
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, embedder: fake.embedder });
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

const filler = (word: string, count: number) => `${word} `.repeat(count).trim();
const long = (fact: string) => `${filler("padding", 120)}\n\n`.repeat(8) + `${fact}\n\n` + `${filler("padding", 120)}\n\n`.repeat(8);
const rows = async (sql: string) => {
  // Counting needs more than one organization's view, so this looks as the owner of the database.
  await client.exec("RESET ROLE");
  try {
    return (await client.query<{ n: number }>(sql)).rows[0].n;
  } finally {
    await client.exec("SET ROLE uswah_app");
  }
};

describe("search by meaning", () => {
  it("finds documents and notes that say it in other words, keeps the vectors, and never fails a run", async () => {
    const alice = request.agent(app);
    const eve = request.agent(app);
    for (const [agent, name] of [[alice, "alice"], [eve, "eve"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id, autonomy: "suggest" })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);

    const add = async (title: string, content: string) => (await alice.post(`${org}/projects/${project}/documents`).send({ title, content }).expect(201)).body;
    const handbook = await add("Handbook", long("Customers can be reimbursed in full within 30 days."));
    await add("Hiring", long("Interviews have three rounds and a take-home test."));
    await add("Offices", long("The Berlin office is closed on public holidays."));

    const run = async (title: string) => {
      const before = generate.mock.calls.length;
      const task = (await alice.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee.id })).body;
      const started = (await alice.post(`${org}/tasks/${task.id}/runs`).expect(202)).body;
      await vi.waitFor(() => expect(generate.mock.calls.length).toBeGreaterThan(before));
      await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${task.id}`)).body.status).not.toBe("in_progress"));
      return { started, prompt: generate.mock.calls[before][0].prompt };
    };

    // No word in common with the passage, yet it is found; the vectors are made once, for every passage.
    const first = await run("How do I get my money back?");
    expect(first.prompt).toContain("reimbursed in full within 30 days");
    expect(first.started.meaning).toBe(true);
    expect(first.started.documents).toEqual(["Handbook (parts)"]);
    const made = fake.calls.filter((c) => c.kind === "document").reduce((total, c) => total + c.count, 0);
    expect(made).toBeGreaterThan(30);
    expect(fake.calls.filter((c) => c.kind === "query")).toHaveLength(1);
    expect(await rows("select count(*)::int as n from search_embeddings where document_id is not null")).toBe(3);

    // A second question uses what is stored: only the question is turned into a vector.
    fake.calls.length = 0;
    const second = await run("When is the Berlin office closed for a holiday?");
    expect(second.prompt).toContain("Berlin office is closed");
    expect(fake.calls).toEqual([{ kind: "query", count: 1 }]);

    // Editing a document makes its vectors again, and only its own.
    await alice.patch(`${org}/documents/${handbook.id}`).send({ content: long("Repayment is possible within 14 days.") }).expect(200);
    fake.calls.length = 0;
    const third = await run("Can I get a refund?");
    expect(third.prompt).toContain("Repayment is possible within 14 days");
    expect(third.prompt).not.toContain("reimbursed in full");
    expect(fake.calls.filter((c) => c.kind === "document")).toHaveLength(1);

    // Nothing of it is shown by the API, and another organization reaches none of it.
    expect(JSON.stringify((await alice.get(`${org}/documents/${handbook.id}`).expect(200)).body)).not.toContain("vectors");
    await eve.get(`${other}/documents/${handbook.id}`).expect(404);
    await eve.get(`${org}/projects/${project}/documents`).expect(404);

    // Deleting a document deletes its vectors.
    await alice.delete(`${org}/documents/${handbook.id}`).expect(204);
    expect(await rows("select count(*)::int as n from search_embeddings where document_id is not null")).toBe(2);

    // Notes: when there are many, the one that means the same is given, with the pinned ones.
    const list = `${org}/employees/${employee.id}/memories`;
    const pad = " padding".repeat(30);
    for (let i = 0; i < 20; i++) await alice.post(list).send({ content: `Generic note ${i}.${pad}` }).expect(201);
    await alice.post(list).send({ content: `Bills go out on the last Friday of the month.${pad}` }).expect(201);
    const pinned = (await alice.post(list).send({ content: `Always sign off with the team name.${pad}` })).body;
    await alice.patch(`${org}/memories/${pinned.id}`).send({ pinned: true }).expect(200);
    const notes = await run("When do we send invoices?");
    expect(notes.prompt).toContain("Bills go out on the last Friday");
    expect(notes.prompt).toContain("Always sign off");
    expect(notes.started.notes).toMatchObject({ total: 22 });
    expect(await rows("select count(*)::int as n from search_embeddings where memory_id is not null")).toBe(21);
    // Deleting the employee's note deletes its vectors too.
    const all = (await alice.get(list)).body.data as { id: string; content: string }[];
    await alice.delete(`${org}/memories/${all.find((m) => m.content.startsWith("Bills"))!.id}`).expect(204);
    expect(await rows("select count(*)::int as n from search_embeddings where memory_id is not null")).toBe(20);

    // Chat uses it too.
    generate.mockClear();
    await alice.post(`${org}/employees/${employee.id}/chat`).send({ message: "Do we get time off when the local site shuts?" }).expect(201);
    expect(generate.mock.calls[0][0].prompt).toContain("Berlin office is closed on public holidays");

    // If the embedding service is down, the run goes on with words only.
    fake.state.failing = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = await run("Tell me about the interview rounds");
    log.mockRestore();
    fake.state.failing = false;
    expect(down.started.meaning).toBe(false);
    expect(down.prompt).toContain("three rounds");
  });
});
