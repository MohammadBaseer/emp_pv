// Database queries for platform. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, desc, eq, ilike, lt } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { adminAuditLog: log, platformAdmins: admins, users } = schema;

export function selectAdmins(db: Db) {
  return db.select({ userId: admins.userId, role: admins.role, email: users.email, name: users.name, createdAt: admins.createdAt })
    .from(admins).innerJoin(users, eq(users.id, admins.userId)).orderBy(users.email);
}

export function findUserByEmail(db: Db, email: string) {
  return db.select({ id: users.id, email: users.email }).from(users).where(eq(users.email, email));
}

export function upsertAdmin(tx: Tx, createdBy: string, userId: string, role: (typeof admins.$inferSelect)["role"]) {
  return tx.insert(admins).values({ userId: userId, role: role, createdBy: createdBy })
    .onConflictDoUpdate({ target: admins.userId, set: { role: role } });
}

export function deleteAdmin(tx: Tx, userId: string) {
  return tx.delete(admins).where(eq(admins.userId, userId)).returning();
}

export function selectAdminLog(tx: Tx, input: { before?: string; organizationId?: string; action?: string; q?: string; limit: number }) {
  return tx.select().from(log)
    .where(and(
      input.before ? lt(log.createdAt, new Date(input.before)) : undefined,
      input.organizationId ? eq(log.organizationId, input.organizationId) : undefined,
      input.action ? eq(log.action, input.action) : undefined,
      input.q ? ilike(log.actorEmail, `%${input.q.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
    ))
    .orderBy(desc(log.createdAt)).limit(input.limit);
}

export function findAdminRole(db: Db, userId: string) {
  return db.select({ role: admins.role }).from(admins).where(eq(admins.userId, userId));
}
