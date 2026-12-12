// One-off, not for commit: empties every table in the database except the sign-in tables.
//
//   Without --yes it only lists what it would empty (and how many rows each has). Nothing is changed.
//   --yes            empty them, in one transaction (all or nothing).
//   --keep=a,b,c     tables to keep instead of the default list below.
//
// The migration history (schema "drizzle") and the structure of the tables are never touched. Files and anything outside
// PostgreSQL (Google Calendar, GitHub, Slack, ...) are not touched either.
import pg from "pg";
import { databaseConfig } from "./config.js";

// People can still sign in (users, their passwords and two-step codes) and the platform admins stay. Everything else goes:
// organizations, members, projects, employees, tasks, calendar, tool connections, keys entered in the app, and so on.
const DEFAULT_KEEP = ["users", "accounts", "sessions", "two_factors", "verifications", "platform_admins"];

const yes = process.argv.includes("--yes");
const keepArg = process.argv.find((a) => a.startsWith("--keep="));
const keep = new Set((keepArg ? keepArg.slice("--keep=".length).split(",") : DEFAULT_KEEP).map((t) => t.trim()).filter(Boolean));

const client = new pg.Client(databaseConfig());
await client.connect();
try {
  const all = (await client.query<{ tablename: string }>("select tablename from pg_tables where schemaname = 'public' order by tablename")).rows.map((r) => r.tablename);
  const unknown = [...keep].filter((t) => !all.includes(t));
  if (unknown.length) throw new Error(`These tables to keep do not exist: ${unknown.join(", ")}`);
  const clear = all.filter((t) => !keep.has(t));
  if (!clear.length) throw new Error("Nothing to empty");

  const counts: [string, number][] = [];
  for (const t of clear) counts.push([t, Number((await client.query(`select count(*) as n from "${t}"`)).rows[0].n)]);
  console.log(`Keeping (${keep.size}): ${[...keep].join(", ")}`);
  console.log(`Emptying (${clear.length}):`);
  for (const [t, n] of counts) console.log(`  ${t}: ${n} rows`);

  if (!yes) {
    console.log("\nNothing deleted. Run again with --yes to empty these tables.");
  } else {
    await client.query("begin");
    // One statement for all of them, so that tables that point at each other go together. No CASCADE: if a table that is kept
    // points at one that is emptied, this fails and nothing is changed, instead of emptying the kept table too.
    await client.query(`truncate table ${clear.map((t) => `"${t}"`).join(", ")} restart identity`);
    await client.query("commit");
    console.log(`\nEmptied ${clear.length} tables.`);
  }
} catch (error) {
  await client.query("rollback").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
