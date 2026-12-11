// Database queries for oauth apps. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { eq } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { oauthApps: stored } = schema;

export function selectApps(db: Db) {
  return db.select({ service: stored.service, clientId: stored.clientId }).from(stored);
}

export function upsertApp(tx: Tx, service: (typeof stored.$inferInsert)["service"], values: { clientId: string; clientSecretEncrypted: string }) {
  return tx.insert(stored).values({ service, ...values }).onConflictDoUpdate({ target: stored.service, set: values });
}

export function deleteAppFor(tx: Tx, service: (typeof stored.$inferInsert)["service"]) {
  return tx.delete(stored).where(eq(stored.service, service));
}

export function findApp(db: Db, service: (typeof stored.$inferInsert)["service"]) {
  return db.select().from(stored).where(eq(stored.service, service));
}
