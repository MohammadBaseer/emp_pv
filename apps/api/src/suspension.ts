// Disabling accounts and suspending organizations. Platform admins only, and every action is audited.
// Nothing is deleted: enabling and reactivating give everything back.
import { schema, withOrg, withPlatformAdmin } from "@uswah/db";
import { and, count, desc, eq, ilike, inArray, lt, or, sql } from "drizzle-orm";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { type Db } from "./utils/db.js";
import { record, type Platform } from "./services/platform.service.js";

const { memberships, organizations, runJobs, sessions, taskRuns, tasks, users } = schema;

const reason = z.strictObject({ reason: z.string().trim().max(500).optional() });
const userList = z.object({ q: z.string().trim().max(254).optional(), before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function suspensionRoutes(db: Db, platform: Platform) {
  const router = Router();
  const only: RequestHandler = async (_req, res, next) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    res.locals.platformRole = role;
    next();
  };
  const missing = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

  router.get("/admin/users", only, async (req, res) => {
    const input = parse(res, userList, req.query);
    if (!input) return;
    // The search text is matched literally.
    const like = input.q ? `%${input.q.replace(/[\\%_]/g, "\\$&")}%` : undefined;
    const rows = await db.select({ id: users.id, name: users.name, email: users.email, createdAt: users.createdAt, disabledAt: users.disabledAt, disabledReason: users.disabledReason })
      .from(users)
      .where(and(
        like ? or(ilike(users.name, like), ilike(sql`${users.email}::text`, like)) : undefined,
        input.before ? lt(users.createdAt, new Date(input.before)) : undefined,
      ))
      .orderBy(desc(users.createdAt)).limit(input.limit);
    const counts = rows.length
      ? await withPlatformAdmin(db, (tx) => tx.select({ userId: memberships.userId, n: count() }).from(memberships)
          .where(inArray(memberships.userId, rows.map((r) => r.id))).groupBy(memberships.userId))
      : [];
    res.json({ data: rows.map((row) => ({ ...row, organizations: counts.find((c) => c.userId === row.id)?.n ?? 0 })) });
  });

  const setDisabled = (disable: boolean): RequestHandler => async (req, res) => {
    const input = parse(res, reason, req.body ?? {});
    if (!input) return;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing(res, "User");
    const [user] = await db.select({ id: users.id, email: users.email, disabledAt: users.disabledAt }).from(users).where(eq(users.id, id.data));
    if (!user) return missing(res, "User");
    if (user.id === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot disable your own account");
    const theirRole = await platform.roleOf(user);
    if (platform.isListed(user.email)) return sendError(res, 409, "conflict", "This super admin is set in the server settings and cannot be disabled here");
    if (theirRole && res.locals.platformRole !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this to a platform admin");
    if (disable !== !!user.disabledAt) {
      await db.transaction(async (tx) => {
        await tx.update(users).set({ disabledAt: disable ? new Date() : null, disabledReason: disable ? (input.reason || null) : null }).where(eq(users.id, user.id));
        // Signed out everywhere at once.
        if (disable) await tx.delete(sessions).where(eq(sessions.userId, user.id));
        await record(tx, res.locals.user, {
          action: disable ? "user.disabled" : "user.enabled", targetType: "user", targetId: user.id,
          details: { email: user.email, ...(disable && input.reason ? { reason: input.reason } : {}) },
        });
      });
    }
    res.json({ id: user.id, disabled: disable });
  };
  router.post("/admin/users/:id/disable", only, setDisabled(true));
  router.post("/admin/users/:id/enable", only, setDisabled(false));

  const setSuspended = (suspend: boolean): RequestHandler => async (req, res) => {
    const input = parse(res, reason, req.body ?? {});
    if (!input) return;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing(res, "Organization");
    const found = await withOrg(db, id.data, async (tx) => {
      // The lock run starts take, so that no run begins halfway through.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id.data}))`);
      const own = eq(organizations.id, id.data);
      const [org] = await tx.select({ name: organizations.name, status: organizations.status }).from(organizations).where(own);
      if (!org) return false;
      const status = suspend ? "suspended" : "active";
      if (org.status === status) return true;
      await tx.update(organizations).set({ status, suspendedAt: suspend ? new Date() : null, suspensionReason: suspend ? (input.reason || null) : null }).where(own);
      if (suspend) {
        // Waiting and working runs stop; an answer that arrives afterwards is thrown away.
        const stopped = await tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
          .where(and(eq(taskRuns.organizationId, id.data), eq(taskRuns.status, "running"))).returning({ taskId: taskRuns.taskId });
        await tx.delete(runJobs).where(eq(runJobs.organizationId, id.data));
        if (stopped.length) {
          await tx.update(tasks).set({ status: "todo" })
            .where(and(eq(tasks.organizationId, id.data), inArray(tasks.id, stopped.map((r) => r.taskId)), eq(tasks.status, "in_progress")));
        }
      }
      await record(tx, res.locals.user, {
        action: suspend ? "organization.suspended" : "organization.reactivated", targetType: "organization", targetId: id.data, organizationId: id.data,
        details: { name: org.name, ...(suspend && input.reason ? { reason: input.reason } : {}) },
      });
      return true;
    });
    if (!found) return missing(res, "Organization");
    res.json({ id: id.data, status: suspend ? "suspended" : "active" });
  };
  router.post("/admin/organizations/:id/suspend", only, setSuspended(true));
  router.post("/admin/organizations/:id/reactivate", only, setSuspended(false));

  return router;
}
