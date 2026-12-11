// Slack, Linear and Notion: an admin can sign in with a window instead of pasting a token.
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

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const auth = createAuth({ db, secret, baseUrl: origin });
const asked: { url: string; auth: string; body: string }[] = [];
const answer = (data: object) => new Response(JSON.stringify(data));

// Pretend services: a code "good" gives a token; anything else is refused; the token is then known.
const slackFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  asked.push({ url, auth: new Headers(init?.headers).get("authorization") ?? "", body: String(init?.body ?? "") });
  if (url.endsWith("oauth.v2.access")) return answer(String(init?.body).includes("code=good") ? { ok: true, access_token: "xoxb-1111-2222-oauth" } : { ok: false, error: "invalid_code" });
  return answer({ ok: true, team: "Acme", team_id: "T1", user_id: "UBOT" });
};
const linearFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  asked.push({ url, auth: new Headers(init?.headers).get("authorization") ?? "", body: String(init?.body ?? "") });
  if (url.endsWith("/oauth/token")) return answer(String(init?.body).includes("code=good") ? { access_token: "lin_oauth_abc" } : { error: "invalid_grant" });
  return answer({ data: { viewer: { name: "Dana" }, organization: { id: "o1", name: "Acme", urlKey: "acme" } } });
};
const notionFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  asked.push({ url, auth: new Headers(init?.headers).get("authorization") ?? "", body: String(init?.body ?? "") });
  if (url.endsWith("/oauth/token")) return answer(String(init?.body).includes("code=good") ? { access_token: "ntn_abcdefghijklmnopqrstu" } : { error: "invalid_grant" });
  return answer({ name: "Uswah", bot: { workspace_name: "Acme" } });
};
// Alice is a platform admin (a super admin, because her email is listed); the apps are entered through the admin routes.
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", secret, webOrigin: origin, slackFetch, linearFetch, notionFetch, platformAdminEmails: ["alice@example.test"] });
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

describe("sign-in with a window", () => {
  it("connects Slack, Linear and Notion, refuses forged or foreign states, and is offered only when set up", async () => {
    const alice = request.agent(app);
    const eve = request.agent(app);
    const carol = request.agent(app);
    for (const [agent, name] of [[alice, "alice"], [eve, "eve"], [carol, "carol"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" });
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const me = (await carol.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')", [orgId, me]);
    await client.exec("SET ROLE uswah_app");

    const services = ["slack", "linear", "notion"];
    // Nothing is set up yet: no sign-in is offered, and the authorize address says so.
    for (const service of services) {
      expect((await alice.get(`${org}/projects/${project}/${service}`)).body.signIn).toBe(false);
      expect((await alice.post(`${org}/projects/${project}/${service}/authorize`)).status).toBe(503);
    }
    // Only a super admin enters the apps; others do not even see the route. The secret is never returned.
    expect((await carol.get("/api/v1/admin/oauth-apps")).status).toBe(404);
    expect((await carol.put("/api/v1/admin/oauth-apps/slack").send({ clientId: "x", clientSecret: "y" })).status).toBe(404);
    expect((await alice.put("/api/v1/admin/oauth-apps/bogus").send({ clientId: "x", clientSecret: "y" })).status).toBe(404);
    expect((await alice.put("/api/v1/admin/oauth-apps/slack").send({ clientId: "x" })).status).toBe(400);
    for (const service of services) {
      expect((await alice.put(`/api/v1/admin/oauth-apps/${service}`).send({ clientId: `${service}-id`, clientSecret: `${service}-secret` })).status).toBe(200);
    }
    const listed = (await alice.get("/api/v1/admin/oauth-apps")).body;
    expect(listed.data.find((a: { service: string }) => a.service === "slack")).toMatchObject({ clientId: "slack-id", redirect: `${origin}/api/v1/slack/callback` });
    expect(JSON.stringify(listed)).not.toContain("-secret");
    const [stored] = (await client.query("select client_secret_encrypted as s from oauth_apps where service = 'slack'")).rows as { s: string }[];
    expect(stored.s).not.toContain("slack-secret");

    const cases = [
      { service: "slack", host: "slack.com", id: "slack-id", secret: "slack-secret", connected: (b: Record<string, unknown>) => b.teamName === "Acme" },
      { service: "linear", host: "linear.app", id: "linear-id", secret: "linear-secret", connected: (b: Record<string, unknown>) => b.workspaceName === "Acme" },
      { service: "notion", host: "api.notion.com", id: "notion-id", secret: "notion-secret", connected: (b: Record<string, unknown>) => b.workspaceName === "Acme" },
    ];
    for (const c of cases) {
      const url = `${org}/projects/${project}/${c.service}`;
      expect((await alice.get(url)).body).toMatchObject({ connected: false, signIn: true });
      expect((await carol.post(`${url}/authorize`)).status).toBe(403);
      expect((await eve.post(`${url}/authorize`)).status).toBe(404);

      const start = new URL((await alice.post(`${url}/authorize`)).body.url);
      expect(start.host).toBe(c.host);
      expect(start.searchParams.get("client_id")).toBe(c.id);
      expect(start.searchParams.get("redirect_uri")).toBe(`${origin}/api/v1/${c.service}/callback`);
      expect(start.toString()).not.toContain(c.secret);
      const state = encodeURIComponent(start.searchParams.get("state")!);
      const back = (query: string, who = alice) => who.get(`/api/v1/${c.service}/callback?${query}`);

      // Forged, someone else's, cancelled and refused sign-ins connect nothing.
      expect((await back("code=good&state=forged")).headers.location).toContain(`${c.service}=invalid`);
      expect((await back(`code=good&state=${state}`, carol)).headers.location).toContain(`${c.service}=invalid`);
      expect((await back(`error=access_denied&state=${state}`)).headers.location).toContain(`${c.service}=cancelled`);
      expect((await back(`code=bad&state=${state}`)).headers.location).toContain(`${c.service}=error`);
      expect((await alice.get(url)).body.connected).toBe(false);

      const ok = await back(`code=good&state=${state}`);
      expect(ok.headers.location).toBe(`${origin}/p/${project}/tools?${c.service}=connected`);
      expect(c.connected((await alice.get(url)).body)).toBe(true);
      expect((await alice.get(url)).body).toMatchObject({ connected: true, status: "connected" });
      // The secret went with the code, and the token is never returned.
      expect(JSON.stringify((await alice.get(url)).body)).not.toMatch(/oauth|ntn_|xoxb/);
      expect((await alice.post(`${url}/check`)).body.ok).toBe(true);
      expect((await alice.delete(url)).status).toBe(204);
    }
    expect(asked.find((a) => a.url.endsWith("oauth.v2.access"))!.body).toContain("client_secret=slack-secret");
    expect(asked.find((a) => a.url.includes("api.notion.com/v1/oauth/token"))!.auth).toBe(`Basic ${Buffer.from("notion-id:notion-secret").toString("base64")}`);
    // A token from the sign-in goes to Linear as a bearer token.
    expect(asked.filter((a) => a.url.endsWith("/graphql")).every((a) => a.auth === "Bearer lin_oauth_abc")).toBe(true);

    // A super admin can remove an app again; sign-in is then no longer offered.
    expect((await alice.delete("/api/v1/admin/oauth-apps/slack")).status).toBe(204);
    expect((await alice.get(`${org}/projects/${project}/slack`)).body.signIn).toBe(false);
  }, 60_000);
});
