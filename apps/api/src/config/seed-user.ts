import { databaseConfig } from "@uswah/db";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createAuth } from "./auth.js";
import { seedUser } from "./seed.js";

const pool = new pg.Pool(databaseConfig());
try {
  const auth = createAuth({
    db: drizzle(pool),
    secret: process.env.BETTER_AUTH_SECRET ?? "",
    baseUrl: process.env.BETTER_AUTH_URL ?? "http://localhost:4000",
  });
  const result = await seedUser(auth);
  console.log(result === "created" ? "User created" : "User already exists; password left unchanged");
} finally {
  await pool.end();
}
