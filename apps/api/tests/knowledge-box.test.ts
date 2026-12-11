// The search box on the Knowledge page: which documents match, what is shown of them, and who may search.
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
import { searchDocuments, snippet } from "../src/services/knowledge-search.service.js";

describe("searching documents", () => {
  const docs = [
    { title: "Handbook", content: `Welcome.\n\nCustomers can ask for a refund within 30 days.\n\n${"Padding sentence. ".repeat(40)}` },
    { title: "Hiring", content: "Interviews have three rounds and a take-home test." },
    { title: "Refunds", content: "See the handbook." },
  ];

  it("finds the best passage of each document, best first, and matches endings and titles", () => {
    const { hits, terms } = searchDocuments(docs, "refunds");
    expect(terms).toEqual(["refund"]);
    expect(hits.map((h) => docs[h.doc].title)).toEqual(["Refunds", "Handbook"]);
    expect(hits[1].snippet).toContain("refund within 30 days");
    expect(searchDocuments(docs, "interview rounds").hits.map((h) => docs[h.doc].title)).toEqual(["Hiring"]);
  });

  it("finds nothing for words that are not there, or for words that carry no meaning", () => {
    expect(searchDocuments(docs, "weather forecast").hits).toEqual([]);
    expect(searchDocuments(docs, "the of and").hits).toEqual([]);
    expect(searchDocuments([], "refund").hits).toEqual([]);
  });

  it("shows a short piece around the match, cut at words", () => {
    const text = `${"alpha beta gamma delta ".repeat(30)}the refund rule is here ${"omega sigma ".repeat(40)}`;
    const shown = snippet(text, ["refund"]);
    expect(shown).toContain("refund rule");
    expect(shown.length).toBeLessThanOrEqual(264);
    expect(shown.startsWith("…") && shown.endsWith("…")).toBe(true);
    expect(snippet("Short text.", ["short"])).toBe("Short text.");
  });
});

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate: async () => ({ text: "Done", inputTokens: 1, outputTokens: 1 }) } });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

async function signedIn(name: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
  return agent;
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

describe("the search route", () => {
  it("searches one project's documents, for anyone who may read them", async () => {
    const alice = await signedIn("alice");
    const eve = await signedIn("eve");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const second = (await alice.post(`${org}/projects`).send({ name: "Q", key: "QQ" })).body.id;
    const handbook = (await alice.post(`${org}/projects/${project}/documents`).send({ title: "Handbook", content: "Refunds take 5 days." }).expect(201)).body;
    await alice.post(`${org}/projects/${project}/documents`).send({ title: "Hiring", content: "Three interview rounds." }).expect(201);
    await alice.post(`${org}/projects/${second}/documents`).send({ title: "Secret", content: "Refunds are secret here." }).expect(201);

    const search = `${org}/projects/${project}/documents/search`;
    const found = (await alice.get(search).query({ q: "refund" }).expect(200)).body;
    expect(found.data).toEqual([{ id: handbook.id, title: "Handbook", snippet: "Refunds take 5 days." }]);
    expect(found.terms).toEqual(["refund"]);
    expect((await alice.get(search).query({ q: "unicorn" }).expect(200)).body.data).toEqual([]);

    // A question is needed, and no more than that.
    await alice.get(search).expect(400);
    await alice.get(search).query({ q: "   " }).expect(400);
    await alice.get(search).query({ q: "x".repeat(201) }).expect(400);
    await alice.get(search).query({ q: "refund", extra: "1" }).expect(400);
    await alice.get(`${org}/projects/not-an-id/documents/search`).query({ q: "refund" }).expect(404);

    // Another organization reaches nothing, through its own path or this one.
    for (const base of [org, other]) await eve.get(`${base}/projects/${project}/documents/search`).query({ q: "refund" }).expect(404);
    await request(app).get(search).query({ q: "refund" }).expect(401);
  });
});
