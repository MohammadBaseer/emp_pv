// Per-address request limits: general and for the calls that start AI work, counted per real address behind a proxy.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { isHeavy } from "../src/middleware/rate-limit.js";

describe("rate limits", () => {
  it("knows which calls are heavy", () => {
    expect(isHeavy("POST", "/orgs/o/employees/e/chat")).toBe(true);
    expect(isHeavy("POST", "/orgs/o/projects/p/documents/from-url")).toBe(true);
    expect(isHeavy("POST", "/orgs/o/tasks/t/runs")).toBe(true);
    expect(isHeavy("GET", "/orgs/o/employees/e/chat")).toBe(false);
    expect(isHeavy("POST", "/orgs/o/employees/e/chat/archive")).toBe(false);
    expect(isHeavy("POST", "/orgs/o/employees")).toBe(false);
  });

  it("answers 429 in the usual form once an address is over the limit", async () => {
    const app = createApp({ rateLimits: { perMinute: 3, heavyPerMinute: 2 } });
    for (let i = 0; i < 3; i++) await request(app).get("/api/v1/health").expect(200);
    const limited = await request(app).get("/api/v1/health");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("rate_limited");
    expect(limited.headers["retry-after"]).toBe("60");
  });

  it("limits the heavy calls harder, and not the light ones", async () => {
    const app = createApp({ rateLimits: { perMinute: 100, heavyPerMinute: 2 } });
    const chat = "/api/v1/orgs/00000000-0000-0000-0000-000000000000/employees/00000000-0000-0000-0000-000000000001/chat";
    // The call itself goes nowhere in this bare app (404), but it still counts.
    await request(app).post(chat).send({ message: "hi" }).expect(404);
    await request(app).post(chat).send({ message: "hi" }).expect(404);
    expect((await request(app).post(chat).send({ message: "hi" })).status).toBe(429);
    await request(app).get("/api/v1/health").expect(200);
  });

  it("counts each person by the address a trusted proxy reports, and ignores that header otherwise", async () => {
    const behind = createApp({ rateLimits: { perMinute: 2, heavyPerMinute: 2 }, trustProxy: 1 });
    for (const ip of ["10.0.0.1", "10.0.0.2"]) {
      await request(behind).get("/api/v1/health").set("x-forwarded-for", ip).expect(200);
      await request(behind).get("/api/v1/health").set("x-forwarded-for", ip).expect(200);
      expect((await request(behind).get("/api/v1/health").set("x-forwarded-for", ip)).status).toBe(429);
    }
    // Without a trusted proxy, a client cannot get a fresh allowance by inventing an address.
    const open = createApp({ rateLimits: { perMinute: 2, heavyPerMinute: 2 } });
    await request(open).get("/api/v1/health").set("x-forwarded-for", "1.1.1.1").expect(200);
    await request(open).get("/api/v1/health").set("x-forwarded-for", "2.2.2.2").expect(200);
    expect((await request(open).get("/api/v1/health").set("x-forwarded-for", "3.3.3.3")).status).toBe(429);
  });

  it("is off unless asked for", async () => {
    const app = createApp();
    for (let i = 0; i < 30; i++) await request(app).get("/api/v1/health").expect(200);
  });
});
