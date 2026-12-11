// What each person is emailed about, per organization. Everyone changes only their own choice.
import { withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { selectChoice, saveChoice } from "../models/notifications.model.js";

const choice = z.strictObject({ approvalEmails: z.boolean() });

export function notificationController(db: Db, emailSetUp: boolean) {
  const getNotificationChoice = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const [row] = await withOrg(db, orgId, (tx) => selectChoice(tx, res, orgId));
    // `emailSetUp`: whether this server can send anything at all. Viewers decide nothing, so get none.
    res.json({ ...row, emailSetUp, canDecide: res.locals.role !== "viewer" });
  };

  const setNotificationChoice = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, choice, req.body);
    if (!input) return;
    await withOrg(db, orgId, (tx) => saveChoice(tx, res, orgId, input));
    res.json({ ...input, emailSetUp, canDecide: res.locals.role !== "viewer" });
  };

  return { getNotificationChoice, setNotificationChoice };
}
