import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { databaseConfig } from "../src/config.js";

const base = { DATABASE_HOST: "h", DATABASE_NAME: "d", DATABASE_USER: "u", DATABASE_PASSWORD: "p@ss#word" };

describe("databaseConfig", () => {
  it("verifies TLS by default and passes the password through unchanged", () => {
    const config = databaseConfig(base);
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
    expect(config.password).toBe("p@ss#word");
    expect(config.port).toBe(5432);
  });

  it("keeps verification on with a private CA", () => {
    // Any readable file will do: only the wiring is under test.
    const ca = fileURLToPath(import.meta.url);
    const { ssl } = databaseConfig({ ...base, DATABASE_SSL_CA: ca });
    expect(ssl).toMatchObject({ rejectUnauthorized: true, ca: expect.stringContaining("databaseConfig") });
  });

  it("allows TLS to be disabled explicitly", () => {
    expect(databaseConfig({ ...base, DATABASE_SSL: "false" }).ssl).toBe(false);
  });

  it("names the missing variable", () => {
    expect(() => databaseConfig({ ...base, DATABASE_PASSWORD: "" })).toThrow("DATABASE_PASSWORD");
  });
});
