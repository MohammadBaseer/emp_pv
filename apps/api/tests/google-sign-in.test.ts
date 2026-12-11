// "Sign in with Google" for Uswah itself: offered when a super admin has entered the Google app, only for people who
// already have an account, and gone again when the app is removed, all without a restart.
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
import { createAuthHolder } from "../src/config/auth-holder.js";
import { createVault } from "../src/utils/vault.js";
import { createOAuthApps } from "../src/config/oauth-apps.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const webOrigin = "http://localhost:3000";
const secret = randomBytes(32).toString("hex");
const apps = createOAuthApps(db, createVault(secret));
const holder = createAuthHolder(
  (google: { clientId: string; clientSecret: string } | undefined) => createAuth({
    db, secret, baseUrl: origin, trustedOrigins: [webOrigin],
    google: google && { ...google, redirectURI: `${webOrigin}/api/auth/callback/google` },
  }),
  () => apps.get("google"),
);
const app = createApp({ auth: holder.auth, db, secret, allowedOrigins: [origin], webOrigin, platformAdminEmails: ["admin@example.test"], onGoogleAppChanged: holder.refresh });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

// A pretend Google answers the token request; the person it says signed in is set per test.
const real = globalThis.fetch;
const google = { email: "bob@example.test", verified: true, requests: [] as string[] };
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
const idToken = () => `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
  iss: "https://accounts.google.com", aud: "google-client.apps.test", sub: `sub-${google.email}`, email: google.email, email_verified: google.verified,
  name: "Pretend Person", picture: "", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
})}.signature`;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      google.requests.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ access_token: "at", id_token: idToken(), token_type: "Bearer", expires_in: 3600, scope: "openid email profile" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return real(input, init);
  });
  for (const name of ["admin", "bob", "carol", "erin", "frank"]) {
    await holder.auth.api.signUpEmail({ body: { name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") } });
  }
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await client.close();
});

/** Starts a Google sign-in, "comes back" from Google as the person in \`google\`, and returns where the browser is sent. */
async function viaGoogle(agent = request.agent(app)) {
  const started = await agent.post("/api/auth/sign-in/social").set("origin", origin)
    .send({ provider: "google", callbackURL: `${webOrigin}/start`, errorCallbackURL: `${webOrigin}/login?google=error`, disableRedirect: true });
  expect(started.status).toBe(200);
  const url = new URL(started.body.url);
  expect(url.host).toBe("accounts.google.com");
  expect(url.searchParams.get("client_id")).toBe("google-client.apps.test");
  expect(url.searchParams.get("redirect_uri")).toBe(`${webOrigin}/api/auth/callback/google`);
  const back = await agent.get(`/api/auth/callback/google?code=abc&state=${encodeURIComponent(url.searchParams.get("state")!)}`);
  return { agent, location: String(back.headers.location ?? ""), status: back.status };
}

describe("Sign in with Google", () => {
  it("is offered only after a super admin enters the Google app, and only for existing accounts", async () => {
    // Not set up: not offered, and the provider does not exist.
    expect((await request(app).get("/api/v1/auth-config")).body.google).toBe(false);
    expect((await request(app).post("/api/auth/sign-in/social").set("origin", origin).send({ provider: "google", callbackURL: `${webOrigin}/start` })).status).not.toBe(200);

    // A super admin enters the app; it takes effect at once, without a restart. Others cannot.
    const adminPassword = randomBytes(12).toString("hex");
    const context = await holder.auth.$context;
    // Accounts are confirmed in the real server; here two of them are, and carol's is not.
    for (const confirmed of ["admin", "bob", "erin", "frank"]) await context.internalAdapter.updateUserByEmail(`${confirmed}@example.test`, { emailVerified: true });
    await context.internalAdapter.updatePassword((await context.internalAdapter.findUserByEmail("admin@example.test"))!.user.id, await context.password.hash(adminPassword));
    const admin = request.agent(app);
    await admin.post("/api/auth/sign-in/email").set("origin", origin).send({ email: "admin@example.test", password: adminPassword }).expect(200);
    const bobAgent = request.agent(app);
    const bobPassword = randomBytes(12).toString("hex");
    await context.internalAdapter.updatePassword((await context.internalAdapter.findUserByEmail("bob@example.test"))!.user.id, await context.password.hash(bobPassword));
    await bobAgent.post("/api/auth/sign-in/email").set("origin", origin).send({ email: "bob@example.test", password: bobPassword }).expect(200);
    expect((await bobAgent.put("/api/v1/admin/oauth-apps/google").send({ clientId: "google-client.apps.test", clientSecret: "google-secret" })).status).toBe(404);
    expect((await admin.put("/api/v1/admin/oauth-apps/google").send({ clientId: "google-client.apps.test", clientSecret: "google-secret" })).status).toBe(200);
    expect((await request(app).get("/api/v1/auth-config")).body.google).toBe(true);
    // The admin page shows both addresses to register, never the secret.
    const listed = (await admin.get("/api/v1/admin/oauth-apps")).body;
    expect(listed.data.find((a: { service: string }) => a.service === "google")).toMatchObject({ redirect: `${webOrigin}/api/v1/google/callback`, alsoRedirect: `${webOrigin}/api/auth/callback/google` });
    expect(JSON.stringify(listed)).not.toContain("google-secret");

    // A person with an account signs in with the address Google confirmed.
    google.email = "bob@example.test";
    const bob = await viaGoogle();
    expect(bob.status).toBe(302);
    expect(bob.location).toBe(`${webOrigin}/start`);
    expect((await bob.agent.get("/api/v1/me")).body).toMatchObject({ email: "bob@example.test" });
    expect(google.requests.at(-1)).toContain("client_secret=google-secret");

    // An account whose address was never confirmed is not linked: nobody can take over an address by registering it first.
    google.email = "carol@example.test";
    const carol = await viaGoogle();
    expect(carol.location).toContain("google=error");
    expect((await carol.agent.get("/api/v1/me")).status).toBe(401);

    // A person with no account gets no account: the invitation comes first.
    google.email = "dave@example.test";
    const dave = await viaGoogle();
    expect(dave.location).toContain("google=error");
    expect((await dave.agent.get("/api/v1/me")).status).toBe(401);
    await client.exec("RESET ROLE");
    expect((await client.query("select 1 from users where email = 'dave@example.test'")).rows).toHaveLength(0);
    await client.exec("SET ROLE uswah_app");

    // An address Google has not confirmed is not trusted: a Google account made with someone else's address gets nowhere.
    google.email = "frank@example.test";
    google.verified = false;
    const unconfirmed = await viaGoogle();
    expect(unconfirmed.location).toContain("google=error");
    expect((await unconfirmed.agent.get("/api/v1/me")).status).toBe(401);
    google.verified = true;
    expect((await (await viaGoogle()).agent.get("/api/v1/me")).body).toMatchObject({ email: "frank@example.test" });

    // An account with two-factor is not signed in by Google: it must give its password and the code.
    await client.exec("RESET ROLE");
    await client.query("update users set two_factor_enabled = true where email = 'frank@example.test'");
    await client.exec("SET ROLE uswah_app");
    const guarded = await viaGoogle();
    expect(guarded.location).toBe(`${webOrigin}/login?twofactor=1`);
    expect((await guarded.agent.get("/api/v1/me")).status).toBe(401);
    await client.exec("RESET ROLE");
    await client.query("update users set two_factor_enabled = false where email = 'frank@example.test'");
    await client.exec("SET ROLE uswah_app");

    // A disabled account gets no session, whichever way it signs in.
    await client.exec("RESET ROLE");
    await client.query("update users set disabled_at = now() where email = 'erin@example.test'");
    await client.exec("SET ROLE uswah_app");
    google.email = "erin@example.test";
    const erin = await viaGoogle();
    expect((await erin.agent.get("/api/v1/me")).status).toBe(401);

    // Removing the app switches it off again, also without a restart.
    expect((await admin.delete("/api/v1/admin/oauth-apps/google")).status).toBe(204);
    expect((await request(app).get("/api/v1/auth-config")).body.google).toBe(false);
    expect((await request(app).post("/api/auth/sign-in/social").set("origin", origin).send({ provider: "google", callbackURL: `${webOrigin}/start` })).status).not.toBe(200);
    // Password sign-in is untouched.
    await request.agent(app).post("/api/auth/sign-in/email").set("origin", origin).send({ email: "bob@example.test", password: bobPassword }).expect(200);
  });
});
