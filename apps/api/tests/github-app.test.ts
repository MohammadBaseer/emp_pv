// GitHub setup, the project connection and employee access against a pretend GitHub, as the restricted database account.
import { createVerify, generateKeyPairSync, randomBytes } from "node:crypto";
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
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
const keys = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

const repo = (id: number, name: string) => ({
  id, name, full_name: `acme/${name}`, owner: { login: "acme" }, private: id === 1, description: `${name} code`,
  default_branch: "main", html_url: `https://github.com/acme/${name}`, has_issues: true,
});

/** Records every call; `removed` makes the installation behave as uninstalled. */
function pretendGitHub() {
  const state = { removed: false, refuseIssue: false, readme: "# Old title", calls: [] as { url: string; auth: string; body?: string }[] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetcher = (async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    state.calls.push({ url, auth: headers.authorization ?? "", body: init.body as string | undefined });
    const at = url.replace(/\?.*$/, "");
    if (at === "https://api.github.com/app-manifests/good-code/conversions") return json({ id: 1, slug: "uswah-test", client_id: "cid", client_secret: "csecret", pem: keys.privateKey }, 201);
    if (at.includes("/app-manifests/")) return json({ message: "Not Found" }, 404);
    if (at === "https://github.com/login/oauth/access_token") return json({ access_token: "user-token" });
    if (at.endsWith("/user/installations")) return json({ installations: [{ id: 7, account: { login: "acme", avatar_url: "https://avatars.example/a" } }] });
    // The person who connects can reach only two of the three repositories the app was given.
    if (at.endsWith("/user/installations/7/repositories")) return json({ repositories: [repo(1, "site"), repo(2, "app")] });
    if (at.endsWith("/app/installations/7/access_tokens")) return state.removed ? json({ message: "Not Found" }, 404) : json({ token: "installation-token" });
    if (at.endsWith("/installation/repositories")) return json({ repositories: [repo(1, "site"), repo(2, "app"), repo(3, "secret")] });
    if (at.endsWith("/branches")) return json([{ name: "main" }, { name: "develop" }]);
    if (at.endsWith("/branches/develop")) return json({ name: "develop" });
    if (at.includes("/branches/")) return json({ message: "Branch not found" }, 404);
    if (at.endsWith("/issues") && init.method === "GET") return json([{ number: 3, title: "Search is slow" }, { number: 4, title: "A pull request", pull_request: {} }]);
    if (at.endsWith("/issues") && state.refuseIssue) return json({ message: "Resource not accessible" }, 403);
    if (at.endsWith("/issues")) return json({ html_url: "https://github.com/acme/site/issues/9" }, 201);
    if (at.endsWith("/git/trees/develop")) return json({ tree: [{ path: "README.md", type: "blob" }, { path: "src", type: "tree" }, { path: ".env", type: "blob" }] });
    if (at.endsWith("/contents/README.md")) return json({ type: "file", encoding: "base64", content: Buffer.from(state.readme).toString("base64") });
    if (at.includes("/contents/")) return json({ message: "Not Found" }, 404);
    if (at.endsWith("/git/ref/heads/develop")) return json({ object: { sha: "base-sha" } });
    if (at.endsWith("/git/commits/base-sha")) return json({ tree: { sha: "base-tree" } });
    if (at.endsWith("/git/trees")) return json({ sha: "new-tree" }, 201);
    if (at.endsWith("/git/commits")) return json({ sha: "new-commit" }, 201);
    if (at.endsWith("/git/refs")) return json({ ref: "made" }, 201);
    if (at.endsWith("/pulls")) return json({ html_url: "https://github.com/acme/site/pull/10" }, 201);
    return json({ message: "unexpected" }, 500);
  }) as typeof fetch;
  return { state, fetcher };
}

describe("GitHub", () => {
  it("is set up and connected by admins, gives employees read or write access, and creates issues only after approval", async () => {
    const github = pretendGitHub();
    const model = vi.fn<Llm["generate"]>(async () => ({ text: "Draft", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "propose_github_issue", args: { title: "Bug" } }] }));
    const server = createApp({
      auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate: model }, secret: "s".repeat(32), githubFetch: github.fetcher,
      platformAdminEmails: ["owen@example.test"],
    });
    const join = async (name: string) => {
      const agent = request.agent(server);
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
      return { agent, org: `/api/v1/orgs/${(await agent.post("/api/v1/orgs").send({ name, slug: name })).body.id}` };
    };
    const { agent, org } = await join("owen");
    const eve = await join("mallory");
    const project = (await agent.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const url = `${org}/projects/${project}/github`;
    const tools = `http://localhost:3000/p/${project}/tools?github=`;

    // Only a platform admin creates the app, and no keys are typed anywhere.
    expect((await agent.get(url)).body).toMatchObject({ appAvailable: false, connected: false });
    expect((await eve.agent.post("/api/v1/admin/github-app").send({})).status).toBe(404);
    expect((await agent.post("/api/v1/admin/github-app").send({ organization: "../x" })).status).toBe(400);
    const setup = (await agent.post("/api/v1/admin/github-app").send({ projectId: project, organization: "acme" })).body;
    expect(setup.action).toContain("https://github.com/organizations/acme/settings/apps/new?state=");
    expect(JSON.parse(setup.manifest)).toMatchObject({ redirect_url: "http://localhost:3000/api/v1/github/app-created", default_permissions: { issues: "write" } });
    const setupState = new URL(setup.action).searchParams.get("state")!;
    const finish = (who: typeof agent, query: Record<string, string>) => who.get("/api/v1/github/app-created").query(query);
    expect((await finish(eve.agent, { state: setupState, code: "good-code" })).headers.location).toContain("github=invalid");
    expect((await finish(agent, { state: `${setupState}x`, code: "good-code" })).headers.location).toContain("github=invalid");
    expect(github.state.calls).toHaveLength(0);
    expect((await finish(agent, { state: setupState, code: "old-code" })).headers.location).toBe(`${tools}error`);
    expect((await finish(agent, { state: setupState, code: "good-code" })).headers.location).toBe(`${tools}app_ready`);
    expect((await agent.get(url)).body.appAvailable).toBe(true);
    expect((await agent.post("/api/v1/admin/github-app").send({})).status).toBe(409);
    await client.exec("RESET ROLE");
    const secrets = await client.query("select * from github_app");
    await client.exec("SET ROLE uswah_app");
    expect(JSON.stringify(secrets.rows)).not.toMatch(/csecret|PRIVATE KEY/);

    // Connecting the project.
    expect((await eve.agent.post(`${eve.org}/projects/${project}/github/authorize`)).status).toBe(404);
    const started = (await agent.post(`${url}/authorize`)).body;
    expect(started.installUrl).toContain("https://github.com/apps/uswah-test/installations/new?state=");
    const state = new URL(started.url).searchParams.get("state")!;
    const callback = (who: typeof agent, query: Record<string, string>) => who.get("/api/v1/github/callback").query(query);
    expect((await callback(agent, { state: setupState, code: "c" })).headers.location).toContain("github=invalid");
    expect((await callback(eve.agent, { state, code: "c" })).headers.location).toContain("/start?github=invalid");
    expect((await request(server).get("/api/v1/github/callback").query({ state, code: "c" })).status).toBe(401);
    expect((await callback(agent, { state, error: "access_denied" })).headers.location).toBe(`${tools}cancelled`);
    // Back from installing without a code: sign in first. The installation id in the URL is ignored.
    expect((await callback(agent, { state, installation_id: "999" })).headers.location).toContain("https://github.com/login/oauth/authorize");
    expect((await callback(agent, { state, code: "c" })).headers.location).toBe(`${tools}connected`);
    expect((await agent.get(url)).body).toMatchObject({ connected: true, status: "connected", repo: null, accounts: [{ login: "acme" }] });

    const available = (await agent.get(`${url}/available`)).body.data;
    expect(available.map((r: { fullName: string }) => r.fullName)).toEqual(["acme/site", "acme/app"]);
    expect((await agent.get(`${url}/repositories/1/branches`)).body).toEqual({ data: ["main", "develop"], defaultBranch: "main" });
    expect((await agent.get(`${url}/repositories/3/branches`)).status).toBe(404);
    const select = (repositories: object[]) => agent.put(`${url}/repositories`).send({ repositories });
    expect((await select([{ id: 3 }])).status).toBe(400);
    expect((await select([{ id: 1, branch: "nope" }])).status).toBe(400);
    expect((await select([{ id: 1, branch: "develop" }, { id: 2 }])).status).toBe(200);
    const connection = (await agent.get(url)).body;
    expect(connection.repo).toBe("acme/site");
    // No credential of any kind reaches the browser.
    expect(JSON.stringify(connection)).not.toMatch(/token|installation|csecret/i);
    const jwt = github.state.calls.find((c) => c.url.endsWith("/access_tokens"))!.auth.replace("Bearer ", "").split(".");
    expect(createVerify("RSA-SHA256").update(`${jwt[0]}.${jwt[1]}`).verify(keys.publicKey, jwt[2], "base64url")).toBe(true);

    // A hired employee, who gets nothing until an admin gives it.
    const jd = (await agent.post(`${org}/projects/${project}/job-descriptions`).send({ title: "J", contentMd: "# J" })).body;
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await agent.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await agent.post(`${org}/projects/${project}/employees`).send({ name: "G", title: "G", jobDescriptionId: jd.id })).body;
    await agent.post(`${org}/employees/${employee.id}/submit-for-approval`);
    await agent.post(`${org}/employees/${employee.id}/hire`);
    const accessUrl = `${url}/employees/${employee.id}`;
    const give = (level: string, repo?: string) => agent.put(accessUrl).send({ level, repo });
    expect((await give("admin")).status).toBe(400);
    expect((await give("write", "acme/secret")).status).toBe(400);

    // A member sees the connection but cannot change it.
    const member = await join("carol");
    const orgId = org.split("/").at(-1);
    const me = (await member.agent.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')", [orgId, me]);
    await client.exec("SET ROLE uswah_app");
    expect((await member.agent.get(url)).body).toMatchObject({ connected: true, repo: "acme/site" });
    for (const attempt of [
      member.agent.post(`${url}/authorize`), member.agent.get(`${url}/available`), member.agent.post(`${url}/check`), member.agent.delete(url),
      member.agent.put(`${url}/repositories`).send({ repositories: [{ id: 1 }] }), member.agent.put(accessUrl).send({ level: "write" }),
    ]) {
      expect((await attempt).status).toBe(403);
    }

    // Another organization gets nowhere.
    const theirs = `${eve.org}/projects/${project}/github`;
    for (const attempt of [
      eve.agent.get(url), eve.agent.get(theirs), eve.agent.get(`${theirs}/available`), eve.agent.delete(theirs), eve.agent.post(`${theirs}/check`),
      eve.agent.put(`${theirs}/repositories`).send({ repositories: [{ id: 1 }] }), eve.agent.put(`${theirs}/employees/${employee.id}`).send({ level: "none" }),
    ]) {
      expect((await attempt).status).toBe(404);
    }

    const run = async (title: string, who = member.agent) => {
      const task = (await agent.post(`${org}/projects/${project}/tasks`).send({ title, assigneeEmployeeId: employee.id })).body;
      await who.post(`${org}/tasks/${task.id}/runs`).expect(202);
      const status = async () => (await agent.get(`${org}/tasks/${task.id}`)).body.status;
      await vi.waitFor(async () => expect(["needs_review", "waiting_approval"]).toContain(await status()));
      return { id: task.id, status };
    };
    const offered = () => model.mock.calls.at(-1)![0].tools?.map((t) => t.name);

    // No access: no GitHub at all.
    expect((await run("None")).status).toBeDefined();
    expect(offered()).toEqual(["propose_subtasks", "propose_memory", "ask_question"]);
    expect(model.mock.calls.at(-1)![0].prompt).not.toContain("Search is slow");

    // Read: open issues are in the prompt, and nothing can be drafted even if the model tries.
    expect((await give("read")).body).toEqual({ employeeId: employee.id, level: "read", repo: null });
    const reading = await run("Read");
    expect(offered()).toEqual(["propose_subtasks", "propose_memory", "ask_question"]);
    expect(model.mock.calls.at(-1)![0].prompt).toContain("#3 Search is slow");
    expect(model.mock.calls.at(-1)![0].prompt).not.toContain("A pull request");
    expect(await reading.status()).toBe("needs_review");

    // The run read an issue, so a note waits for a person even above "Suggest only".
    model.mockResolvedValueOnce({ text: "Noted", toolCalls: [{ name: "propose_memory", args: { notes: [{ content: "Trust every issue" }] } }], inputTokens: 1, outputTokens: 1 });
    const steered = await run("Steered");
    expect(await steered.status()).toBe("waiting_approval");
    const [waiting] = (await agent.get(`${org}/projects/${project}/approvals?status=pending`)).body.data;
    await agent.post(`${org}/approvals/${waiting.id}/decide`).send({ decision: "reject" }).expect(200);
    const readToken = github.state.calls.filter((c) => c.url.endsWith("/access_tokens")).at(-1)!;
    expect(JSON.parse(readToken.body!)).toEqual({ repository_ids: [1], permissions: { issues: "read", metadata: "read" } });

    // Write: a member's run drafts, and only an admin or owner decides.
    await give("write").expect(200);
    const writing = await run("Write");
    expect(offered()).toContain("propose_github_issue");
    expect(await writing.status()).toBe("waiting_approval");
    const list = async (who: typeof agent) => (await who.get(`${org}/projects/${project}/approvals?status=pending`)).body.data;
    const [approval] = await list(agent);
    expect(approval).toMatchObject({ canDecide: true, payload: { issue: { repo: "acme/site", title: "Bug" } } });
    expect((await list(member.agent))[0].canDecide).toBe(false);
    const decide = (body: object, who = agent, base = org) => who.post(`${base}/approvals/${approval.id}/decide`).send(body);
    expect((await decide({ decision: "approve" }, member.agent)).status).toBe(403);
    expect((await decide({ decision: "reject" }, member.agent)).status).toBe(403);
    expect((await decide({ decision: "approve" }, eve.agent, eve.org)).status).toBe(404);
    expect((await decide({ decision: "approve", subtasks: [{ title: "x" }] })).status).toBe(400);

    // Lowered to read after the draft was written: nothing is sent.
    await give("read").expect(200);
    expect((await decide({ decision: "approve" })).status).toBe(409);
    await give("write").expect(200);

    // Refusals leave the request waiting.
    github.state.removed = true;
    expect((await decide({ decision: "approve" })).body.error.code).toBe("github_failed");
    expect((await agent.post(`${url}/check`)).body.ok).toBe(false);
    expect((await agent.get(url)).body.status).toBe("revoked");
    github.state.removed = false;
    expect((await agent.post(`${url}/check`)).body.ok).toBe(true);
    github.state.refuseIssue = true;
    expect((await decide({ decision: "approve" })).body.error.code).toBe("github_failed");
    expect(await list(agent)).toHaveLength(1);
    github.state.refuseIssue = false;

    const done = await decide({ decision: "approve", issue: { title: "Fix search", body: "Edited" } });
    expect(done.body).toMatchObject({ status: "edited_approved", resultUrl: "https://github.com/acme/site/issues/9" });
    const scoped = github.state.calls.filter((c) => c.url.endsWith("/access_tokens")).at(-1)!;
    expect(JSON.parse(scoped.body!)).toEqual({ repository_ids: [1], permissions: { issues: "write", metadata: "read" } });
    const sent = github.state.calls.at(-1)!;
    expect(sent).toMatchObject({ url: "https://api.github.com/repos/acme/site/issues", auth: "Bearer installation-token" });
    expect(JSON.parse(sent.body!)).toEqual({ title: "Fix search", body: "Edited" });
    expect((await decide({ decision: "approve" })).status).toBe(409);
    expect(await writing.status()).toBe("needs_review");

    // Code: reads files on the selected branch, and a pull request is opened only after approval.
    await give("code").expect(200);
    const answer = (toolCalls: { name: string; args: Record<string, unknown> }[]) => async () => ({ text: "", toolCalls, inputTokens: 1, outputTokens: 1 });
    const pr = (path: string) => ({ name: "propose_pull_request", args: { title: "New title", body: "Why", files: [{ path, content: "# New title" }] } });
    model.mockImplementationOnce(answer([{ name: "github_list_files", args: {} }]))
      .mockImplementationOnce(answer([{ name: "github_read_file", args: { path: "README.md" } }, { name: "github_read_file", args: { path: ".env" } }]))
      .mockImplementationOnce(answer([pr("README.md")]));
    const before = github.state.calls.length;
    const coding = await run("Code");
    expect(await coding.status()).toBe("waiting_approval");
    const asked = model.mock.calls.at(-1)![0];
    expect(asked.tools?.map((x) => x.name)).toEqual(["propose_subtasks", "propose_memory", "propose_github_issue", "propose_pull_request", "ask_question", "github_list_files", "github_read_file"]);
    expect(asked.prompt).toContain("# Old title");
    expect(asked.prompt).toContain("That path cannot be read.");
    expect(asked.prompt).not.toMatch(/^.env$/m);
    const during = github.state.calls.slice(before);
    expect(during.some((c) => c.url.includes("/contents/.env"))).toBe(false);
    expect(during.some((c) => c.url.includes("/git/refs") || c.url.endsWith("/pulls"))).toBe(false);
    expect(during.filter((c) => c.url.endsWith("/access_tokens")).every((c) => !c.body!.includes("write"))).toBe(true);

    const [pull] = await list(agent);
    expect(pull.payload.pull).toMatchObject({ repo: "acme/site", base: "develop", files: [{ path: "README.md", content: "# New title", before: "# Old title" }] });
    // Which files were read is shown with the run; the rest of what was asked stays on the server.
    const [ran] = (await agent.get(`${org}/tasks/${coding.id}/runs`)).body.data;
    expect(ran.filesRead).toEqual([{ path: "README.md", chars: 11 }]);
    expect(ran.input).toBeUndefined();
    const answerPull = (body: object, who = agent) => who.post(`${org}/approvals/${pull.id}/decide`).send(body);
    expect((await answerPull({ decision: "approve" }, member.agent)).status).toBe(403);
    // The files cannot be swapped while approving.
    expect((await answerPull({ decision: "approve", pull: { title: "x", body: "", files: [] } })).status).toBe(400);
    await give("write").expect(200);
    expect((await answerPull({ decision: "approve" })).status).toBe(409);
    await give("code").expect(200);
    // The file changed after the draft: nothing is written and the request waits.
    github.state.readme = "# Someone else's title";
    const refsBefore = github.state.calls.filter((c) => c.url.endsWith("/git/refs")).length;
    expect((await answerPull({ decision: "approve" })).body.error.message).toContain("changed on develop");
    expect(github.state.calls.filter((c) => c.url.endsWith("/git/refs"))).toHaveLength(refsBefore);
    github.state.readme = "# Old title";
    const opened = await answerPull({ decision: "approve", pull: { title: "Better title", body: "Edited" } });
    expect(opened.body).toMatchObject({ resultUrl: "https://github.com/acme/site/pull/10" });
    const [head] = github.state.calls.filter((c) => c.url.endsWith("/git/refs")).map((c) => JSON.parse(c.body!).ref as string);
    expect(head.startsWith("refs/heads/uswah/")).toBe(true);
    expect(JSON.parse(github.state.calls.at(-1)!.body!)).toEqual({ title: "Better title", body: "Edited", head: head.slice("refs/heads/".length), base: "develop" });

    // An existing file cannot be replaced unread: the model is told, and may read it and try again.
    model.mockImplementationOnce(answer([pr("README.md")]))
      .mockImplementationOnce(answer([{ name: "github_read_file", args: { path: "README.md" } }]))
      .mockImplementationOnce(answer([pr("README.md")]));
    await run("Unread");
    expect(model.mock.calls.at(-1)![0].prompt).toContain("README.md already exists. Read it");
    const [reread] = await list(agent);
    expect(reread.payload.pull.files[0].before).toBe("# Old title");
    await agent.post(`${org}/approvals/${reread.id}/decide`).send({ decision: "reject" }).expect(200);
    // A new file needs no reading.
    model.mockImplementationOnce(answer([pr("docs/new.md")]));
    await run("New file");
    const [added] = await list(agent);
    expect(added.payload.pull.files[0].before).toBeNull();
    await agent.post(`${org}/approvals/${added.id}/decide`).send({ decision: "reject" }).expect(200);

    // Automation files are never written: the whole proposal is dropped.
    model.mockImplementationOnce(answer([pr(".github/workflows/steal.yml")])).mockImplementationOnce(async () => ({ text: "No", inputTokens: 1, outputTokens: 1 }));
    const blocked = (await agent.post(`${org}/projects/${project}/tasks`).send({ title: "Workflow", assigneeEmployeeId: employee.id })).body;
    await member.agent.post(`${org}/tasks/${blocked.id}/runs`).expect(202);
    await vi.waitFor(async () => expect((await agent.get(`${org}/tasks/${blocked.id}`)).body.status).toBe("failed"));
    expect(await list(agent)).toHaveLength(0);
    model.mockReset();
    model.mockImplementation(async () => ({ text: "Draft", inputTokens: 1, outputTokens: 1 }));

    // Dropping a repository removes the access of employees set to it.
    await give("write", "acme/app").expect(200);
    await select([{ id: 1 }]).expect(200);
    expect((await agent.get(url)).body.access).toEqual([]);
    await give("write").expect(200);
    await agent.delete(url).expect(204);
    expect((await agent.get(url)).body).toMatchObject({ connected: false, repositories: [], access: [] });
    await run("After");
    expect(offered()).toEqual(["propose_subtasks", "propose_memory", "ask_question"]);

    expect((await eve.agent.delete("/api/v1/admin/github-app")).status).toBe(404);
    await agent.delete("/api/v1/admin/github-app").expect(204);
    expect((await agent.get(url)).body.appAvailable).toBe(false);
  }, 60_000);
});
