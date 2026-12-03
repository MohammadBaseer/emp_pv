import { databaseConfig } from "@crew/db";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";

const port = Number(process.env.PORT ?? 4000);
const pool = new pg.Pool(databaseConfig());
const auth = createAuth({
  db: drizzle(pool),
  secret: process.env.BETTER_AUTH_SECRET ?? "",
  baseUrl: process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`,
  trustedOrigins: [process.env.WEB_ORIGIN ?? "http://localhost:3000"],
});

const server = createApp({ auth }).listen(port, (error?: Error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void pool.end()));
}
