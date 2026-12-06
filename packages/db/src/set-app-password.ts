// `pnpm --filter @uswah/db run db:app-password`: gives the API's restricted account a new random
// password and saves it in apps/api/.env. The password is never printed.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { databaseConfig } from "./config.js";

const ROLE = "uswah_app";
const file = fileURLToPath(new URL("../../../apps/api/.env", import.meta.url));
// Hex only, so it needs no quoting in SQL or in the .env file.
const password = randomBytes(24).toString("hex");

const admin = new pg.Client(databaseConfig());
await admin.connect();
try {
  const { rows } = await admin.query("select rolsuper or rolbypassrls as unsafe from pg_roles where rolname = $1", [ROLE]);
  if (!rows.length) throw new Error(`The account ${ROLE} does not exist. See packages/db/sql/app-role.sql.`);
  if (rows[0].unsafe) throw new Error(`The account ${ROLE} bypasses row-level security, so it must not be used.`);

  const before = readFileSync(file, "utf8");
  await admin.query(`ALTER ROLE ${ROLE} WITH LOGIN PASSWORD '${password}'`);

  const newline = before.includes("\r\n") ? "\r\n" : "\n";
  const lines = before.split(/\r?\n/).filter((line) => !/^\s*DATABASE_APP_(USER|PASSWORD)\s*=/.test(line));
  while (lines.at(-1) === "") lines.pop();
  writeFileSync(file, [...lines, `DATABASE_APP_USER=${ROLE}`, `DATABASE_APP_PASSWORD=${password}`, ""].join(newline));
} finally {
  await admin.end();
}

// Proves that the API will be able to sign in.
const app = new pg.Client({ ...databaseConfig(), user: ROLE, password });
await app.connect();
await app.end();
console.log(`Done: ${ROLE} has a new password, saved in apps/api/.env, and it can sign in. Restart the API.`);
