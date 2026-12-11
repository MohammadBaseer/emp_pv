// Database queries for github setup. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { githubApp: stored } = schema;

export function saveApp(tx: Tx, values: typeof stored.$inferInsert) {
  return tx.insert(stored).values(values).onConflictDoUpdate({ target: stored.id, set: values });
}

export function deleteApp(tx: Tx) {
  return tx.delete(stored);
}

export function findApp(db: Db) {
  return db.select().from(stored);
}
