// Error reporting: set up by a super admin, errors cleaned before they leave, and nothing sent without a DSN.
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
import { parseDsn, scrub } from "../src/services/error-reporter.service.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const auth = createAuth({ db, secret, baseUrl: origin });
const key = "a".repeat(32);
const dsn = `https://${key}@o123.ingest.de.sentry.io/456`;
const sentry = vi.fn<typeof fetch>(async () => new Response("{}"));
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", secret, platformAdminEmails: ["boss@example.test"], sentryFetch: sentry });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

describe("cleaning an error before it leaves", () => {
  it("takes out tokens, passwords, addresses and email addresses", () => {
    const dirty = `Failed for sam@client.test with Bearer abc.def-123 and glpat-${"x".repeat(26)} at postgres://admin:hunter2@db.internal:5432/app calling https://api.test/x?code=12345 key ${"k".repeat(48)}`;
    const clean = scrub(dirty);
    for (const secretText of ["sam@client.test", "abc.def-123", "glpat-x", "hunter2", "code=12345", "k".repeat(48)]) expect(clean).not.toContain(secretText);
    expect(clean).toContain("https://api.test/x?[removed]");
  });
  it("accepts only a Sentry address", () => {
    expect(parseDsn(dsn)).toEqual({ key, host: "o123.ingest.de.sentry.io", project: "456" });
    for (const bad of [`http://${key}@o1.ingest.sentry.io/4`, `https://${key}@evil.test/4`, `https://${key}@sentry.io.evil.test/4`, `https://${key}@localhost/4`, `https://${key}:pw@o1.ingest.sentry.io/4`, "not a url"]) {
      expect(parseDsn(bad), bad).toBeUndefined();
    }
  });
});

describe("error reporting", () => {
  it("is set up by a super admin and receives errors from the browser", async () => {
    const boss = request.agent(app);
    const other = request.agent(app);
    for (const [agent, name] of [[boss, "boss"], [other, "other"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    // The listed address counts as a platform admin once it is confirmed.
    await client.exec("RESET ROLE");
    await client.query("update users set email_verified = true where email = 'boss@example.test'");
    await client.exec("SET ROLE uswah_app");
    const report = () => other.post("/api/v1/client-errors").set("origin", origin).send({ name: "TypeError", message: "x is undefined for sam@client.test", stack: "TypeError: x\n    at render (https://app.test/page.js:10:5)", page: "/p/11111111-1111-4111-8111-111111111111/tools?token=abc" });

    // Without a DSN nothing is sent anywhere.
    expect((await report()).status).toBe(202);
    expect((await request(app).post("/api/v1/client-errors").send({ name: "E", message: "m" })).status).toBe(401);
    expect((await boss.get("/api/v1/admin/error-reporting")).body).toEqual({ available: true, host: null });
    expect(sentry).not.toHaveBeenCalled();

    for (const attempt of [other.get("/api/v1/admin/error-reporting"), other.put("/api/v1/admin/error-reporting").set("origin", origin).send({ dsn }), other.delete("/api/v1/admin/error-reporting").set("origin", origin), other.post("/api/v1/admin/error-reporting/test").set("origin", origin)]) {
      expect((await attempt).status).toBe(404);
    }
    expect((await boss.put("/api/v1/admin/error-reporting").set("origin", origin).send({ dsn: `https://${key}@evil.test/1` })).status).toBe(400);
    expect((await boss.put("/api/v1/admin/error-reporting").set("origin", origin).send({ dsn })).body).toEqual({ host: "o123.ingest.de.sentry.io" });
    expect(JSON.stringify((await boss.get("/api/v1/admin/error-reporting")).body)).not.toContain(key);

    expect((await boss.post("/api/v1/admin/error-reporting/test").set("origin", origin)).body.ok).toBe(true);
    await report().expect(202);
    await vi.waitFor(() => expect(sentry).toHaveBeenCalledTimes(2));
    const [url, init] = sentry.mock.calls[1];
    expect(String(url)).toBe("https://o123.ingest.de.sentry.io/api/456/envelope/");
    const sent = String(init!.body);
    expect(sent).toContain("x is undefined for [email]");
    expect(sent).toContain('"page":"/p/:id/tools"');
    expect(sent).not.toContain("sam@client.test");
    expect(sent).not.toContain("token=abc");

    // A flood is cut off.
    for (let i = 0; i < 40; i++) await report();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sentry.mock.calls.length).toBeLessThanOrEqual(30);

    expect((await boss.delete("/api/v1/admin/error-reporting").set("origin", origin)).status).toBe(204);
    const before = sentry.mock.calls.length;
    await report().expect(202);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sentry).toHaveBeenCalledTimes(before);
  });
});
