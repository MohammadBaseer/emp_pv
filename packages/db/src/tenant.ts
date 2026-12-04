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

/** Runs `work` able to read only the invitation whose token hashes to `tokenHash` (and its organisation). */
export function withInviteToken<H extends PgQueryResultHKT, S extends Schema, T>(
  db: PgDatabase<H, S>,
  tokenHash: string,
  work: (tx: PgTransaction<H, S, ExtractTablesWithRelations<S>>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.invite_token_hash', ${tokenHash}, true)`);
    return work(tx as PgTransaction<H, S, ExtractTablesWithRelations<S>>);
  });
}

/**
 * Runs `work` able to read every organisation, membership and invitation, and to manage platform invitations.
 * Only call this after checking that the signed-in user is a platform administrator.
 */
export function withPlatformAdmin<H extends PgQueryResultHKT, S extends Schema, T>(
  db: PgDatabase<H, S>,
  work: (tx: PgTransaction<H, S, ExtractTablesWithRelations<S>>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.platform_admin', 'on', true)`);
    return work(tx as PgTransaction<H, S, ExtractTablesWithRelations<S>>);
  });
}

/**
 * Runs `work` able to see and lock queued jobs of every organisation (job rows hold no content).
 * Only for the background worker; it reads each run itself through `withOrg`.
 */
export function withWorker<H extends PgQueryResultHKT, S extends Schema, T>(
  db: PgDatabase<H, S>,
  work: (tx: PgTransaction<H, S, ExtractTablesWithRelations<S>>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.worker', 'on', true)`);
    return work(tx as PgTransaction<H, S, ExtractTablesWithRelations<S>>);
  });
}
