import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

export type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

export const isDuplicate = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === "23505";
