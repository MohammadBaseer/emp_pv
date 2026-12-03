// Throwaway API for the web end-to-end tests: in-memory database, one seeded user.
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/auth.js";
import { seedUser } from "../src/seed.js";

const port = Number(process.env.PORT ?? 4100);
const db = drizzle(new PGlite({ extensions: { citext } }));
await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
const auth = createAuth({
  db,
  secret: randomBytes(32).toString("hex"),
  baseUrl: `http://localhost:${port}`,
  trustedOrigins: [process.env.WEB_ORIGIN ?? "http://localhost:3000"],
});
await seedUser(auth);
const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000";
createApp({
  auth,
  db,
  llm: { model: "fake", generate: async ({ prompt }) => {
    // Slow enough for the browser test to see the employee working.
    await new Promise((resolve) => setTimeout(resolve, 6000));
    if (prompt.startsWith("Task: Split the launch")) {
      return { text: "", toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Draft the announcement" }] } }], inputTokens: 1, outputTokens: 1 };
    }
    return { text: "Here is the finished release plan.", inputTokens: 1, outputTokens: 1 };
  } },
  allowedOrigins: [webOrigin],
  webOrigin,
  platformAdminEmails: (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(","),
}).listen(port);
