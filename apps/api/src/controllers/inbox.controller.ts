// The bell in the app: what needs a person or what just happened, kept per person and organization. Email is a separate
// choice (approval-email.service.ts); these appear in the app whether or not email is set up.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { selectInbox, countUnread, markRead } from "../models/inbox.model.js";
import { KEPT, SHOWN } from "../services/inbox.service.js";

const read = z.strictObject({ ids: z.array(z.uuid()).max(KEPT).optional() });

export function inboxController(db: Db) {
  const getInbox = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const userId: string = res.locals.user.id;
    const { data, unread } = await withOrg(db, orgId, async (tx) => ({
      data: await selectInbox(tx, orgId, userId, SHOWN),
      unread: (await countUnread(tx, orgId, userId))[0]!.n,
    }));
    res.json({ data: data.map(({ id, kind, title, body, link, readAt, createdAt }) => ({ id, kind, title, body, link, read: !!readAt, createdAt })), unread });
  };

  const markInboxRead = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, read, req.body ?? {});
    if (!input) return;
    const userId: string = res.locals.user.id;
    await withOrg(db, orgId, (tx) =>
      markRead(tx, orgId, userId, input.ids));
    res.status(204).end();
  };

  return { getInbox, markInboxRead };
}
