// The feedback inbox: what customers and colleagues say about a project. A person turns an item into a task or
// dismisses it.
import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { findProject, selectFeedback, lockProject, countNewFeedback, insertFeedback, lockItem, findEmployeeStatus, takeTaskNumber, lastBacklogPosition, insertTaskFromFeedback, markConverted, lockItemStatus, markDismissed } from "../models/feedback.model.js";

/** Items still waiting, per project. Old ones are dismissed or converted to make room. */
const MAX_NEW = 500;

const LISTED = 200;

const newItem = z.strictObject({
  source: z.enum(["form", "email", "slack", "other"]).default("other"),
  author: z.string().trim().min(1).max(100),
  body: z.string().trim().min(1).max(5_000),
  sentiment: z.enum(["positive", "neutral", "negative"]).default("neutral"),
});

const convert = z.strictObject({ assigneeEmployeeId: z.uuid().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

const shown = (f: typeof schema.feedbackItems.$inferSelect) => ({
  id: f.id, source: f.source, author: f.author, body: f.body, sentiment: f.sentiment, status: f.status, taskId: f.taskId, createdAt: f.createdAt,
});

export function feedbackController(db: Db) {
  const listFeedback = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findProject(tx, orgId, projectId)).length) return null;
          return selectFeedback(tx, orgId, projectId, LISTED);
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data: data.map(shown) });
  };

  const addFeedback = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newItem, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing the limit together.
      const [project] = await lockProject(tx, orgId, projectId);
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await countNewFeedback(tx, orgId, projectId);
      if (total >= MAX_NEW) return () => sendError(res, 409, "conflict", `There are already ${MAX_NEW} items waiting. Convert or dismiss some first.`);
      const [created] = await insertFeedback(tx, orgId, projectId, input, res.locals.user.id);
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  };

  const convertFeedback = async (req: Request, res: Response) => {
    const { orgId, feedbackId } = req.params as { orgId: string; feedbackId: string };
    const input = parse(res, convert, req.body ?? {});
    if (!input) return;
    if (!isId(feedbackId)) return notFound(res, "Feedback");
    await withOrg(db, orgId, async (tx) => {
      const [item] = await lockItem(tx, orgId, feedbackId);
      if (!item) return () => notFound(res, "Feedback");
      if (item.status !== "new") return () => sendError(res, 409, "conflict", "This item has already been handled");
      if (input.assigneeEmployeeId) {
        const [employee] = await findEmployeeStatus(tx, orgId, item.projectId, input.assigneeEmployeeId);
        if (!employee || employee.status === "fired") return () => sendError(res, 400, "validation_failed", "Assignee must be a current employee in this project");
      }
      // Updating the counter also locks the project row until commit.
      const [{ next }] = await takeTaskNumber(tx, orgId, item.projectId);
      const [last] = await lastBacklogPosition(tx, orgId, item.projectId);
      const oneLine = item.body.replace(/\s+/g, " ");
      const [task] = await insertTaskFromFeedback(tx, orgId, item, oneLine, next - 1, input.assigneeEmployeeId, res.locals.user.id, (last?.sortOrder ?? 0) + 1);
      const [updated] = await markConverted(tx, orgId, feedbackId, task.id);
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  };

  const dismissFeedback = async (req: Request, res: Response) => {
    const { orgId, feedbackId } = req.params as { orgId: string; feedbackId: string };
    if (!isId(feedbackId)) return notFound(res, "Feedback");
    await withOrg(db, orgId, async (tx) => {
      const [item] = await lockItemStatus(tx, orgId, feedbackId);
      if (!item) return () => notFound(res, "Feedback");
      if (item.status !== "new") return () => sendError(res, 409, "conflict", "This item has already been handled");
      const [updated] = await markDismissed(tx, orgId, feedbackId);
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  };

  return { listFeedback, addFeedback, convertFeedback, dismissFeedback };
}
