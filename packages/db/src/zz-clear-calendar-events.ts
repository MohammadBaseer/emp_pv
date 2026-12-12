// One-off, not for commit: deletes every team calendar event (table calendar_events) in every organization.
// Without --yes it only counts. Recurring tasks, tasks and Google Calendar are not touched.
import pg from "pg";
import { databaseConfig } from "./config.js";

const yes = process.argv.includes("--yes");
const client = new pg.Client(databaseConfig());
await client.connect();
try {
  const orgs = (await client.query<{ id: string }>("select id from organizations")).rows;
  let total = 0;
  let synced = 0;
  await client.query("begin");
  for (const { id } of orgs) {
    // Row-level security is forced, so each organization is set the way the app does it.
    await client.query("select set_config('app.org_id', $1, true)", [id]);
    const counted = (await client.query<{ n: string; s: string }>("select count(*) as n, count(google_event_id) as s from calendar_events where organization_id = $1", [id])).rows[0];
    total += Number(counted.n);
    synced += Number(counted.s);
    if (yes) await client.query("delete from calendar_events where organization_id = $1", [id]);
  }
  if (yes) {
    await client.query("commit");
    console.log(`Deleted ${total} calendar events in ${orgs.length} organizations (${synced} of them were also in Google Calendar and stay there).`);
  } else {
    await client.query("rollback");
    console.log(`Found ${total} calendar events in ${orgs.length} organizations (${synced} also in Google Calendar). Nothing deleted. Run again with --yes to delete them.`);
  }
} catch (error) {
  await client.query("rollback").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
