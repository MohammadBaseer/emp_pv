// Guard for future changes: a table that holds tenant data must be protected by row-level security.
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const client = new PGlite({ extensions: { citext } });

beforeAll(async () => {
  await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
});
afterAll(async () => {
  await client.close();
});

describe("tenant tables", () => {
  it("all enable and force row-level security and have a policy", async () => {
    const { rows } = await client.query<{ name: string; safe: boolean }>(`
      select c.relname as name,
             c.relrowsecurity and c.relforcerowsecurity and exists (select 1 from pg_policy p where p.polrelid = c.oid) as safe
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (c.relname = 'organizations'
             or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped))
      order by 1`);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.safe).map((r) => r.name)).toEqual([]);
  });
});
