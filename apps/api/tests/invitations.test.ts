// Invite-only onboarding, organization invitations and platform administration, on PGlite as the
// restricted database role (row-level security applies as in production).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { schema, withOrg } from "@uswah/db";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import { hashToken } from "../src/services/invitations.service.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const webOrigin = "http://localhost:3000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], webOrigin, platformAdminEmails: ["Admin@Platform.test"] });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
const password = () => randomBytes(12).toString("hex");
const tokenOf = (url: string) => url.split("/invite/")[1]!;

/** Creates an account server-side (as invitations and seeding do) and returns a signed-in agent. */
async function account(email: string) {
  const pw = password();
  await auth.api.signUpEmail({ body: { name: email, email, password: pw } });
  const agent = request.agent(app);
  expect((await agent.post("/api/auth/sign-in/email").set("origin", origin).send({ email, password: pw })).status).toBe(200);
  return agent;
}

let admin: Awaited<ReturnType<typeof account>>;
let outsider: Awaited<ReturnType<typeof account>>;
let owner: ReturnType<typeof request.agent>;
let orgId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
  admin = await account("admin@platform.test");
  outsider = await account("outsider@example.test");
});

afterAll(async () => {
  await client.close();
});

describe("sign-up mode", () => {
  it("closes public sign-up by default", async () => {
    const body = { name: "Eve", email: "eve@example.test", password: password() };
    const res = await request(app).post("/api/auth/sign-up/email").set("origin", origin).send(body);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("signup_closed");
    expect((await request(app).post("/api/auth/sign-up/email/").set("origin", origin).send(body)).status).toBe(403);
    expect((await request(app).get("/api/v1/auth-config")).body).toEqual({ signupMode: "invite_only", email: false, google: false });
  });

  it("allows public sign-up in open mode", async () => {
    const open = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open" });
    const res = await request(open).post("/api/auth/sign-up/email").set("origin", origin).send({ name: "Fay", email: "fay@example.test", password: password() });
    expect(res.status).toBe(200);
    expect((await request(open).get("/api/v1/auth-config")).body).toEqual({ signupMode: "open", email: false, google: false });
  });
});

describe("platform administration", () => {
  it("is hidden from everyone who is not a platform admin", async () => {
    expect((await outsider.get("/api/v1/admin/organizations")).status).toBe(404);
    expect((await outsider.post("/api/v1/admin/organizations").send({ name: "X", slug: "x", ownerEmail: "x@x.test" })).status).toBe(404);
    expect((await request(app).get("/api/v1/admin/organizations")).status).toBe(401);
    expect((await outsider.get("/api/v1/me")).body.isPlatformAdmin).toBe(false);
    expect((await admin.get("/api/v1/me")).body.isPlatformAdmin).toBe(true);
  });

  it("creates a customer organization with an owner invitation", async () => {
    const res = await admin.post("/api/v1/admin/organizations").send({ name: "Acme", slug: "acme", ownerEmail: " Owner@Acme.test " });
    expect(res.status).toBe(201);
    expect(res.body.invitation).toMatchObject({ email: "owner@acme.test", role: "owner" });
    expect(res.body.invitation.url).toMatch(new RegExp(`^${webOrigin}/invite/[A-Za-z0-9_-]{43}$`));
    orgId = res.body.id;
    // The admin is not a member of the customer's organization.
    expect((await admin.get(`/api/v1/orgs/${orgId}`)).status).toBe(404);
    const list = await admin.get("/api/v1/admin/organizations");
    expect(list.body.data).toEqual([expect.objectContaining({ id: orgId, name: "Acme", members: 0, pendingInvitations: 1 })]);
    expect((await admin.post("/api/v1/admin/organizations").send({ name: "Acme 2", slug: "acme", ownerEmail: "a@b.test" })).status).toBe(409);
    expect((await admin.post("/api/v1/admin/organizations").send({ name: "Bad", slug: "Bad Slug", ownerEmail: "nope" })).status).toBe(400);

    const token = tokenOf(res.body.invitation.url);
    const lookup = await request(app).get(`/api/v1/invitations/${token}`);
    expect(lookup.body).toMatchObject({ organization: { name: "Acme" }, email: "owner@acme.test", role: "owner", accountExists: false });

    // The new owner creates their account through the link and is signed in.
    owner = request.agent(app);
    expect((await owner.post(`/api/v1/invitations/${token}/accept`).send({})).status).toBe(400);
    const accepted = await owner.post(`/api/v1/invitations/${token}/accept`).send({ name: "Olivia Owner", password: password() });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toEqual({ organization: { id: orgId, name: "Acme" }, role: "owner" });
    const me = await owner.get("/api/v1/me");
    expect(me.body).toMatchObject({ email: "owner@acme.test", name: "Olivia Owner", organizations: [{ id: orgId, role: "owner" }] });

    // A link works once.
    expect((await request(app).get(`/api/v1/invitations/${token}`)).body.error.code).toBe("invitation_used");
    expect((await request(app).post(`/api/v1/invitations/${token}/accept`).send({ name: "X", password: password() })).status).toBe(410);
  });
});

describe("organization invitations", () => {
  async function inviteAs(agent: ReturnType<typeof request.agent>, email: string, role = "member") {
    return agent.post(`/api/v1/orgs/${orgId}/invitations`).send({ email, role });
  }
  async function join(email: string, role = "member") {
    const res = await inviteAs(owner, email, role);
    expect(res.status).toBe(201);
    const agent = request.agent(app);
    expect((await agent.post(`/api/v1/invitations/${tokenOf(res.body.url)}/accept`).send({ name: email, password: password() })).status).toBe(200);
    return agent;
  }

  it("lets owners and admins invite, but not members", async () => {
    const member = await join("member@acme.test", "member");
    expect((await inviteAs(member, "someone@acme.test")).status).toBe(403);
    const orgAdmin = await join("admin@acme.test", "admin");
    expect((await inviteAs(orgAdmin, "teammate@acme.test", "viewer")).status).toBe(201);
    expect((await inviteAs(orgAdmin, "co-owner@acme.test", "owner")).status).toBe(403);
    expect((await inviteAs(owner, "co-owner@acme.test", "owner")).status).toBe(201);
    expect((await inviteAs(owner, "owner@acme.test")).status).toBe(409); // already a member
    expect((await inviteAs(owner, "not-an-email")).status).toBe(400);

    const members = await member.get(`/api/v1/orgs/${orgId}/members`);
    expect(members.body.data.map((m: { email: string }) => m.email).sort()).toEqual(["admin@acme.test", "member@acme.test", "owner@acme.test"]);
    expect((await member.get(`/api/v1/orgs/${orgId}/invitations`)).status).toBe(403);
    const pending = await owner.get(`/api/v1/orgs/${orgId}/invitations`);
    expect(pending.body.data.map((i: { email: string }) => i.email).sort()).toEqual(["co-owner@acme.test", "teammate@acme.test"]);
  });

  it("asks existing accounts to sign in, and only as the invited person", async () => {
    const existing = await account("existing@example.test");
    const res = await inviteAs(owner, "existing@example.test", "viewer");
    const token = tokenOf(res.body.url);
    expect((await request(app).get(`/api/v1/invitations/${token}`)).body.accountExists).toBe(true);
    const signedOut = await request(app).post(`/api/v1/invitations/${token}/accept`).send({ name: "X", password: password() });
    expect(signedOut.status).toBe(401);
    expect(signedOut.body.error.code).toBe("sign_in_required");
    const wrong = await outsider.post(`/api/v1/invitations/${token}/accept`).send({});
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe("wrong_account");
    expect((await existing.post(`/api/v1/invitations/${token}/accept`).send({})).status).toBe(200);
    expect((await existing.get("/api/v1/me")).body.organizations).toEqual([expect.objectContaining({ id: orgId, role: "viewer" })]);
  });

  it("revokes, replaces and expires invitations", async () => {
    const first = await inviteAs(owner, "late@acme.test");
    const second = await inviteAs(owner, "late@acme.test");
    expect((await request(app).get(`/api/v1/invitations/${tokenOf(first.body.url)}`)).body.error.code).toBe("invitation_revoked");

    expect((await owner.delete(`/api/v1/orgs/${orgId}/invitations/${second.body.id}`)).status).toBe(204);
    expect((await owner.delete(`/api/v1/orgs/${orgId}/invitations/${second.body.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/invitations/${tokenOf(second.body.url)}`)).status).toBe(410);

    const third = await inviteAs(owner, "slow@acme.test");
    await withOrg(db, orgId, (tx) => tx.update(schema.invitations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.invitations.id, third.body.id)));
    const expired = await request(app).post(`/api/v1/invitations/${tokenOf(third.body.url)}/accept`).send({ name: "S", password: password() });
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe("invitation_expired");
    expect((await request(app).get("/api/v1/invitations/not-a-token")).status).toBe(404);
    expect((await request(app).get(`/api/v1/invitations/${"A".repeat(43)}`)).status).toBe(404);
  });

  it("stores only a hash of the link token", async () => {
    const res = await inviteAs(owner, "hash@acme.test");
    const [row] = await withOrg(db, orgId, (tx) => tx.select().from(schema.invitations).where(eq(schema.invitations.id, res.body.id)));
    const token = tokenOf(res.body.url);
    expect(row!.tokenHash).toBe(hashToken(token));
    expect(row!.tokenHash).not.toContain(token);
  });

  it("keeps other organizations out", async () => {
    const other = (await outsider.post("/api/v1/orgs").set("origin", origin).send({ name: "Other", slug: "other" })).body.id;
    const res = await inviteAs(owner, "private@acme.test");
    expect((await outsider.get(`/api/v1/orgs/${orgId}/invitations`)).status).toBe(404);
    expect((await outsider.get(`/api/v1/orgs/${orgId}/members`)).status).toBe(404);
    expect((await outsider.post(`/api/v1/orgs/${orgId}/invitations`).send({ email: "x@x.test" })).status).toBe(404);
    // An invitation ID from Acme cannot be revoked through another organization.
    expect((await outsider.delete(`/api/v1/orgs/${other}/invitations/${res.body.id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/invitations/${tokenOf(res.body.url)}`)).status).toBe(200);
  });

  it("rejects accepting from a foreign origin", async () => {
    const res = await inviteAs(owner, "origin@acme.test");
    const foreign = await request(app).post(`/api/v1/invitations/${tokenOf(res.body.url)}/accept`).set("origin", "https://evil.example").send({ name: "E", password: password() });
    expect(foreign.status).toBe(403);
  });
});

describe("invitation email", () => {
  it("emails the link when a mailer is set, and keeps the invitation if sending fails", async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    let broken = false;
    const mailing = createApp({
      auth, db, allowedOrigins: [origin], webOrigin, platformAdminEmails: ["mailadmin@platform.test"],
      mailer: async (message) => {
        if (broken) throw new Error("Invalid login");
        sent.push(message);
      },
    });
    const pw = password();
    await auth.api.signUpEmail({ body: { name: "M", email: "mailadmin@platform.test", password: pw } });
    const agent = request.agent(mailing);
    await agent.post("/api/auth/sign-in/email").set("origin", origin).send({ email: "mailadmin@platform.test", password: pw }).expect(200);

    const customer = await agent.post("/api/v1/admin/organizations").send({ name: "Mail Co", slug: "mail-co", ownerEmail: "boss@mail.test" });
    expect(customer.body.invitation.emailed).toBe(true);
    expect(sent[0]).toMatchObject({ to: "boss@mail.test", subject: "You are invited to Mail Co on Uswah" });
    expect(sent[0]!.text).toContain(customer.body.invitation.url);

    const own = (await agent.post("/api/v1/orgs").send({ name: "Own Co", slug: "own-co" })).body.id;
    const invited = await agent.post(`/api/v1/orgs/${own}/invitations`).send({ email: "kim@mail.test" });
    expect(invited.body).toMatchObject({ emailed: true, role: "member" });
    expect(sent[1]!.text).toContain(invited.body.url);
    // Another organization's admin cannot make Uswah send anything for this one.
    expect((await outsider.post(`/api/v1/orgs/${own}/invitations`).send({ email: "spam@mail.test" })).status).toBe(404);
    expect(sent).toHaveLength(2);

    broken = true;
    const failed = await agent.post(`/api/v1/orgs/${own}/invitations`).send({ email: "lee@mail.test" });
    expect(failed.status).toBe(201);
    expect(failed.body.emailed).toBe(false);
    expect((await request(mailing).get(`/api/v1/invitations/${tokenOf(failed.body.url)}`)).status).toBe(200);
  });
});
