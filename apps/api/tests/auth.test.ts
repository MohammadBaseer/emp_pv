// Real migrations and Better Auth on PGlite (in-process Postgres).
import { randomBytes } from "node:crypto";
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
const app = createApp({ signupMode: "open", db, auth: createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin }) });
const user = { name: "Test User", email: "user@example.test", password: randomBytes(12).toString("hex") };
const post = (path: string) => request(app).post(`/api/auth${path}`).set("origin", origin);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
});

afterAll(async () => {
  await client.close();
});

describe("authentication", () => {
  it("rejects /me without a session", async () => {
    const res = await request(app).get("/api/v1/me");
    expect(res.status).toBe(401);
  });

  it("signs up, reads the session, and signs out", async () => {
    const agent = request.agent(app);
    const signUp = await agent.post("/api/auth/sign-up/email").set("origin", origin).send(user);
    expect(signUp.status).toBe(200);

    const me = await agent.get("/api/v1/me");
    expect(me.body).toMatchObject({ email: user.email, name: user.name });

    expect((await agent.post("/api/auth/sign-out").set("origin", origin).send({})).status).toBe(200);
    expect((await agent.get("/api/v1/me")).status).toBe(401);
  });

  it("signs in with the right password only", async () => {
    expect((await post("/sign-in/email").send({ email: user.email, password: `${user.password}x` })).status).toBe(401);
    const ok = await post("/sign-in/email").send({ email: user.email, password: user.password });
    expect(ok.status).toBe(200);
    expect(ok.headers["set-cookie"]?.[0]).toContain("HttpOnly");
  });

  it("stores a hash, never the password", async () => {
    const { rows } = await client.query<{ password: string }>("select password from accounts");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.password).not.toContain(user.password);
  });

  it("rejects short passwords and duplicate emails", async () => {
    expect((await post("/sign-up/email").send({ ...user, email: "other@example.test", password: "short" })).status).toBe(400);
    expect((await post("/sign-up/email").send(user)).status).toBe(422);
  });
});
