// A project's activity feed: what its employees and people did. Read from the records that already
// exist, so there is no table of its own: what is deleted leaves the feed, and card moves other than
// to Done are not recorded anywhere.
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { projectActivity } from "../services/activity.service.js";

/** `before` is the `next` value of the page above. */
const query = z.strictObject({
  employeeId: z.uuid().optional(),
  before: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z_[a-z_]+:[0-9a-f-]{36}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export function activityController(db: Db) {
  const getActivity = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const projectId = z.uuid().safeParse((req.params as Record<string, string>).projectId);
    const input = parse(res, query, req.query);
    if (!input) return;
    const { limit } = input;
    const data = projectId.success ? await projectActivity(db, orgId, projectId.data, input) : null;

    if (!data) return sendError(res, 404, "not_found", "Project not found");
    const last = data.length === limit ? data[data.length - 1] : undefined;
    res.json({ data, next: last ? `${last.at.toISOString()}_${last.id}` : null });
  };

  return { getActivity };
}
