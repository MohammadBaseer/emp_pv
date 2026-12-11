// Streaming chat: `?stream=1` answers with server-sent events; refusals before the answer starts are plain JSON.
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
const whole = { text: "Hello there", inputTokens: 5, outputTokens: 7 };
const generate = vi.fn<Llm["generate"]>(async () => whole);
const stream = vi.fn<NonNullable<Llm["stream"]>>(async (_input, onText) => {
  onText("Hello ");
  onText("there");
  return whole;
});
const llm: Llm = { model: "fake", generate, stream };
const streaming = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm, dailyRunLimit: 50 });
const plain = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate }, dailyRunLimit: 50 });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

type Event = { event: string; data: { text?: string; message?: string; data?: { sender: string; content: string }[] } };
/** The events of a server-sent-events body, in order. */
const events = (text: string): Event[] => text.split("\n\n").filter(Boolean).map((block) => {
  const lines = block.split("\n");
  return { event: lines[0]!.replace("event: ", ""), data: JSON.parse(lines[1]!.replace("data: ", "")) };
});
const readText = (res: { on: (e: string, cb: (c?: Buffer) => void) => void }, done: (error: Error | null, body: string) => void) => {
  let body = "";
  res.on("data", (chunk) => { body += chunk!.toString(); });
  res.on("end", () => done(null, body));
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

describe("streaming chat", () => {
  it("sends the answer in pieces, then the saved messages, and counts like a normal reply", async () => {
    const alice = request.agent(streaming);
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

    // Refused before anything is sent: ordinary JSON, as without streaming.
    expect((await alice.post(`${chat}?stream=1`).send({ message: "  " })).status).toBe(400);

    const res = await alice.post(`${chat}?stream=1`).send({ message: "Hi Mira" }).buffer(true).parse(readText);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.headers["cache-control"]).toContain("no-transform");
    const got = events(res.body as unknown as string);
    expect(got.map((e) => e.event)).toEqual(["delta", "delta", "done"]);
    expect(got.slice(0, 2).map((e) => e.data.text)).toEqual(["Hello ", "there"]);
    expect(got[2]!.data.data!.map((m) => [m.sender, m.content])).toEqual([["user", "Hi Mira"], ["employee", "Hello there"]]);
    expect((await alice.get(chat)).body.data).toHaveLength(2);
    expect((await alice.get(`${org}/projects/${project}/usage`)).body.employees[0]).toMatchObject({ runs: 1 });

    // A failure mid-way says so in the stream, and saves nothing.
    stream.mockRejectedValueOnce(new Error("The model is busy"));
    const failed = await alice.post(`${chat}?stream=1`).send({ message: "Again" }).buffer(true).parse(readText);
    expect(events(failed.body as unknown as string)).toEqual([{ event: "error", data: { message: "The model is busy" } }]);
    expect((await alice.get(chat)).body.data).toHaveLength(2);

    // Without `stream`, the same route still answers with JSON.
    expect((await alice.post(chat).send({ message: "Plain" })).status).toBe(201);
  });

  it("falls back to one piece when the provider cannot stream", async () => {
    const bob = request.agent(plain);
    await bob.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "bob", email: "bob@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    const org = `/api/v1/orgs/${(await bob.post("/api/v1/orgs").send({ name: "B", slug: "b" })).body.id}`;
    const project = (await bob.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await bob.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await bob.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await bob.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await bob.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body.id;
    await bob.post(`${org}/employees/${employee}/submit-for-approval`);
    await bob.post(`${org}/employees/${employee}/hire`);
    const res = await bob.post(`${org}/employees/${employee}/chat?stream=1`).send({ message: "Hi" }).buffer(true).parse(readText);
    expect(events(res.body as unknown as string).map((e) => e.event)).toEqual(["delta", "done"]);

    // Another organization cannot stream into this chat.
    const eve = request.agent(plain);
    await eve.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "eve", email: "eve@example.test", password: randomBytes(12).toString("hex") }).expect(200);
    await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" });
    expect((await eve.post(`${org}/employees/${employee}/chat?stream=1`).send({ message: "Hi" })).status).toBe(404);
  });
});
