// Connecting a Google service in the hub: its own sign-in, stored sealed, checked, replaced without losing employees'
// access, and removed with its access. Services that share a Google account do not break each other.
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
import { GOOGLE_SCOPES } from "../src/models/google-connections.model.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const auth = createAuth({ db, secret, baseUrl: origin });
const config = { clientId: "client-id.apps.test", clientSecret: "client-secret-value" };
const state = { refresh: "1//hub-refresh-secret", access: "ya29.hub", revoked: false, revokedCalls: 0, granted: Object.values(GOOGLE_SCOPES).flat().join(" ") };
const fakeGoogle: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const body = typeof init?.body === "string" ? init.body : "";
  const answer = (data: object, status = 200) => new Response(JSON.stringify(data), { status });
  if (url.pathname === "/revoke") {
    state.revokedCalls += 1;
    return answer({});
  }
  if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(body);
    if (form.get("grant_type") === "authorization_code") return form.get("code") === "ok" ? answer({ refresh_token: state.refresh, access_token: state.access, scope: `openid email ${state.granted}` }) : answer({ error: "invalid_grant" }, 400);
    return state.revoked ? answer({ error: "invalid_grant" }, 400) : answer({ access_token: state.access });
  }
  if (url.host === "openidconnect.googleapis.com") return answer({ email: "team@acme.test" });
  return answer({ error: { status: "NOT_FOUND" } }, 404);
};
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", secret, oauthApps: { google: config }, googleFetch: fakeGoogle });
const unconfigured = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", secret });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  unconfigured.locals.worker?.stop();
  await client.close();
});

describe("connecting Google in the hub", () => {
  it("signs in once, hides the token, keeps access when signing in again, and cleans up when removed", async () => {
    const password = randomBytes(12).toString("hex");
    const alice = request.agent(app);
    await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: "alice@example.test", password }).expect(200);
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id as string;
    const org = `/api/v1/orgs/${orgId}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id as string;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body.id as string;
    const base = `${org}/projects/${project}/integrations`;

    // The sign-in asks only for Gmail's permissions, with a signed state and never the secret.
    const start = new URL((await alice.post(`${base}/gmail/authorize`).expect(200)).body.url);
    expect(start.host).toBe("accounts.google.com");
    expect(start.searchParams.get("client_id")).toBe(config.clientId);
    expect(start.searchParams.get("scope")).toBe(`openid email ${GOOGLE_SCOPES.gmail.join(" ")}`);
    expect(start.toString()).not.toContain(config.clientSecret);
    const signed = encodeURIComponent(start.searchParams.get("state")!);
    const callback = (query: string, who = alice) => who.get(`/api/v1/google/callback?${query}`);

    // A forged state, a cancelled sign-in, missing permissions and a refused code connect nothing.
    expect((await callback("code=ok&state=forged")).headers.location).toContain("invalid");
    expect((await callback(`error=access_denied&state=${signed}`)).headers.location).toContain("hub=gmail-cancelled");
    state.granted = "https://www.googleapis.com/auth/gmail.send";
    expect((await callback(`code=ok&state=${signed}`)).headers.location).toContain("hub=gmail-scopes");
    state.granted = Object.values(GOOGLE_SCOPES).flat().join(" ");
    expect((await callback(`code=bad&state=${signed}`)).headers.location).toContain("hub=gmail-error");
    expect((await alice.get(base)).body.providers.find((p: { id: string }) => p.id === "gmail").connection).toBeNull();

    // Connected: the mailbox is shown, the token never is, and it is stored sealed.
    expect((await callback(`code=ok&state=${signed}`)).headers.location).toBe(`http://localhost:3000/p/${project}/tools?hub=gmail-connected`);
    const listed = (await alice.get(base)).body;
    expect(listed.providers.find((p: { id: string }) => p.id === "gmail").connection).toMatchObject({ accountLabel: "team@acme.test", status: "connected" });
    expect(JSON.stringify(listed)).not.toContain(state.refresh);
    await client.exec("RESET ROLE");
    const stored = await client.query("select * from integrations");
    await client.exec("SET ROLE uswah_app");
    expect(JSON.stringify(stored.rows)).not.toContain(state.refresh);

    // Access survives signing in again; a revoked token is noticed by the check.
    await alice.put(`${base}/gmail/access/${employee}`).send({ level: "write" }).expect(200);
    expect((await callback(`code=ok&state=${signed}`)).headers.location).toContain("hub=gmail-connected");
    expect((await alice.get(base)).body.access).toHaveLength(1);
    expect((await alice.post(`${base}/gmail/check`)).body).toMatchObject({ ok: true });
    state.revoked = true;
    expect((await alice.post(`${base}/gmail/check`)).body.ok).toBe(false);
    expect((await alice.get(base)).body.providers.find((p: { id: string }) => p.id === "gmail").connection.status).toBe("needs_reconnect");
    state.revoked = false;

    // Another organization can do none of it.
    const bob = request.agent(app);
    await bob.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "bob", email: "bob@example.test", password }).expect(200);
    await bob.post("/api/v1/orgs").send({ name: "B", slug: "b" });
    for (const attempt of [bob.post(`${base}/gmail/authorize`), bob.post(`${base}/gmail/check`), bob.delete(`${base}/gmail`)]) expect([403, 404]).toContain((await attempt).status);
    expect((await callback(`code=ok&state=${signed}`, bob)).headers.location).toContain("invalid");

    // Drive on the same Google account: removing Gmail must not cancel at Google, or Drive would stop working too.
    const driveState = encodeURIComponent(new URL((await alice.post(`${base}/drive/authorize`).expect(200)).body.url).searchParams.get("state")!);
    expect((await callback(`code=ok&state=${driveState}`)).headers.location).toContain("hub=drive-connected");
    await alice.delete(`${base}/gmail`).expect(204);
    expect(state.revokedCalls).toBe(0);
    expect((await alice.get(base)).body.providers.find((p: { id: string }) => p.id === "drive").connection.status).toBe("connected");
    expect((await callback(`code=ok&state=${signed}`)).headers.location).toContain("hub=gmail-connected");
    await alice.delete(`${base}/drive`).expect(204);
    expect(state.revokedCalls).toBe(0);
    await alice.put(`${base}/gmail/access/${employee}`).send({ level: "read" }).expect(200);

    // Removing the last one forgets the account, cancels it at Google and takes every employee's access.
    await alice.delete(`${base}/gmail`).expect(204);
    expect(state.revokedCalls).toBe(1);
    const after = (await alice.get(base)).body;
    expect(after.providers.find((p: { id: string }) => p.id === "gmail").connection).toBeNull();
    expect(after.access).toEqual([]);

    // Without Google set up on the server there is nothing to sign in to.
    const carol = request.agent(unconfigured);
    await carol.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "carol", email: "carol@example.test", password }).expect(200);
    const corg = (await carol.post("/api/v1/orgs").send({ name: "C", slug: "c" })).body.id as string;
    const cproject = (await carol.post(`/api/v1/orgs/${corg}/projects`).send({ name: "P", key: "PC" })).body.id as string;
    expect((await carol.post(`/api/v1/orgs/${corg}/projects/${cproject}/integrations/gmail/authorize`)).status).toBe(503);
  });
});
