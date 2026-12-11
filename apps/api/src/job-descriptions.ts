import { schema, withOrg } from "@uswah/db";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { jobDescriptions, jobDescriptionVersions: versions, projects } = schema;
type Version = typeof versions.$inferSelect;
type Status = Version["status"];

const content = z.string().trim().min(1).max(50_000);
const newDescription = z.strictObject({ title: z.string().trim().min(1).max(120), contentMd: content });
const newVersion = z.strictObject({ contentMd: content });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

/** `rows` are one job description's versions, newest first. */
const summary = (description: typeof jobDescriptions.$inferSelect, rows: Version[]) => ({
  ...description,
  currentVersion: rows.find((v) => v.status === "approved") ?? null,
  latestVersion: rows[0] ?? null,
});

export function jobDescriptionRoutes(db: Db) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

  const hasProject = async (tx: Tx, orgId: string, id: string) =>
    (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

  const find = (tx: Tx, orgId: string, id: string) =>
    tx.select().from(jobDescriptions).where(and(eq(jobDescriptions.id, id), eq(jobDescriptions.organizationId, orgId)));

  const history = (tx: Tx, id: string) =>
    tx.select().from(versions).where(eq(versions.jobDescriptionId, id)).orderBy(desc(versions.version));

  router.get("/orgs/:orgId/projects/:projectId/job-descriptions", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      const items = await tx.select().from(jobDescriptions)
        .where(and(eq(jobDescriptions.organizationId, orgId), eq(jobDescriptions.projectId, projectId)))
        .orderBy(asc(jobDescriptions.createdAt), asc(jobDescriptions.title));
      const rows = items.length
        ? await tx.select().from(versions).where(inArray(versions.jobDescriptionId, items.map((i) => i.id))).orderBy(desc(versions.version))
        : [];
      return items.map((item) => summary(item, rows.filter((v) => v.jobDescriptionId === item.id)));
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  });

  router.post("/orgs/:orgId/projects/:projectId/job-descriptions", requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newDescription, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const created = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      const [description] = await tx.insert(jobDescriptions).values({ organizationId: orgId, projectId, title: input.title }).returning();
      const rows = await tx.insert(versions)
        .values({ organizationId: orgId, jobDescriptionId: description.id, version: 1, contentMd: input.contentMd, authoredBy: res.locals.user.id })
        .returning();
      return summary(description, rows);
    });
    if (!created) return notFound(res, "Project");
    res.status(201).json(created);
  });

  router.get("/orgs/:orgId/job-descriptions/:id", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          const [description] = await find(tx, orgId, id);
          return description ? summary(description, await history(tx, id)) : null;
        })
      : null;
    if (!found) return notFound(res, "Job description");
    res.json(found);
  });

  router.get("/orgs/:orgId/job-descriptions/:id/versions", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => ((await find(tx, orgId, id)).length ? history(tx, id) : null))
      : null;
    if (!data) return notFound(res, "Job description");
    res.json({ data });
  });

  // Saves the open draft, or starts the next version if the latest one is already approved.
  router.post("/orgs/:orgId/job-descriptions/:id/versions", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, newVersion, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res, "Job description");
    await withOrg(db, orgId, async (tx) => {
      // The row lock makes concurrent saves take turns.
      if (!(await find(tx, orgId, id).for("update")).length) return () => notFound(res, "Job description");
      const [latest] = await history(tx, id);
      if (latest?.status === "pending_approval") {
        return () => sendError(res, 409, "conflict", "A version is waiting for approval");
      }
      const authoredBy = res.locals.user.id as string;
      if (latest?.status === "draft") {
        const [saved] = await tx.update(versions).set({ contentMd: input.contentMd, authoredBy }).where(eq(versions.id, latest.id)).returning();
        return () => res.json(saved);
      }
      const [created] = await tx.insert(versions)
        .values({ organizationId: orgId, jobDescriptionId: id, version: (latest?.version ?? 0) + 1, contentMd: input.contentMd, authoredBy })
        .returning();
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  });

  // draft → pending_approval → approved → superseded; rejecting returns a version to draft.
  const decisions: { action: string; role: "member" | "admin"; from: Status; to: Status }[] = [
    { action: "submit", role: "member", from: "draft", to: "pending_approval" },
    { action: "approve", role: "admin", from: "pending_approval", to: "approved" },
    { action: "reject", role: "admin", from: "pending_approval", to: "draft" },
  ];

  for (const { action, role, from, to } of decisions) {
    router.post(`/orgs/:orgId/job-description-versions/:versionId/${action}`, requireRole(db, role), async (req, res) => {
      const { orgId, versionId } = req.params as { orgId: string; versionId: string };
      if (!isId(versionId)) return notFound(res, "Version");
      await withOrg(db, orgId, async (tx) => {
        const own = and(eq(versions.id, versionId), eq(versions.organizationId, orgId));
        const [target] = await tx.select().from(versions).where(own);
        if (!target) return () => notFound(res, "Version");
        await find(tx, orgId, target.jobDescriptionId).for("update");
        const [current] = await tx.select().from(versions).where(own); // re-read under the lock
        if (current.status !== from) {
          return () => sendError(res, 409, "conflict", `Cannot ${action} a version that is ${current.status}`);
        }
        if (to === "approved") {
          await tx.update(versions).set({ status: "superseded" })
            .where(and(eq(versions.jobDescriptionId, current.jobDescriptionId), eq(versions.status, "approved")));
        }
        const approval = to === "approved" ? { approvedBy: res.locals.user.id as string, approvedAt: new Date() } : {};
        const [updated] = await tx.update(versions).set({ status: to, ...approval }).where(own).returning();
        // The library title follows the approved document's first heading.
        const heading = to === "approved" ? current.contentMd.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 120) : undefined;
        if (heading) await tx.update(jobDescriptions).set({ title: heading }).where(eq(jobDescriptions.id, current.jobDescriptionId));
        return () => res.json(updated);
      }).then((respond) => respond());
    });
  }

  return router;
}
