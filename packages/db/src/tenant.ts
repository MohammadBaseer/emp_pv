import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from "drizzle-orm/pg-core";
import type { ExtractTablesWithRelations } from "drizzle-orm";

type Schema = Record<string, unknown>;

/** Runs `work` in a transaction that row-level security limits to one organisation. */
export function withOrg<H extends PgQueryResultHKT, S extends Schema, T>(
  db: PgDatabase<H, S>,
  organizationId: string,
  work: (tx: PgTransaction<H, S, ExtractTablesWithRelations<S>>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    // `true` makes the setting local to this transaction, so pooled connections do not leak it.
    await tx.execute(sql`select set_config('app.org_id', ${organizationId}, true)`);
    return work(tx as PgTransaction<H, S, ExtractTablesWithRelations<S>>);
  });
}

/** Runs `work` able to read only the given user's own memberships and organisations. */
export function withUser<H extends PgQueryResultHKT, S extends Schema, T>(
  db: PgDatabase<H, S>,
  userId: string,
  work: (tx: PgTransaction<H, S, ExtractTablesWithRelations<S>>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return work(tx as PgTransaction<H, S, ExtractTablesWithRelations<S>>);
  });
}
