import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth } from "../src/config/auth.js";
import { seedUser } from "../src/config/seed.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: "http://localhost:4000" });
const env = { SEED_USER_NAME: "Seed", SEED_USER_EMAIL: "Seed@example.test", SEED_USER_PASSWORD: randomBytes(12).toString("hex") };

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
});

afterAll(async () => {
  await client.close();
});

describe("seedUser", () => {
  it("creates the user once", async () => {
    expect(await seedUser(auth, env)).toBe("created");
    expect(await seedUser(auth, env)).toBe("exists");
  });

  it("names the missing variable", async () => {
    await expect(seedUser(auth, { ...env, SEED_USER_PASSWORD: "" })).rejects.toThrow("SEED_USER_PASSWORD");
  });
});
