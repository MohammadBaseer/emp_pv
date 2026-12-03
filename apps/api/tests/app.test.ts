import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const app = createApp();

describe("api", () => {
  it("responds ok to the health check with a request id", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
    expect(res.body).toEqual({ status: "ok" });
  });

  it("returns the standard error shape for unknown routes", async () => {
    const res = await request(app).get("/api/v1/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
    expect(res.body.error.requestId).toBe(res.headers["x-request-id"]);
  });

  it("treats malformed JSON as a 400, not a 500", async () => {
    const res = await request(app).post("/api/v1/health").set("content-type", "application/json").send("{");
    expect(res.status).toBe(400);
  });
});
