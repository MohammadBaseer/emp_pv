// Password reset and email confirmation, with the emails kept instead of sent.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const sent: { to: string; subject: string; text: string }[] = [];
const auth = createAuth({ db, secret, baseUrl: origin, email: { send: async (m) => void sent.push(m), webOrigin: "http://web.test" } });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open" });
const quiet = createApp({ auth: createAuth({ db, secret, baseUrl: origin }), db, allowedOrigins: [origin] });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
});
afterAll(async () => {
  await client.close();
});

const post = (agent: ReturnType<typeof request.agent>, path: string, body: object) => agent.post(`/api/auth/${path}`).set("origin", origin).send(body);
const mail = async (subject: RegExp) => vi.waitFor(() => {
  const found = sent.filter((m) => subject.test(m.subject)).at(-1);
  expect(found).toBeDefined();
  return found!;
});

describe("account emails", () => {
  it("says whether email can be sent", async () => {
    expect((await request(app).get("/api/v1/auth-config")).body.email).toBe(true);
    expect((await request(quiet).get("/api/v1/auth-config")).body.email).toBe(false);
  });

  it("confirms an address, and resets a password once, signing out everywhere", async () => {
    const [first, second] = [randomBytes(12).toString("hex"), randomBytes(12).toString("hex")];
    const alice = request.agent(app);
    await post(alice, "sign-up/email", { name: "Alice", email: "alice@example.test", password: first }).expect(200);
    // Signing up does not sign in: the address must be confirmed first.
    expect((await alice.get("/api/v1/me")).status).toBe(401);
    const blocked = await post(alice, "sign-in/email", { email: "alice@example.test", password: first });
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("EMAIL_NOT_VERIFIED");
    // Trying again sent a new link; opening it confirms the address and signs the person in.
    await vi.waitFor(() => expect(sent.filter((m) => /Confirm/.test(m.subject) && m.to === "alice@example.test").length).toBeGreaterThanOrEqual(2));
    const confirmation = (await mail(/Confirm/)).text.match(/http:\/\/web\.test(\S+)/)![1];
    await alice.get(confirmation).expect(302);
    const me = await alice.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(me.body.emailVerified).toBe(true);

    // An unknown address gets the same answer and no email.
    const stranger = request.agent(app);
    const unknown = await post(stranger, "request-password-reset", { email: "nobody@example.test" }).expect(200);
    const known = await post(stranger, "request-password-reset", { email: "alice@example.test" }).expect(200);
    expect(known.body).toEqual(unknown.body);
    const reset = await mail(/Reset/);
    expect(sent.filter((m) => m.to === "nobody@example.test")).toEqual([]);
    const token = decodeURIComponent(reset.text.match(/http:\/\/web\.test\/reset-password\?token=(\S+)/)![1]);

    await post(stranger, "reset-password", { token, newPassword: "short" }).expect(400);
    await post(stranger, "reset-password", { token, newPassword: second }).expect(200);
    await post(stranger, "reset-password", { token, newPassword: second }).expect(400);
    expect((await alice.get("/api/v1/me")).status).toBe(401);
    await post(stranger, "sign-in/email", { email: "alice@example.test", password: first }).expect(401);
    await post(stranger, "sign-in/email", { email: "alice@example.test", password: second }).expect(200);
  });
});
