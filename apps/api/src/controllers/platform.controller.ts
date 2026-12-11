// Who runs the platform, and the record of what they did. A platform admin is not a member of customer
// organizations: nothing here opens a customer's work.
import { schema, withPlatformAdmin } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { selectAdmins, findUserByEmail, upsertAdmin, deleteAdmin, selectAdminLog } from "../models/platform.model.js";
import { Platform, record } from "../services/platform.service.js";

const grant = z.strictObject({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), role: z.enum(schema.platformRole.enumValues).default("admin") });

const page = z.object({ before: z.iso.datetime().optional(), organizationId: z.uuid().optional(), q: z.string().trim().max(254).optional(), action: z.string().trim().max(60).regex(/^[a-z_.]+$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function platformController(db: Db, platform: Platform) {
  const listAdmins = async (_req: Request, res: Response) => {
    const data = await selectAdmins(db);
    res.json({ data: data.map((row) => ({ ...row, listed: platform.isListed(row.email) })), listed: platform.listed });
  };

  const grantAdmin = async (req: Request, res: Response) => {
    const input = parse(res, grant, req.body);
    if (!input) return;
    const [user] = await findUserByEmail(db, input.email);
    if (!user) return sendError(res, 404, "not_found", "No account has that email");
    // So that nobody can lock themselves out by mistake.
    if (user.id === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot change your own platform role");
    await db.transaction(async (tx) => {
      await upsertAdmin(tx, res.locals.user.id, user.id, input.role);
      await record(tx, res.locals.user, { action: "platform_admin.granted", targetType: "user", targetId: user.id, details: { email: user.email, role: input.role } });
    });
    res.status(201).json({ userId: user.id, email: user.email, role: input.role });
  };

  const removeAdmin = async (req: Request, res: Response) => {
    const userId = z.uuid().safeParse(req.params.userId);
    if (!userId.success) return sendError(res, 404, "not_found", "Platform admin not found");
    if (userId.data === res.locals.user.id) return sendError(res, 409, "conflict", "You cannot remove yourself");
    const removed = await db.transaction(async (tx) => {
      const rows = await deleteAdmin(tx, userId.data);
      if (rows.length) await record(tx, res.locals.user, { action: "platform_admin.removed", targetType: "user", targetId: userId.data });
      return rows.length > 0;
    });
    if (!removed) return sendError(res, 404, "not_found", "Platform admin not found");
    res.status(204).end();
  };

  const getAdminLog = async (req: Request, res: Response) => {
    const input = parse(res, page, req.query);
    if (!input) return;
    const data = await withPlatformAdmin(db, (tx) => selectAdminLog(tx, input));
    res.json({ data });
  };

  return { listAdmins, grantAdmin, removeAdmin, getAdminLog };
}
