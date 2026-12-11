// The feedback inbox: what customers and colleagues say about a project. A person turns an item into a task or
// dismisses it.
import { schema, withOrg } from "@uswah/db";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { aiEmployees, feedbackItems: feedback, projects, tasks } = schema;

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
const shown = (f: typeof feedback.$inferSelect) => ({
  id: f.id, source: f.source, author: f.author, body: f.body, sentiment: f.sentiment, status: f.status, taskId: f.taskId, createdAt: f.createdAt,
});

export function feedbackRoutes(db: Db) {
  const router = Router();
  const list = "/orgs/:orgId/projects/:projectId/feedback";
  const own = (orgId: string, id: string) => and(eq(feedback.id, id), eq(feedback.organizationId, orgId));

  router.get(list, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)))).length) return null;
          return tx.select().from(feedback).where(and(eq(feedback.projectId, projectId), eq(feedback.organizationId, orgId))).orderBy(desc(feedback.createdAt)).limit(LISTED);
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data: data.map(shown) });
  });

  router.post(list, requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newItem, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing the limit together.
      const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await tx.select({ total: count() }).from(feedback)
        .where(and(eq(feedback.projectId, projectId), eq(feedback.organizationId, orgId), eq(feedback.status, "new")));
      if (total >= MAX_NEW) return () => sendError(res, 409, "conflict", `There are already ${MAX_NEW} items waiting. Convert or dismiss some first.`);
      const [created] = await tx.insert(feedback).values({ ...input, organizationId: orgId, projectId, createdByUserId: res.locals.user.id }).returning();
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  });

  // Makes a task in the backlog from the item, once.
  router.post("/orgs/:orgId/feedback/:feedbackId/convert", requireRole(db, "member"), async (req, res) => {
    const { orgId, feedbackId } = req.params as { orgId: string; feedbackId: string };
    const input = parse(res, convert, req.body ?? {});
    if (!input) return;
    if (!isId(feedbackId)) return notFound(res, "Feedback");
    await withOrg(db, orgId, async (tx) => {
      const [item] = await tx.select().from(feedback).where(own(orgId, feedbackId)).for("update");
      if (!item) return () => notFound(res, "Feedback");
      if (item.status !== "new") return () => sendError(res, 409, "conflict", "This item has already been handled");
      if (input.assigneeEmployeeId) {
        const [employee] = await tx.select({ status: aiEmployees.status }).from(aiEmployees)
          .where(and(eq(aiEmployees.id, input.assigneeEmployeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, item.projectId)));
        if (!employee || employee.status === "fired") return () => sendError(res, 400, "validation_failed", "Assignee must be a current employee in this project");
      }
      // Updating the counter also locks the project row until commit.
      const [{ next }] = await tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
        .where(and(eq(projects.id, item.projectId), eq(projects.organizationId, orgId))).returning({ next: projects.nextTaskNumber });
      const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
        .where(and(eq(tasks.projectId, item.projectId), eq(tasks.status, "backlog"))).orderBy(desc(tasks.sortOrder)).limit(1);
      const oneLine = item.body.replace(/\s+/g, " ");
      const [task] = await tx.insert(tasks).values({
        organizationId: orgId, projectId: item.projectId, number: next - 1,
        title: oneLine.length > 70 ? `${oneLine.slice(0, 67)}…` : oneLine,
        // Quoted, so that the employee reads it as what someone said, not as their instructions.
        descriptionMd: `Feedback from ${item.author} (${item.source}). Their words:\n\n${item.body.split("\n").map((line) => `> ${line}`).join("\n")}`,
        assigneeEmployeeId: input.assigneeEmployeeId, createdByUserId: res.locals.user.id, sortOrder: (last?.sortOrder ?? 0) + 1,
      }).returning({ id: tasks.id });
      const [updated] = await tx.update(feedback).set({ status: "converted", taskId: task.id }).where(own(orgId, feedbackId)).returning();
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  });

  router.post("/orgs/:orgId/feedback/:feedbackId/dismiss", requireRole(db, "member"), async (req, res) => {
    const { orgId, feedbackId } = req.params as { orgId: string; feedbackId: string };
    if (!isId(feedbackId)) return notFound(res, "Feedback");
    await withOrg(db, orgId, async (tx) => {
      const [item] = await tx.select({ status: feedback.status }).from(feedback).where(own(orgId, feedbackId)).for("update");
      if (!item) return () => notFound(res, "Feedback");
      if (item.status !== "new") return () => sendError(res, 409, "conflict", "This item has already been handled");
      const [updated] = await tx.update(feedback).set({ status: "dismissed" }).where(own(orgId, feedbackId)).returning();
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  });

  return router;
}
