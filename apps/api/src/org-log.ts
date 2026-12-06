import { schema, type withOrg } from "@uswah/db";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

/** Adds to the organization's audit log. Pass the transaction that makes the change. */
export async function recordInOrg(tx: Tx, organizationId: string, actor: { id: string; email: string }, entry: {
  action: string; targetType: "member" | "project" | "organization"; targetId: string; details?: Record<string, string>;
}) {
  await tx.insert(schema.auditLog).values({ organizationId, actorUserId: actor.id, actorEmail: actor.email, ...entry });
}
