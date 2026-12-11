import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { API_SECURITY_HEADERS } from "../src/middleware/security-headers.js";

describe("security headers", () => {
  const app = createApp({});
  it("are on answers, errors and redirects alike", async () => {
    for (const path of ["/api/v1/health", "/api/v1/me", "/no/such/route"]) {
      const res = await request(app).get(path);
      for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) expect(res.headers[name.toLowerCase()], `${name} on ${path}`).toBe(value);
    }
  });
  it("forbid framing and guessing types", () => {
    expect(API_SECURITY_HEADERS["X-Frame-Options"]).toBe("DENY");
    expect(API_SECURITY_HEADERS["X-Content-Type-Options"]).toBe("nosniff");
    expect(API_SECURITY_HEADERS["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });
});
