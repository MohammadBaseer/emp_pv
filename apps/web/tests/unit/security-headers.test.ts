import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { securityHeaders } from "../../src/security-headers";

describe("security headers", () => {
  const value = (key: string) => securityHeaders.find((h) => h.key === key)?.value ?? "";
  it("stop other sites from framing the app", () => {
    assert.match(value("Content-Security-Policy"), /frame-ancestors 'none'/);
    assert.equal(value("X-Frame-Options"), "DENY");
  });
  it("stop type guessing and forms posted elsewhere", () => {
    assert.equal(value("X-Content-Type-Options"), "nosniff");
    // Only GitHub may receive a form: the GitHub setup posts to it.
    assert.match(value("Content-Security-Policy"), /form-action 'self' https:\/\/github\.com(;|$)/);
    assert.match(value("Content-Security-Policy"), /object-src 'none'/);
  });
});
