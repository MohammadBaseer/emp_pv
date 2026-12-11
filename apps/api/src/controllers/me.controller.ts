// The signed-in person: who they are and which organizations they belong to.
import { type Request, type Response } from "express";
import { type Db } from "../utils/db.js";
import { listMemberships } from "../models/organizations.model.js";
import type { Platform } from "../services/platform.service.js";

export function meController(db: Db, platform: Platform) {
  const getMe = async (_req: Request, res: Response) => {
    const { id, email, name, emailVerified, twoFactorEnabled } = res.locals.user;
    const platformRole = await platform.roleOf({ id, email });
    res.json({ id, email, name, emailVerified, twoFactorEnabled: !!twoFactorEnabled, isPlatformAdmin: !!platformRole, platformRole: platformRole ?? null, organizations: await listMemberships(db, id) });
  };

  return { getMe };
}
