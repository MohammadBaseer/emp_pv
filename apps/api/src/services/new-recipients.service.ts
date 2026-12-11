// Which addresses of a drafted email the organization has never written to. An address that appears for the first
// time may have been planted in something the employee read, so the person approving is told.
import { schema } from "@uswah/db";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Approval, Tx } from "../tools/types.js";

const { approvals, memberships, users } = schema;

const addresses = (email: NonNullable<Approval["payload"]["email"]>) =>
  [email.to, email.cc ?? [], email.bcc ?? []].flat().map((a) => a.trim()).filter(Boolean);

/**
 * Returns a function giving the new addresses of one request. Known are: members of the organization, the sending
 * account, and everyone an approved email was really sent to.
 */
export async function newRecipientFinder(tx: Tx, orgId: string) {
  const members = await tx.select({ email: users.email }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId)).where(eq(memberships.organizationId, orgId));
  const sent = await tx.select({ payload: approvals.payload, edited: approvals.editedPayload }).from(approvals)
    .where(and(eq(approvals.organizationId, orgId), eq(approvals.action, "propose_email"), inArray(approvals.status, ["approved", "edited_approved"]), isNotNull(approvals.resultUrl)));
  const known = new Set([
    ...members.map((m) => m.email),
    ...sent.flatMap((row) => {
      const email = (row.edited ?? row.payload).email;
      return email ? addresses(email) : [];
    }),
  ].map((a) => a.toLowerCase()));
  return (request: Approval): string[] => {
    const email = request.payload.email;
    if (!email) return [];
    return addresses(email).filter((a) => !known.has(a.toLowerCase()) && a.toLowerCase() !== email.from?.toLowerCase());
  };
}
