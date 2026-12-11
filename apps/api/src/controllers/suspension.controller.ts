// Disabling accounts and suspending organizations. Platform admins only, and every action is audited.
// Nothing is deleted: enabling and reactivating give everything back.
import { schema, withOrg, withPlatformAdmin } from "@uswah/db";
import { eq } from "drizzle-orm";
import { type RequestHandler, type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { record, type Platform } from "../services/platform.service.js";
import { searchUsers, countMembershipsOf, findUser, updateUserDisabled, deleteSessions, lockOrganization, findOrganization, updateOrganizationStatus, cancelRunningRuns, deleteRunJobs, returnTasksToTodo } from "../models/suspension.model.js";

const { organizations } = schema;

const reason = z.strictObject({ reason: z.string().trim().max(500).optional() });

const userList = z.object({ q: z.string().trim().max(254).optional(), before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function suspensionController(db: Db, platform: Platform) {
  const missing = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

  const listUsers = async (req: Request, res: Response) => {
    const input = parse(res, userList, req.query);
    if (!input) return;
    // The search text is matched literally.
    const like = input.q ? `%${input.q.replace(/[\\%_]/g, "\\$&")}%` : undefined;
    const rows = await searchUsers(db, like, input);
    const counts = rows.length
      ? await withPlatformAdmin(db, (tx) => countMembershipsOf(tx, rows.map((r) => r.id)))
      : [];
    res.json({ data: rows.map((row) => ({ ...row, organizations: counts.find((c) => c.userId === row.id)?.n ?? 0 })) });
  };

  const setDisabled = (disable: boolean): RequestHandler => async (req, res) => {
    const input = parse(res, reason, req.body ?? {});
    if (!input) return;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing(res, "User");
    const [user] = await findUser(db, id.data);
    if (!user) return missing(res, "User");
    if (user.id === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot disable your own account");
    const theirRole = await platform.roleOf(user);
    if (platform.isListed(user.email)) return sendError(res, 409, "conflict", "This super admin is set in the server settings and cannot be disabled here");
    if (theirRole && res.locals.platformRole !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this to a platform admin");
    if (disable !== !!user.disabledAt) {
      await db.transaction(async (tx) => {
        await updateUserDisabled(tx, user.id, disable, input.reason);
        // Signed out everywhere at once.
        if (disable) await deleteSessions(tx, user.id);
        await record(tx, res.locals.user, {
          action: disable ? "user.disabled" : "user.enabled", targetType: "user", targetId: user.id,
          details: { email: user.email, ...(disable && input.reason ? { reason: input.reason } : {}) },
        });
      });
    }
    res.json({ id: user.id, disabled: disable });
  };

  const setSuspended = (suspend: boolean): RequestHandler => async (req, res) => {
    const input = parse(res, reason, req.body ?? {});
    if (!input) return;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing(res, "Organization");
    const found = await withOrg(db, id.data, async (tx) => {
      // The lock run starts take, so that no run begins halfway through.
      await lockOrganization(tx, id.data);
      const own = eq(organizations.id, id.data);
      const [org] = await findOrganization(tx, own);
      if (!org) return false;
      const status = suspend ? "suspended" : "active";
      if (org.status === status) return true;
      await updateOrganizationStatus(tx, own, status, suspend, input.reason);
      if (suspend) {
        // Waiting and working runs stop; an answer that arrives afterwards is thrown away.
        const stopped = await cancelRunningRuns(tx, id.data);
        await deleteRunJobs(tx, id.data);
        if (stopped.length) {
          await returnTasksToTodo(tx, id.data, stopped.map((r) => r.taskId));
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

  return { listUsers, setDisabled, setSuspended };
}
