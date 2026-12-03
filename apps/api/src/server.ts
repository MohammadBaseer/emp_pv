import { databaseConfig } from "@crew/db";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";

const port = Number(process.env.PORT ?? 4000);
const pool = new pg.Pool(databaseConfig());
// Prefer the restricted account (packages/db/sql/app-role.sql); migrations keep using DATABASE_USER.
if (process.env.DATABASE_APP_USER) {
  pool.options.user = process.env.DATABASE_APP_USER;
  pool.options.password = process.env.DATABASE_APP_PASSWORD;
}
const db = drizzle(pool);
const { rows } = await pool.query("select rolsuper or rolbypassrls as unsafe from pg_roles where rolname = current_user");
if (rows[0]?.unsafe) {
  const message = "The database account bypasses row-level security. See packages/db/sql/app-role.sql.";
  if (process.env.NODE_ENV === "production") throw new Error(message);
  console.warn(`WARNING: ${message}`);
}

const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const baseUrl = process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`;
const auth = createAuth({
  db,
  secret: process.env.BETTER_AUTH_SECRET ?? "",
  baseUrl,
  trustedOrigins: [webOrigin],
});

const server = createApp({ auth, db, allowedOrigins: [webOrigin, baseUrl] }).listen(port, (error?: Error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void pool.end()));
}
