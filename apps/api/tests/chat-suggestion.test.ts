// Chat can suggest a task but never creates one: the suggestion is saved with the reply and a person decides.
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
const generate = vi.fn<Llm["generate"]>(async () => ({ text: "Sure.", inputTokens: 1, outputTokens: 1 }));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 100 });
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

describe("task suggestions in chat", () => {
  it("saves a suggestion with the reply, creates nothing, and ignores unusable calls", async () => {
    const alice = request.agent(app);
    await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: "alice@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body.id;
    await alice.post(`${org}/employees/${employee}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee}/hire`);
    const chat = `${org}/employees/${employee}/chat`;

    // Only the suggestion tool is offered, and the prompt says nobody creates a task from here.
    generate.mockResolvedValueOnce({ text: "", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "suggest_task", args: { title: "  Write the launch post  ", description: "Short and friendly" } }] });
    const first = await alice.post(chat).send({ message: "Please write the launch post" }).expect(201);
    expect(generate.mock.calls[0]![0].tools?.map((t) => t.name)).toEqual(["suggest_task"]);
    expect(first.body.data[1]).toMatchObject({ sender: "employee", content: "I suggest this task.", suggestion: { title: "Write the launch post", description: "Short and friendly" } });
    expect(first.body.data[0].suggestion).toBeNull();

    // Nothing was created, and the suggestion is still there after a reload.
    expect((await alice.get(`${org}/projects/${project}/tasks`)).body.data).toHaveLength(0);
    expect((await alice.get(chat)).body.data[1].suggestion.title).toBe("Write the launch post");

    // The text of the answer stays; other tools and empty titles are ignored; long text is cut.
    generate.mockResolvedValueOnce({ text: "Here is my plan.", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "x" }] } }, { name: "suggest_task", args: { title: "   ", description: "no title" } }] });
    const second = await alice.post(chat).send({ message: "And now?" }).expect(201);
    expect(second.body.data[1]).toMatchObject({ content: "Here is my plan.", suggestion: null });
    generate.mockResolvedValueOnce({ text: "Long.", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "suggest_task", args: { title: "t".repeat(500), description: "d".repeat(9_000) } }] });
    const third = await alice.post(chat).send({ message: "Again" }).expect(201);
    expect(third.body.data[1].suggestion.title).toHaveLength(200);
    expect(third.body.data[1].suggestion.description).toHaveLength(5_000);
    expect((await alice.get(`${org}/projects/${project}/tasks`)).body.data).toHaveLength(0);

    // Archived conversations keep their suggestions; another organization sees nothing.
    await alice.post(`${chat}/archive`).expect(200);
    expect((await alice.get(`${chat}/archive`)).body.data[0].messages.some((m: { suggestion: unknown }) => m.suggestion)).toBe(true);
    const eve = request.agent(app);
    await eve.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "eve", email: "eve@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" });
    expect((await eve.get(chat)).status).toBe(404);
  });
});
