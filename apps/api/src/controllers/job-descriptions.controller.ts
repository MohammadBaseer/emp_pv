import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { Version, Status, hasProject, find, history, selectDescriptions, selectVersionsOf, insertDescription, insertFirstVersion, saveDraft, insertNextVersion, selectVersion, supersedeApproved, updateVersion, retitle } from "../models/job-descriptions.model.js";

const { jobDescriptionVersions: versions } = schema;

const content = z.string().trim().min(1).max(50_000);

const newDescription = z.strictObject({ title: z.string().trim().min(1).max(120), contentMd: content });

const newVersion = z.strictObject({ contentMd: content });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

/** `rows` are one job description's versions, newest first. */
const summary = (description: typeof schema.jobDescriptions.$inferSelect, rows: Version[]) => ({
  ...description,
  currentVersion: rows.find((v) => v.status === "approved") ?? null,
  latestVersion: rows[0] ?? null,
});

export function jobDescriptionController(db: Db) {
  const listJobDescriptions = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      const items = await selectDescriptions(tx, orgId, projectId);
      const rows = items.length
        ? await selectVersionsOf(tx, orgId, items.map((i) => i.id))
        : [];
      return items.map((item) => summary(item, rows.filter((v) => v.jobDescriptionId === item.id)));
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  };

  const createJobDescription = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newDescription, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const created = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      const [description] = await insertDescription(tx, orgId, projectId, input.title);
      const rows = await insertFirstVersion(tx, orgId, description.id, input.contentMd, res.locals.user.id);
      return summary(description, rows);
    });
    if (!created) return notFound(res, "Project");
    res.status(201).json(created);
  };

  const getJobDescription = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          const [description] = await find(tx, orgId, id);
          return description ? summary(description, await history(tx, orgId, id)) : null;
        })
      : null;
    if (!found) return notFound(res, "Job description");
    res.json(found);
  };

  const listVersions = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => ((await find(tx, orgId, id)).length ? history(tx, orgId, id) : null))
      : null;
    if (!data) return notFound(res, "Job description");
    res.json({ data });
  };

  const saveVersion = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, newVersion, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res, "Job description");
    await withOrg(db, orgId, async (tx) => {
      // The row lock makes concurrent saves take turns.
      if (!(await find(tx, orgId, id).for("update")).length) return () => notFound(res, "Job description");
      const [latest] = await history(tx, orgId, id);
      if (latest?.status === "pending_approval") {
        return () => sendError(res, 409, "conflict", "A version is waiting for approval");
      }
      const authoredBy = res.locals.user.id as string;
      if (latest?.status === "draft") {
        const [saved] = await saveDraft(tx, orgId, latest.id, input.contentMd, authoredBy);
        return () => res.json(saved);
      }
      const [created] = await insertNextVersion(tx, orgId, id, (latest?.version ?? 0) + 1, input.contentMd, authoredBy);
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  };

  const decide = (action: string, from: Status, to: Status) => async (req: Request, res: Response) => {
    const { orgId, versionId } = req.params as { orgId: string; versionId: string };
    if (!isId(versionId)) return notFound(res, "Version");
    await withOrg(db, orgId, async (tx) => {
      const own = and(eq(versions.id, versionId), eq(versions.organizationId, orgId));
      const [target] = await selectVersion(tx, own);
      if (!target) return () => notFound(res, "Version");
      await find(tx, orgId, target.jobDescriptionId).for("update");
      const [current] = await selectVersion(tx, own); // re-read under the lock
      if (current.status !== from) {
        return () => sendError(res, 409, "conflict", `Cannot ${action} a version that is ${current.status}`);
      }
      if (to === "approved") {
        await supersedeApproved(tx, orgId, current.jobDescriptionId);
      }
      const approval = to === "approved" ? { approvedBy: res.locals.user.id as string, approvedAt: new Date() } : {};
      const [updated] = await updateVersion(tx, own, to, approval);
      // The library title follows the approved document's first heading.
      const heading = to === "approved" ? current.contentMd.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 120) : undefined;
      if (heading) await retitle(tx, orgId, current.jobDescriptionId, heading);
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  return { listJobDescriptions, createJobDescription, getJobDescription, listVersions, saveVersion, decide };
}
