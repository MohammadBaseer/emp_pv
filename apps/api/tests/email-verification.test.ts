// Signing in needs a confirmed address when the server can send email; invitations and the owner's seeded account
// count as confirmed, and without email nothing is required.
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
import { seedUser } from "../src/config/seed.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const sent: { to: string; subject: string; text: string }[] = [];
const withEmail = createAuth({ db, secret, baseUrl: origin, email: { send: async (m) => void sent.push(m), webOrigin: "http://web.test" } });
const withoutEmail = createAuth({ db, secret, baseUrl: origin });
const app = createApp({ auth: withEmail, db, allowedOrigins: [origin], signupMode: "open", platformAdminEmails: ["admin@platform.test"] });
const quiet = createApp({ auth: withoutEmail, db, allowedOrigins: [origin], signupMode: "open" });

beforeAll(async () => {
  const folder = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
  await migrate(db, { migrationsFolder: folder("migrations") });
  await client.exec(readFileSync(folder("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

const post = (agent: ReturnType<typeof request.agent>, path: string, body: object) => agent.post(`/api/auth/${path}`).set("origin", origin).send(body);

describe("required email confirmation", () => {
  it("blocks sign-in until the address is confirmed, and offers nothing when email is off", async () => {
    const password = randomBytes(12).toString("hex");
    const bob = request.agent(app);
    await post(bob, "sign-up/email", { name: "Bob", email: "bob@example.test", password }).expect(200);
    for (const attempt of [post(bob, "sign-in/email", { email: "bob@example.test", password }), post(request.agent(app), "sign-in/email", { email: "bob@example.test", password })]) {
      const answer = await attempt;
      expect(answer.status).toBe(403);
      expect(answer.body.code).toBe("EMAIL_NOT_VERIFIED");
    }
    // A wrong password is still a plain refusal, so nobody learns whether an address is waiting to be confirmed.
    expect((await post(request.agent(app), "sign-in/email", { email: "bob@example.test", password: "not-the-password" })).status).toBe(401);

    // Without email nothing can be confirmed, so nothing is required.
    const carol = request.agent(quiet);
    await post(carol, "sign-up/email", { name: "Carol", email: "carol@example.test", password }).expect(200);
    expect((await carol.get("/api/v1/me")).status).toBe(200);
  });

  it("counts the owner's seeded account as confirmed", async () => {
    const password = randomBytes(12).toString("hex");
    expect(await seedUser(withEmail, { SEED_USER_NAME: "Owner", SEED_USER_EMAIL: "owner@example.test", SEED_USER_PASSWORD: password })).toBe("created");
    const owner = request.agent(app);
    await post(owner, "sign-in/email", { email: "owner@example.test", password }).expect(200);
    expect((await owner.get("/api/v1/me")).body).toMatchObject({ email: "owner@example.test", emailVerified: true });
  });

  it("signs in a person who accepts an invitation, with the address confirmed", async () => {
    const password = randomBytes(12).toString("hex");
    await withEmail.api.signUpEmail({ body: { name: "Admin", email: "admin@platform.test", password } });
    await (await withEmail.$context).internalAdapter.updateUserByEmail("admin@platform.test", { emailVerified: true });
    const admin = request.agent(app);
    await post(admin, "sign-in/email", { email: "admin@platform.test", password }).expect(200);
    const created = await admin.post("/api/v1/admin/organizations").send({ name: "Acme", slug: "acme", ownerEmail: "owner@acme.test" });
    expect(created.status).toBe(201);
    const token = created.body.invitation.url.split("/invite/")[1] as string;

    // The link was sent to the address, so opening it counts as confirming it, and the new owner is signed in at once.
    const owner = request.agent(app);
    const ownerPassword = randomBytes(12).toString("hex");
    expect((await owner.post(`/api/v1/invitations/${token}/accept`).send({ name: "Olivia Owner", password: ownerPassword })).status).toBe(200);
    const me = await owner.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: "owner@acme.test", emailVerified: true });
    // And the password works for a later sign-in.
    await post(request.agent(app), "sign-in/email", { email: "owner@acme.test", password: ownerPassword }).expect(200);
  });
});
