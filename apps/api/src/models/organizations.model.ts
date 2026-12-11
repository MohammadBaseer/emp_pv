import { schema, withUser } from "@uswah/db";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../utils/db.js";
import type { Tx } from "../tools/types.js";

const { memberships, organizations } = schema;

export function listMemberships(db: Db, userId: string) {
  return withUser(db, userId, (tx) =>
    tx
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, role: memberships.role, status: organizations.status })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(organizations.name)),
  );
}

/** A person's role in one organization, and whether that organization is active. */
export function findMembership(tx: Tx, orgId: string, userId: string) {
  return tx
    .select({ role: memberships.role, status: organizations.status })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
}
