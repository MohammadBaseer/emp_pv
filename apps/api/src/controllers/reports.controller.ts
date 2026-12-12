// Reports: the list and one report to read, and making one now. (The automatic ones come from jobs/reports.ts.)
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { buildReport, isOver, periodFor, REPORT_KINDS } from "../services/reports.service.js";
import { findFinalReport, findProject, findReport, listReports, saveReport } from "../models/reports.model.js";

const listQuery = z.strictObject({ kind: z.enum(REPORT_KINDS).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) });
// `day`: any day of the period (today when left out). A period that is not over yet gives a report of what happened so far.
const makeBody = z.strictObject({ kind: z.enum(REPORT_KINDS), day: z.iso.date().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function reportsController(db: Db, now: () => Date = () => new Date()) {
  const list = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const found = await withOrg(db, orgId, async (tx) => ((await findProject(tx, orgId, projectId)).length ? listReports(tx, orgId, projectId, query.kind, query.limit) : null));
    if (!found) return notFound(res, "Project");
    res.json({ data: found.map(({ data, ...r }) => ({ ...r, headline: String(data.headline ?? "") })) });
  };

  const get = async (req: Request, res: Response) => {
    const { orgId, reportId } = req.params as { orgId: string; reportId: string };
    const [report] = isId(reportId) ? await withOrg(db, orgId, (tx) => findReport(tx, orgId, reportId)) : [];
    if (!report) return notFound(res, "Report");
    res.json(report);
  };

  const make = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const body = parse(res, makeBody, req.body);
    if (!body) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const at = now();
    const today = at.toISOString().slice(0, 10);
    if ((body.day ?? today) > today) return sendError(res, 400, "validation_failed", "A report cannot be made for a day that has not come yet");
    // About two years back is enough, and keeps one request from asking for nonsense.
    if (body.day && body.day < new Date(at.getTime() - 731 * 86_400_000).toISOString().slice(0, 10)) return sendError(res, 400, "validation_failed", "That day is too long ago");
    const period = periodFor(body.kind, body.day ?? today);
    const made = await withOrg(db, orgId, async (tx) => {
      const [project] = await findProject(tx, orgId, projectId);
      if (!project || project.archivedAt) return null;
      // A period that is over and already has its final report is not counted again (the report cannot change any more).
      if (isOver(period, at)) {
        const [existing] = await findFinalReport(tx, orgId, projectId, period.kind, period.start);
        if (existing) return existing;
      }
      const data = await buildReport(tx, orgId, projectId, project.key, period, at);
      const [saved] = await saveReport(tx, orgId, { projectId, kind: period.kind, periodStart: period.start, periodEnd: period.end, final: isOver(period, at), data: data as unknown as Record<string, unknown>, userId: res.locals.user.id });
      return saved;
    });
    if (!made) return notFound(res, "Project");
    res.status(201).json({ id: made.id, kind: period.kind, periodStart: period.start, periodEnd: period.end });
  };

  return { list, get, make };
}
