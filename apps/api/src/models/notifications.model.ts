// Database queries for notifications. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Response } from "express";
import { type Tx } from "../tools/types.js";

const { memberships } = schema;

export const own = (res: Response, orgId: string) => and(eq(memberships.organizationId, orgId), eq(memberships.userId, res.locals.user.id));

export function selectChoice(tx: Tx, res: Response, orgId: string) {
  return tx.select({ approvalEmails: memberships.approvalEmails }).from(memberships).where(own(res, orgId));
}

export function saveChoice(tx: Tx, res: Response, orgId: string, input: Partial<typeof memberships.$inferInsert>) {
  return tx.update(memberships).set(input).where(own(res, orgId));
}
