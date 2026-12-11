// Database queries for error reporting. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { eq } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { oauthApps: stored } = schema;

export function selectSentryHost(db: Db) {
  return db.select({ host: stored.clientId }).from(stored).where(eq(stored.service, "sentry"));
}

export function upsertSentry(tx: Tx, values: { clientId: string; clientSecretEncrypted: string }) {
  return tx.insert(stored).values({ service: "sentry", ...values }).onConflictDoUpdate({ target: stored.service, set: values });
}

export function deleteSentry(tx: Tx) {
  return tx.delete(stored).where(eq(stored.service, "sentry"));
}
