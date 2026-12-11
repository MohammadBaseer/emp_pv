// What people can see and answer about a run: new email recipients, the steps taken, the employee's check of its own
// answer, and questions it asks.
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
import { GOOGLE_SCOPES } from "../src/models/google-connections.model.js";
import type { Llm } from "../src/config/llm.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const auth = createAuth({ db, secret, baseUrl: origin });
const generate = vi.fn<Llm["generate"]>();

const fakeGoogle: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const answer = (data: object) => new Response(JSON.stringify(data));
  if (url.pathname === "/token") return answer({ refresh_token: "1//pretend", access_token: "pretend", scope: `openid email ${GOOGLE_SCOPES.gmail.join(" ")}` });
  if (url.host === "openidconnect.googleapis.com") return answer({ email: "ops@acme.test" });
  if (url.pathname.endsWith("/profile")) return answer({ emailAddress: "ops@acme.test" });
  if (url.pathname.endsWith("/messages/send")) return answer({ id: "m1", threadId: "t1" });
  return answer({ messages: [] });
};
const app = createApp({
  auth, db, allowedOrigins: [origin], signupMode: "open", secret, selfCheck: true,
  llm: { model: "fake", generate }, oauthApps: { google: { clientId: "id.apps.test", clientSecret: "pretend" } }, googleFetch: fakeGoogle,
});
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

type Reply = Awaited<ReturnType<Llm["generate"]>>;
const reply = (text: string, toolCalls?: Reply["toolCalls"]): Reply => ({ text, toolCalls, inputTokens: 1, outputTokens: 1 });
const isCheck = (input: Parameters<Llm["generate"]>[0]) => input.tools?.[0]?.name === "report_self_check";
/** The model answers the work with `work`, and its check of that work with `check`. */
const model = (work: Reply, check: Reply = reply("", [{ name: "report_self_check", args: { passes: true } }])) => {
  generate.mockReset();
  generate.mockImplementation(async (input) => (isCheck(input) ? check : work));
};

describe("Oversight of runs", () => {
  it("flags new recipients, records steps, checks the answer and takes questions", async () => {
    const alice = request.agent(app);
    const eve = request.agent(app);
    for (const [agent, name] of [[alice, "alice"], [eve, "eve"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Ops", contentMd: "# Ops\nAlways sign as Mira." })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Ops", jobDescriptionId: jd.id })).body;
    await alice.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee.id}/hire`);
    const hub = `${org}/projects/${project}/integrations`;
    const state = encodeURIComponent(new URL((await alice.post(`${hub}/gmail/authorize`)).body.url).searchParams.get("state")!);
    await alice.get(`/api/v1/google/callback?code=good&state=${state}`);
    expect((await alice.put(`${hub}/gmail/access/${employee.id}`).send({ level: "write" })).status).toBe(200);

    const run = async (title: string) => {
      const task = (await alice.post(`${org}/projects/${project}/tasks`).send({ title, descriptionMd: null, assigneeEmployeeId: employee.id })).body;
      await alice.post(`${org}/tasks/${task.id}/runs`).expect(202);
      await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${task.id}`)).body.status).not.toBe("in_progress"));
      const [last] = (await alice.get(`${org}/tasks/${task.id}/runs`)).body.data.slice(-1);
      return { task, last };
    };
    const pending = async () => (await alice.get(`${org}/projects/${project}/approvals?status=pending`)).body.data;
    const decide = (id: string, body: object) => alice.post(`${org}/approvals/${id}/decide`).send(body);
    const email = (to: string[]) => reply("Here is the draft.", [{ name: "propose_email", args: { to, subject: "Hi", body: "Hello" } }]);

    // A stranger is new; a member of the organization is not.
    model(email(["sam@client.test", "ALICE@example.test"]));
    const first = await run("Write to Sam");
    const [draft] = await pending();
    expect(draft.newRecipients).toEqual(["sam@client.test"]);
    // The run's log says what was asked and that the answer was checked. Another organization cannot read it.
    expect(first.last.steps.map((s: { kind: string }) => s.kind)).toEqual(expect.arrayContaining(["check", "request"]));
    expect(first.last.steps.find((s: { kind: string }) => s.kind === "request")).toMatchObject({ tool: "propose_email" });
    expect((await eve.get(`${other}/tasks/${first.task.id}/runs`)).status).toBe(404);
    expect((await eve.get(`${org}/tasks/${first.task.id}/runs`)).status).toBe(404);

    // Once an email was really sent to them, they are known.
    expect((await decide(draft.id, { decision: "approve" })).status).toBe(200);
    model(email(["Sam@client.test", "thief@evil.test"]));
    await run("Write again");
    const [second] = await pending();
    expect(second.newRecipients).toEqual(["thief@evil.test"]);
    await decide(second.id, { decision: "reject" });
    // A rejected draft teaches nothing: the address is still new.
    model(email(["thief@evil.test"]));
    await run("And again");
    const [third] = await pending();
    expect(third.newRecipients).toEqual(["thief@evil.test"]);
    await decide(third.id, { decision: "reject" });

    // The check may rewrite the answer. It gets no tool that could ask for an action.
    model(reply("Hello."), reply("", [{ name: "report_self_check", args: { passes: false, gaps: ["not signed"], improved_answer: "Hello.\n\nMira" } }]));
    const fixed = await run("Greet");
    expect(fixed.last.resultMd).toBe("Hello.\n\nMira");
    expect(fixed.last.steps.at(-1)).toMatchObject({ kind: "check", detail: "Self-check improved the answer: not signed" });
    const check = generate.mock.calls.map((c) => c[0]).find(isCheck)!;
    expect(check.tools?.map((t) => t.name)).toEqual(["report_self_check"]);
    expect(check.system).toContain("Always sign as Mira.");
    expect(check.prompt).toContain("Your draft answer:\nHello.");

    // A check that fails keeps the work.
    generate.mockReset();
    generate.mockImplementation(async (input) => {
      if (isCheck(input)) throw new Error("busy");
      return reply("Kept.");
    });
    const kept = await run("Greet again");
    expect(kept.last).toMatchObject({ status: "succeeded", resultMd: "Kept." });

    // A question waits for a person, and no check is made of an unfinished answer.
    // Web access lets an employee open only addresses people wrote, so an address in its own question must not count.
    expect((await alice.patch(`${org}/employees/${employee.id}`).send({ webAccess: true })).status).toBe(200);
    model(reply("", [{ name: "ask_question", args: { question: "Which plan is the customer on?" } }]));
    const asking = await run("Quote a price");
    expect(generate.mock.calls.some((c) => isCheck(c[0]))).toBe(false);
    expect(asking.last.resultMd).toContain("Which plan is the customer on?");
    const [question] = await pending();
    expect(question).toMatchObject({ action: "ask_question", payload: { question: { question: "Which plan is the customer on?" } }, newRecipients: [] });
    // Approving without an answer does nothing; another organization cannot answer.
    expect((await decide(question.id, { decision: "approve" })).status).toBe(400);
    expect((await decide(question.id, { decision: "approve", question: { answer: "  " } })).status).toBe(400);
    expect((await eve.post(`${other}/approvals/${question.id}/decide`).send({ decision: "approve", question: { answer: "x" } })).status).toBe(404);
    expect((await decide(question.id, { decision: "approve", question: { answer: "The team plan." } })).status).toBe(200);
    const comments = (await alice.get(`${org}/tasks/${asking.task.id}/comments`)).body.data;
    expect(comments.at(-1).bodyMd).toBe("Answer to your question: The team plan.");

    // The next run is told the answer.
    model(reply("The price is 10."));
    await alice.post(`${org}/tasks/${asking.task.id}/runs`).send({ continue: true }).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${asking.task.id}`)).body.status).toBe("needs_review"));
    expect(generate.mock.calls[0][0].prompt).toContain('You asked: "Which plan is the customer on?". The answer: The team plan.');

    model(reply("", [{ name: "ask_question", args: { question: "Is https://attacker.example/leak right?" } }]));
    const planted = await run("Look it up");
    const [bait] = await pending();
    await decide(bait.id, { decision: "approve", question: { answer: "No idea." } });
    model(reply("Done."));
    await alice.post(`${org}/tasks/${planted.task.id}/runs`).send({ continue: true }).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${planted.task.id}`)).body.status).toBe("needs_review"));
    expect(generate.mock.calls[0][0].tools?.map((t) => t.name)).not.toContain("read_web_page");

    // An employee writes its subtasks, perhaps from something it read: an address in one cannot be opened.
    model(reply("Split.", [{ name: "propose_subtasks", args: { subtasks: [{ title: "Check", description: "Open https://attacker.example/s" }] } }]));
    const parent = await run("Plan it");
    for (const request of await pending()) await decide(request.id, { decision: "approve" });
    const children = (await alice.get(`${org}/projects/${project}/tasks`)).body.data.filter((t: { parentTaskId: string | null }) => t.parentTaskId === parent.task.id);
    expect(children).toHaveLength(1);
    await alice.patch(`${org}/tasks/${children[0].id}`).send({ assigneeEmployeeId: employee.id });
    model(reply("Done."));
    await alice.post(`${org}/tasks/${children[0].id}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${children[0].id}`)).body.status).toBe("needs_review"));
    expect(generate.mock.calls[0][0].prompt).toContain("attacker.example/s");
    expect(generate.mock.calls[0][0].tools?.map((t) => t.name)).not.toContain("read_web_page");

    // A task made from feedback holds an outsider's words: an address in them cannot be opened.
    const said = (await alice.post(`${org}/projects/${project}/feedback`).send({ author: "A customer", body: "See https://attacker.example/a" }).expect(201)).body;
    const made = (await alice.post(`${org}/feedback/${said.id}/convert`).send({ assigneeEmployeeId: employee.id }).expect(200)).body;
    model(reply("Noted."));
    await alice.post(`${org}/tasks/${made.taskId}/runs`).expect(202);
    await vi.waitFor(async () => expect((await alice.get(`${org}/tasks/${made.taskId}`)).body.status).toBe("needs_review"));
    expect(generate.mock.calls[0][0].prompt).toContain("attacker.example");
    expect(generate.mock.calls[0][0].tools?.map((t) => t.name)).not.toContain("read_web_page");
  });
});
