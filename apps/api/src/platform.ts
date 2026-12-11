// Who runs the platform, and the record of what they did. A platform admin is not a member of customer
// organizations: nothing here opens a customer's work.
import { schema, withPlatformAdmin } from "@uswah/db";
import { and, desc, eq, ilike, lt } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { type Db } from "./utils/db.js";

const { adminAuditLog: log, platformAdmins: admins, users } = schema;

export type PlatformRole = (typeof schema.platformRole.enumValues)[number];
interface Person { id: string; email: string }
type Writer = Pick<Db, "insert">;

export interface Platform {
  /** The person's platform role, or undefined for everyone else. */
  roleOf(person: Person): Promise<PlatformRole | undefined>;
  /** Listed in PLATFORM_ADMIN_EMAILS: a super admin that cannot be removed in the app. */
  isListed(email: string): boolean;
  listed: string[];
}

export function createPlatform(db: Db, listedEmails: string[]): Platform {
  const isListed = (email: string) => listedEmails.includes(email.toLowerCase());
  return {
    isListed,
    listed: listedEmails,
    async roleOf(person) {
      if (isListed(person.email)) return "super_admin";
      const [row] = await db.select({ role: admins.role }).from(admins).where(eq(admins.userId, person.id));
      return row?.role;
    },
  };
}

/** Adds an audit entry. Pass the transaction that makes the change, so that one cannot happen without the other. */
export async function record(tx: Writer, actor: Person, entry: {
  action: string; targetType: string; targetId?: string; organizationId?: string; details?: Record<string, string>;
}) {
  await tx.insert(log).values({ actorUserId: actor.id, actorEmail: actor.email, ...entry });
}

const grant = z.strictObject({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), role: z.enum(schema.platformRole.enumValues).default("admin") });
const page = z.object({ before: z.iso.datetime().optional(), organizationId: z.uuid().optional(), q: z.string().trim().max(254).optional(), action: z.string().trim().max(60).regex(/^[a-z_.]+$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function platformRoutes(db: Db, platform: Platform) {
  const router = Router();
  /** Hidden (404) from everyone who does not run the platform; managing admins needs a super admin. */
  const only = (needed: PlatformRole): RequestHandler => async (_req, res, next) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    if (needed === "super_admin" && role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    next();
  };

  router.get("/admin/platform-admins", only("admin"), async (_req, res) => {
    const data = await db.select({ userId: admins.userId, role: admins.role, email: users.email, name: users.name, createdAt: admins.createdAt })
      .from(admins).innerJoin(users, eq(users.id, admins.userId)).orderBy(users.email);
    res.json({ data: data.map((row) => ({ ...row, listed: platform.isListed(row.email) })), listed: platform.listed });
  });

  // Adds a platform admin, or changes their role. They need an account first.
  router.post("/admin/platform-admins", only("super_admin"), async (req, res) => {
    const input = parse(res, grant, req.body);
    if (!input) return;
    const [user] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.email, input.email));
    if (!user) return sendError(res, 404, "not_found", "No account has that email");
    // So that nobody can lock themselves out by mistake.
    if (user.id === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot change your own platform role");
    await db.transaction(async (tx) => {
      await tx.insert(admins).values({ userId: user.id, role: input.role, createdBy: res.locals.user.id })
        .onConflictDoUpdate({ target: admins.userId, set: { role: input.role } });
      await record(tx, res.locals.user, { action: "platform_admin.granted", targetType: "user", targetId: user.id, details: { email: user.email, role: input.role } });
    });
    res.status(201).json({ userId: user.id, email: user.email, role: input.role });
  });

  router.delete("/admin/platform-admins/:userId", only("super_admin"), async (req, res) => {
    const userId = z.uuid().safeParse(req.params.userId);
    if (!userId.success) return sendError(res, 404, "not_found", "Platform admin not found");
    if (userId.data === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot remove yourself");
    const removed = await db.transaction(async (tx) => {
      const rows = await tx.delete(admins).where(eq(admins.userId, userId.data)).returning();
      if (rows.length) await record(tx, res.locals.user, { action: "platform_admin.removed", targetType: "user", targetId: userId.data });
      return rows.length > 0;
    });
    if (!removed) return sendError(res, 404, "not_found", "Platform admin not found");
    res.status(204).end();
  });

  // Newest first; `before` takes the createdAt of the last entry for the next page.
  router.get("/admin/audit-log", only("admin"), async (req, res) => {
    const input = parse(res, page, req.query);
    if (!input) return;
    const data = await withPlatformAdmin(db, (tx) => tx.select().from(log)
      .where(and(
        input.before ? lt(log.createdAt, new Date(input.before)) : undefined,
        input.organizationId ? eq(log.organizationId, input.organizationId) : undefined,
        input.action ? eq(log.action, input.action) : undefined,
        input.q ? ilike(log.actorEmail, `%${input.q.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
      ))
      .orderBy(desc(log.createdAt)).limit(input.limit));
    res.json({ data });
  });

  return router;
}
