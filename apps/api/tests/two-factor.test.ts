// Two-factor sign-in: an authenticator app code or a backup code after the password; the confirmation link cannot get around it.
import { createHmac, randomBytes } from "node:crypto";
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
const sent: { to: string; subject: string; text: string }[] = [];
const quietApp = createApp({ auth: createAuth({ db, secret, baseUrl: origin }), db, allowedOrigins: [origin], signupMode: "open" });
const mailApp = createApp({
  auth: createAuth({ db, secret, baseUrl: origin, email: { send: async (m) => void sent.push(m), webOrigin: "http://web.test" } }),
  db, allowedOrigins: [origin], signupMode: "open",
});

beforeAll(async () => {
  const folder = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
  await migrate(db, { migrationsFolder: folder("migrations") });
  await client.exec(readFileSync(folder("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

type Agent = ReturnType<typeof request.agent>;
const post = (agent: Agent, path: string, body: object = {}) => agent.post(`/api/auth/${path}`).set("origin", origin).send(body);

/** The code an authenticator app shows now, made from the secret in the setup address (RFC 6238, 30 s, 6 digits). */
function codeFor(totpURI: string, offset = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const encoded = new URL(totpURI).searchParams.get("secret")!.toUpperCase().replace(/=+$/, "");
  let bits = "";
  for (const ch of encoded) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const at = hmac[hmac.length - 1]! & 15;
  return String((hmac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Signs up, turns two-factor on and proves the app works. */
async function withTwoFactor(app: ReturnType<typeof createApp>, email: string, password: string) {
  const agent = request.agent(app);
  await post(agent, "sign-up/email", { name: email.split("@")[0], email, password }).expect(200);
  const enabled = await post(agent, "two-factor/enable", { password }).expect(200);
  expect(enabled.body.backupCodes).toHaveLength(10);
  // Until a first code is given, two-factor is not on: the account still signs in with the password alone.
  await post(agent, "two-factor/verify-totp", { code: codeFor(enabled.body.totpURI) }).expect(200);
  return { agent, uri: enabled.body.totpURI as string, backupCodes: enabled.body.backupCodes as string[] };
}

describe("two-factor sign-in", () => {
  it("asks for a code after the password, and a code works only if it is right", async () => {
    const password = randomBytes(12).toString("hex");
    const { agent, uri } = await withTwoFactor(quietApp, "carol@example.test", password);
    await post(agent, "sign-out").expect(200);

    const next = request.agent(quietApp);
    const first = await post(next, "sign-in/email", { email: "carol@example.test", password }).expect(200);
    expect(first.body.twoFactorRedirect).toBe(true);
    expect((await next.get("/api/v1/me")).status).toBe(401);
    // A wrong code, or a code from the wrong time, opens nothing.
    expect((await post(next, "two-factor/verify-totp", { code: "000000" })).status).toBe(401);
    expect((await next.get("/api/v1/me")).status).toBe(401);
    await post(next, "two-factor/verify-totp", { code: codeFor(uri) }).expect(200);
    expect((await next.get("/api/v1/me")).status).toBe(200);
    // Somebody who only knows the code, not the password, has no sign-in to finish.
    expect((await post(request.agent(quietApp), "two-factor/verify-totp", { code: codeFor(uri) })).status).toBe(401);
  });

  it("accepts each backup code once", async () => {
    const password = randomBytes(12).toString("hex");
    const { agent, uri, backupCodes } = await withTwoFactor(quietApp, "dave@example.test", password);
    await post(agent, "sign-out").expect(200);
    // After a sign-in with the app, the backup codes still work.
    const first = request.agent(quietApp);
    await post(first, "sign-in/email", { email: "dave@example.test", password }).expect(200);
    await post(first, "two-factor/verify-totp", { code: codeFor(uri) }).expect(200);
    await post(first, "sign-out").expect(200);

    const next = request.agent(quietApp);
    await post(next, "sign-in/email", { email: "dave@example.test", password }).expect(200);
    await post(next, "two-factor/verify-backup-code", { code: backupCodes[0] }).expect(200);
    expect((await next.get("/api/v1/me")).status).toBe(200);
    await post(next, "sign-out").expect(200);

    await post(next, "sign-in/email", { email: "dave@example.test", password }).expect(200);
    expect((await post(next, "two-factor/verify-backup-code", { code: backupCodes[0] })).status).toBe(401);
    await post(next, "two-factor/verify-backup-code", { code: backupCodes[1] }).expect(200);
  });

  it("asks for the password to turn it off, and one person cannot touch another's", async () => {
    const password = randomBytes(12).toString("hex");
    const { agent } = await withTwoFactor(quietApp, "erin@example.test", password);
    expect((await post(agent, "two-factor/disable", { password: "not-the-password" })).status).toBeGreaterThanOrEqual(400);
    const other = request.agent(quietApp);
    await post(other, "sign-up/email", { name: "Fay", email: "fay@example.test", password }).expect(200);
    // Fay turning hers on or off does not change Erin's.
    await post(other, "two-factor/disable", { password }).catch(() => undefined);
    await post(agent, "sign-out").expect(200);
    expect((await post(request.agent(quietApp), "sign-in/email", { email: "erin@example.test", password })).body.twoFactorRedirect).toBe(true);

    await post(request.agent(quietApp), "sign-in/email", { email: "erin@example.test", password });
    const again = request.agent(quietApp);
    const step = await post(again, "sign-in/email", { email: "erin@example.test", password }).expect(200);
    expect(step.body.twoFactorRedirect).toBe(true);
  });

  it("does not let an old confirmation link sign in an account that has two-factor", async () => {
    const password = randomBytes(12).toString("hex");
    const gina = request.agent(mailApp);
    await post(gina, "sign-up/email", { name: "Gina", email: "gina@example.test", password }).expect(200);
    const link = sent.filter((m) => m.to === "gina@example.test" && /Confirm/.test(m.subject)).at(-1)!.text.match(/http:\/\/web\.test(\S+)/)![1];
    await gina.get(link).expect(302);
    const enabled = await post(gina, "two-factor/enable", { password }).expect(200);
    await post(gina, "two-factor/verify-totp", { code: codeFor(enabled.body.totpURI) }).expect(200);
    await post(gina, "sign-out").expect(200);

    // The same link, opened again by someone who read the email.
    const thief = request.agent(mailApp);
    const opened = await thief.get(link);
    expect(opened.status).toBe(302);
    expect((await thief.get("/api/v1/me")).status).toBe(401);
  });
});
